import {afterAll, beforeAll, describe, expect, it} from "vite-plus/test";
import {storeClient} from "../src/store-client";
import type {UserStore} from "../src/user-store";
import {readJson, startHarness} from "./harness";
import type {Harness} from "./harness";
import {field} from "./json-field";
import type {ProbeStore} from "./probe-entry";
import {pollResult, uuid} from "./sync-upstream";

const PASSWORD = "correct-horse-battery";
/** The `wfclientid` workflowy.com hands the session at init, which names its signal channel. */
const CLIENT_ID = "2026-10-18 12:00:00.123456";
/** The account's join date: every `/get_tree_data/` timestamp counts seconds from it. */
const JOINED = 1_500_000_000;

const PROJECTS = uuid(1);
const DONE = uuid(2);
const ORIGINAL = uuid(3);
const MIRROR = uuid(4);
const TARGET = uuid(5);
const REFERENCES = uuid(6);
const BACKLINK = uuid(7);
const PHOTO = uuid(8);
const SCAN = uuid(9);
const DELETED_FILE = uuid(10);
/** The photo's bytes on workflowy.com's S3, behind the signed URL the session mints. */
const PHOTO_BYTES = "photo bytes from S3";
const SCAN_BYTES = "scanned page";
/** The expanded keys workflowy.com keeps for the account. */
const EXPANDED = ["1a2b3c4d", "5e6f7a8b"];

/** One account's whole tree as `/get_tree_data/` sends it: flat, parents by `prnt`, siblings ordered by `pr`. */
const TREE_ITEMS = [
	{
		id: PROJECTS,
		nm: "Projects",
		prnt: null,
		pr: 0,
		ct: 10,
		lm: 20,
	},
	{
		id: DONE,
		nm: "Finished task",
		no: "with a note",
		prnt: PROJECTS,
		pr: 0,
		ct: 11,
		lm: 21,
		cp: 31,
	},
	{
		id: ORIGINAL,
		nm: "Mirrored bullet",
		prnt: null,
		pr: 1,
		ct: 12,
		metadata:
		{
			mirror:
			{
				mirrorRootIds:
				{
					[MIRROR]: true,
				},
			},
			numbered_start: 3,
		},
	},
	{
		id: MIRROR,
		nm: "Mirrored bullet",
		prnt: PROJECTS,
		pr: 1,
		ct: 13,
		metadata:
		{
			mirror:
			{
				originalId: ORIGINAL,
				isMirrorRoot: true,
			},
		},
	},
	{
		id: TARGET,
		nm: "Linked from Projects",
		prnt: null,
		pr: 2,
		ct: 14,
	},
	{
		id: REFERENCES,
		nm: "",
		prnt: TARGET,
		pr: 0,
		ct: 15,
		metadata:
		{
			isReferencesRoot: true,
		},
	},
	{
		id: BACKLINK,
		nm: "Projects",
		prnt: REFERENCES,
		pr: 0,
		ct: 16,
		metadata:
		{
			backlink:
			{
				sourceID: PROJECTS,
				targetID: TARGET,
			},
		},
	},
	{
		id: PHOTO,
		nm: "",
		prnt: PROJECTS,
		pr: 2,
		ct: 17,
		metadata:
		{
			s3File:
			{
				isFile: true,
				fileName: "photo.jpg",
				fileType: "image/jpeg",
				objectFolder: "folder-a",
			},
		},
	},
	{
		id: SCAN,
		nm: "",
		prnt: PROJECTS,
		pr: 3,
		ct: 18,
		metadata:
		{
			s3File:
			{
				isFile: true,
				fileName: "scan.pdf",
				fileType: "application/pdf",
				objectFolder: "folder-b",
			},
		},
	},
	{
		id: DELETED_FILE,
		nm: "",
		prnt: PROJECTS,
		pr: 4,
		ct: 19,
		metadata:
		{
			s3File:
			{
				isFile: true,
				fileName: "gone.png",
				fileType: "image/png",
				isDeleted: true,
			},
		},
	},
];

describe("importing an account from workflowy.com over its stored session", () =>
{
	let harness: Harness;
	let logins = 0;
	/** Set to refuse every stored session with workflowy.com's 404 page, as it does once one expires. */
	let sessionsExpired = false;
	/** Cleared to make S3 refuse the scan's bytes, as it does for a file it no longer holds. */
	let scanAvailable = false;
	const upstreamCalls: string[] = [];
	/** Each `/push_and_poll` the account sent: the transaction id it started from and the op types it pushed. */
	const pushes:
	{
		from: string;
		ops: string[];
	}[] = [];
	/** The tree's newest transaction id on the fake workflowy.com; each push and poll moves it on by one. */
	let upstreamTxId = 701;
	/** Set to answer every `/push_and_poll` with need_refreshed_project_tree, as once the log drops the stored id. */
	let refreshNeeded = false;
	/**
	 * Set to apply pushed ops but leave them out of the reply's server run, as workflowy.com does for an op whose effect
	 * already held; the nodes those pushes created then show up in `/get_tree_data/`.
	 */
	let serverRunDropped = false;
	/**
	 * Set to send `/get_tree_data/` up to its third item and then stall, as a download in progress when its object dies;
	 * the stream it stalls on, so the test can end it.
	 */
	let treeStalls = false;
	let stalledTree: ReadableStreamDefaultController<Uint8Array> | undefined;
	/** The size of the last `/get_tree_data/` body the fake workflowy.com sent. */
	let treeBytesSent = 0;
	/** What R2 held when the run first downloaded an attachment, once the whole tree was applied. */
	let parkedWhileCopyingFiles: string[] | undefined;
	/** Ops made on workflowy.com by another client, sent as one concurrent remote transaction by the next poll. */
	let remoteOps: unknown[] = [];
	/** The nodes pushes with {@link serverRunDropped} created, as `/get_tree_data/` items. */
	const unechoedItems:
	{
		id: string;
		nm: string;
		prnt: string | null;
	}[] = [];

	/** Answer one `/push_and_poll` form as workflowy.com does, echoing pushed ops back as the server's run of them. */
	function pushAndPoll(body: string): Response
	{
		const data: unknown = JSON.parse(new URLSearchParams(body).get("push_poll_data") ?? "[]");
		const tree: unknown = Array.isArray(data) ? data[0] : undefined;
		const from: unknown =
			typeof tree === "object" && tree !== null ? Reflect.get(tree, "most_recent_operation_transaction_id") : "";
		const operations: unknown =
			typeof tree === "object" && tree !== null ? Reflect.get(tree, "operations") : undefined;
		const ops = Array.isArray(operations) ? operations : [];
		pushes.push(
			{
				from: String(from),
				ops: ops.map((op: unknown) =>
					String(typeof op === "object" && op !== null ? Reflect.get(op, "type") : ""),
				),
			},
		);
		upstreamTxId++;
		const txId = String(upstreamTxId);
		const remote =
			remoteOps.length === 0
				? {}
				:
					{
						concurrent_remote_operation_transactions: [
							JSON.stringify(
								{
									id: txId,
									client_timestamp: 100,
									ops: remoteOps,
								},
							),
						],
					};
		remoteOps = [];
		if (serverRunDropped)
		{
			for (const op of ops)
			{
				const opData: unknown = typeof op === "object" && op !== null ? Reflect.get(op, "data") : undefined;
				const raw: unknown = Reflect.get(Object(opData), "project_trees");
				const trees: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
				const parent = String(Reflect.get(Object(opData), "parentid"));
				for (const created of Array.isArray(trees) ? trees : [])
				{
					unechoedItems.push(
						{
							id: String(Reflect.get(Object(created), "id")),
							nm: String(Reflect.get(Object(created), "nm")),
							prnt: parent === "None" ? null : parent,
						},
					);
				}
			}
			return pollResult(
				txId,
				{
					server_run_operation_transaction_json: JSON.stringify(
						{
							id: txId,
							ops: [],
						},
					),
				},
			);
		}
		return pollResult(
			txId,
			ops.length === 0
				? remote
				:
					{
						...remote,
						server_run_operation_transaction_json: JSON.stringify(
							{
								id: txId,
								ops,
							},
						),
					},
		);
	}

	beforeAll(async () =>
	{
		harness = await startHarness(
			"./probe-entry.ts",
			"ProbeStore",
			undefined,
			{
				DEV_IDENTITY: "dev",
				OUTLINEDB_CREDENTIALS_KEY: "test-credentials-key",
				WORKFLOWY_API_URL: "http://upstream.test",
				// Batches of two, one per alarm run, so the seven-node tree spans several alarm runs and each resumes.
				SYNC_BATCH_SIZE: "2",
				SYNC_BATCHES_PER_TICK: "1",
				// One attachment per alarm run, so copying the files resumes across alarm runs too.
				IMPORT_FILES_PER_TICK: "1",
			},
			{
				outboundService: async (request: Request): Promise<Response> =>
				{
					const url = new URL(request.url);
					upstreamCalls.push(url.host === "s3.test" ? `s3:${url.pathname}` : url.pathname);
					if (url.host === "s3.test")
					{
						parkedWhileCopyingFiles ??= await parkedObjects();
						if (url.pathname === `/${PHOTO}`)
						{
							return new Response(PHOTO_BYTES);
						}
						return scanAvailable && url.pathname === `/${SCAN}`
							? new Response(SCAN_BYTES)
							: new Response(
									"denied",
									{
										status: 403,
										statusText: "Forbidden",
									},
								);
					}
					// workflowy.com's login form: the email asks for the password, which signs in.
					if (url.pathname === "/login/")
					{
						const password = new URLSearchParams(await request.text()).get("password");
						if (password === null)
						{
							return new Response(
								`<form method="POST"><input type="email" name="email">${request.method === "POST" ? '<input type="password" name="password">' : ""}</form>`,
							);
						}
						logins++;
						return new Response(
							null,
							{
								status: 302,
								headers:
								{
									location: "/",
									"set-cookie": `sessionid=upstream-session-${String(logins)}; Path=/; HttpOnly`,
								},
							},
						);
					}
					// The page a login redirects to.
					if (url.pathname === "/")
					{
						return new Response("<!doctype html><html><body>Workflowy</body></html>");
					}
					// workflowy.com answers a request without a valid session with its 404 page, not a login redirect.
					if (
						sessionsExpired ||
						request.headers.get("cookie") !== `sessionid=upstream-session-${String(logins)}`
					)
					{
						return new Response(
							"<!doctype html><html><body><h1>Not found</h1></body></html>",
							{
								status: 404,
								statusText: "Not Found",
								headers:
								{
									"content-type": "text/html; charset=utf-8",
								},
							},
						);
					}
					if (url.pathname === "/get_initialization_data")
					{
						return Response.json(
							{
								projectTreeData:
								{
									mainProjectTreeInfo:
									{
										dateJoinedTimestampInSeconds: JOINED,
										initialMostRecentOperationTransactionId: "700",
									},
									rootProjectMetadata:
									{
										starring:
										{
											locations:
											{
												[PROJECTS.slice(-12)]: "None",
												[TARGET.slice(-12)]: "None",
											},
											order: `${PROJECTS.slice(-12)},${TARGET.slice(-12)}`,
										},
										color:
										{
											tags:
											{
												"#work": 3,
											},
										},
									},
								},
								user:
								{
									id: 123,
									email: "alice@example.com",
								},
								settings:
								{
									theme: "dark",
									saved_views_json: JSON.stringify([
										{
											zoomedProject:
											{
												projectid: PROJECTS.slice(-12),
											},
											searchQuery: "#work",
										},
									]),
								},
								features: [],
							},
							{
								headers:
								{
									wfclientid: CLIENT_ID,
								},
							},
						);
					}
					if (url.pathname === "/push_and_poll" && refreshNeeded)
					{
						return pollResult(
							String(upstreamTxId),
							{
								need_refreshed_project_tree: true,
							},
						);
					}
					if (url.pathname === "/push_and_poll")
					{
						return pushAndPoll(await request.text());
					}
					const signed = /^\/file-proxy\/signed-original\/123\/([^/]+)\/$/u.exec(url.pathname);
					if (signed !== null)
					{
						return Response.json(
							{
								url: `http://s3.test/${signed[1] ?? ""}`,
							},
						);
					}
					if (url.pathname === "/get_tree_data/")
					{
						const items = [...TREE_ITEMS, ...unechoedItems];
						const text = treeStalls
							? `{"shared_projects":{},"items":[${items
									.slice(0, 3)
									.map((item) => JSON.stringify(item))
									.join(",")},`
							: JSON.stringify(
									{
										shared_projects: {},
										items,
										most_recent_operation_transaction_id: "701",
										server_expanded_projects_list: EXPANDED,
									},
								);
						const encoded = new TextEncoder().encode(text);
						treeBytesSent = encoded.length;
						// Sent in small pieces that split items, strings and characters, as a 55 MB body arrives.
						return new Response(
							new ReadableStream<Uint8Array>(
								{
									start(controller)
									{
										for (let at = 0; at < encoded.length; at += 97)
										{
											controller.enqueue(encoded.slice(at, at + 97));
										}
										if (treeStalls)
										{
											stalledTree = controller;
											return;
										}
										controller.close();
									},
								},
							),
							{
								headers:
								{
									"content-type": "application/json",
								},
							},
						);
					}
					return new Response(
						`unexpected ${url.pathname}`,
						{
							status: 500,
						},
					);
				},
			},
		);
		const stub = await store();
		await stub.provision(
			{
				userId: "dev",
				email: "alice@example.com",
			},
		);
	}, 60_000);
	afterAll(async () =>
	{
		await harness.dispose();
	});

	async function store(): Promise<DurableObjectStub<ProbeStore>>
	{
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Miniflare types its namespace with undici classes
		const ns = (await harness.mf.getDurableObjectNamespace(
			"USER_STORE",
		)) as unknown as DurableObjectNamespace<ProbeStore>;
		return ns.getByName("dev");
	}

	async function send(
		path: string,
		method: string,
		body?: unknown,
	): Promise<
	{
		status: number;
		body: unknown;
	}>
	{
		const response = await harness.mf.dispatchFetch(
			`http://localhost/api/v1/${path}`,
			{
				method,
				headers:
				{
					"content-type": "application/json",
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			},
		);
		return {
			status: response.status,
			body: typedSyncTime(await readJson(response)),
		};
	}

	/** Sign in through workflowy.com's login form: the email, then the password it asks for. */
	async function connect(): Promise<
	{
		status: number;
		body: unknown;
	}>
	{
		const started = await send(
			"workflowy-connection",
			"POST",
			{
				email: "alice@example.com",
			},
		);
		return send(
			"workflowy-connection",
			"POST",
			{
				attemptId: field(started.body, "attemptId"),
				values:
				{
					password: PASSWORD,
				},
			},
		);
	}

	async function probe(path: string): Promise<unknown>
	{
		const response = await (await store()).fetch(`http://localhost${path}`);
		return response.json();
	}

	/** Wait out every alarm run the requests so far armed for now, such as each tick of an import. */
	async function settled(): Promise<void>
	{
		await (await store()).alarmsSettled();
	}

	/** The import's newest run, once the alarm runs it took have all finished. */
	async function importFinished(): Promise<Record<string, unknown>>
	{
		await settled();
		const {body} = await send("workflowy-import", "GET");
		const run: unknown = typeof body === "object" && body !== null ? Reflect.get(body, "run") : undefined;
		if (typeof run !== "object" || run === null || Reflect.get(run, "status") === "running")
		{
			throw new Error(`the import did not finish: ${JSON.stringify(run)}`);
		}
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked to be an object above
		return run as Record<string, unknown>;
	}

	async function snapshots(): Promise<R2Bucket>
	{
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Miniflare types its bucket with undici classes
		return (await harness.mf.getR2Bucket("SNAPSHOTS")) as unknown as R2Bucket;
	}

	async function parkedObjects(): Promise<string[]>
	{
		const listed = await (
			await snapshots()
		).list(
			{
				prefix: "imports/",
			},
		);
		return listed.objects.map((object) => object.key);
	}

	it("refuses to import before the account connects", async () =>
	{
		expect(
			{
				status: await send("workflowy-import", "GET"),
				start: await send("workflowy-import", "POST"),
				tutorialNodes: ((await probe("/__nodes")) as unknown[]).length > 0,
			},
		).toStrictEqual(
			{
				status:
				{
					status: 200,
					body:
					{
						run: null,
					},
				},
				start:
				{
					status: 409,
					body:
					{
						ok: false,
						status: 409,
						error: "workflowy-not-connected",
					},
				},
				tutorialNodes: true,
			},
		);
	});

	it("imports the whole tree, its relationships, completion, metadata and the account state, replacing the tutorial", async () =>
	{
		await connect();
		const tutorialNodes = ((await probe("/__nodes")) as unknown[]).length;
		upstreamCalls.length = 0;
		const started = await send("workflowy-import", "POST");
		const run = await importFinished();
		const stub = await store();
		const state = await stub.getAccountState();
		const photo = await harness.mf.dispatchFetch(`http://localhost/api/v1/files/${PHOTO}/original`);
		const {treeDownloads} = await stub.syncStatus();
		expect(
			{
				started:
				{
					status: started.status,
					phase: (
						started.body as
						{
							run:
							{
								phase: string;
							};
						}
					).run.phase,
				},
				run:
				{
					...run,
					startedAt: typeof run.startedAt,
					finishedAt: typeof run.finishedAt,
				},
				upstreamCalls,
				nodes: await probe("/__nodes"),
				treeLog: await probe("/__tree-log"),
				numberedStarts: await probe("/__internal-metadata"),
				account:
				{
					account: state.rows.account.map(({userId, dateJoinedSec}) => (
					{
						userId,
						dateJoinedSec,
					})),
					stars: state.rows.stars,
					starOrder: state.rows.starOrder,
					tagColors: state.rows.tagColors,
					savedViews: state.rows.savedViews,
					theme: state.rows.accountSettings.map((row) => row.theme),
					expandedKeys: state.expandedKeys,
				},
				parkedWhileCopyingFiles,
				parked: await parkedObjects(),
				connection: (await send("workflowy-connection", "GET")).body,
				photo:
				{
					status: photo.status,
					type: photo.headers.get("content-type"),
					body: await photo.text(),
				},
				treeDownloads:
				{
					...treeDownloads,
					last:
						treeDownloads.last === null
							? null
							:
								{
									...treeDownloads.last,
									durationMs: typeof treeDownloads.last.durationMs,
								},
				},
			},
		).toStrictEqual(
			{
				// Queued until its first alarm run, which marks it fetching before the download starts.
				started:
				{
					status: 202,
					phase: "queued",
				},
				run:
				{
					phase: "idle",
					status: "ok",
					message: null,
					startedAt: "number",
					finishedAt: "number",
					applied: 10,
					found:
					{
						nodes: 10,
						completed: 1,
						mirrors: 1,
						backlinks: 1,
						expandedKeys: 2,
						stars: 2,
						starOrder: 2,
						tagColors: 1,
						savedViews: 1,
						settings: 2,
					},
					nodes:
					{
						added: 10,
						updated: 0,
						unchanged: 0,
						phasedOut: tutorialNodes,
						metadataWritten: 4,
					},
					failures:
					{
						invalidNodes: 0,
						metadataSkipped: 0,
					},
					// The live attachments' bytes, copied into R2 one alarm run each; the deleted one is left behind.
					files:
					{
						found: 2,
						copied: 1,
						alreadyCopied: 0,
						failed: 1,
						bytes: PHOTO_BYTES.length,
						failures: [
							{
								nodeId: SCAN,
								fileName: "scan.pdf",
								error: "HTTP 403 Forbidden",
							},
						],
					},
					// Every row the run read and wrote, index rows included, from the start request to the finish; the
					// fetching marker written before the download is two reads and three writes of it, and recording the
					// download is three more writes (its row and two index rows).
					rowsRead: 3689,
					rowsWritten: 562,
				},
				// One account read and one tree read over the stored session, then a signed URL and a download per live
				// attachment; no login, so the password is never needed.
				upstreamCalls: [
					"/get_initialization_data",
					"/get_tree_data/",
					`/file-proxy/signed-original/123/${PHOTO}/`,
					`s3:/${PHOTO}`,
					`/file-proxy/signed-original/123/${SCAN}/`,
					`s3:/${SCAN}`,
				],
				// Only the imported tree is live: the tutorial is gone, with no confirm.
				nodes: [
					{
						id: PROJECTS,
						parentId: null,
						name: "Projects",
						completedAt: null,
					},
					{
						id: DONE,
						parentId: PROJECTS,
						name: "Finished task",
						completedAt: JOINED + 31,
					},
					{
						id: ORIGINAL,
						parentId: null,
						name: "Mirrored bullet",
						completedAt: null,
					},
					{
						id: MIRROR,
						parentId: PROJECTS,
						name: "Mirrored bullet",
						completedAt: null,
					},
					{
						id: TARGET,
						parentId: null,
						name: "Linked from Projects",
						completedAt: null,
					},
					{
						id: REFERENCES,
						parentId: TARGET,
						name: "",
						completedAt: null,
					},
					{
						id: BACKLINK,
						parentId: REFERENCES,
						name: "Projects",
						completedAt: null,
					},
					{
						id: PHOTO,
						parentId: PROJECTS,
						name: "",
						completedAt: null,
					},
					{
						id: SCAN,
						parentId: PROJECTS,
						name: "",
						completedAt: null,
					},
					{
						id: DELETED_FILE,
						parentId: PROJECTS,
						name: "",
						completedAt: null,
					},
				],
				treeLog:
				{
					txId: "701",
					mirrors: [
						{
							mirror_id: MIRROR,
							original_id: ORIGINAL,
						},
						{
							mirror_id: BACKLINK,
							original_id: PROJECTS,
						},
					],
				},
				numberedStarts: [
					{
						node_id: ORIGINAL,
						numbered_start: 3,
					},
				],
				account:
				{
					account: [
						{
							userId: "123",
							dateJoinedSec: JOINED,
						},
					],
					stars: [
						{
							locationKey: PROJECTS.slice(-12),
							treeRoot: "None",
						},
						{
							locationKey: TARGET.slice(-12),
							treeRoot: "None",
						},
					],
					starOrder: [
						{
							position: 0,
							entry: PROJECTS.slice(-12),
						},
						{
							position: 1,
							entry: TARGET.slice(-12),
						},
					],
					tagColors: [
						{
							tag: "#work",
							colorIndex: 3,
						},
					],
					savedViews: [
						{
							position: 0,
							projectId: PROJECTS.slice(-12),
							auxiliaryRootProjectId: null,
							searchQuery: "#work",
						},
					],
					theme: ["dark"],
					expandedKeys: EXPANDED,
				},
				// The fetched tree waits in R2 only until it is applied: copying the attachments never reads it.
				parkedWhileCopyingFiles: [],
				parked: [],
				connection:
				{
					connected: true,
					status: "connected",
					email: "alice@example.com",
					mirror: false,
					lastSyncAt: "number",
				},
				// The node points at our copy, so its bytes come from R2.
				photo:
				{
					status: 200,
					type: "image/jpeg",
					body: PHOTO_BYTES,
				},
				// The one whole-tree download, its cause and size recorded, as syncStatus counts it.
				treeDownloads:
				{
					total: 1,
					last24Hours: 1,
					bytesLast24Hours: treeBytesSent,
					last:
					{
						cause: "import",
						outcome: "ok",
						bytes: treeBytesSent,
						durationMs: "number",
					},
				},
			},
		);
	}, 60_000);

	it("re-imports without copying an attachment again, and copies the one that failed before", async () =>
	{
		scanAvailable = true;
		upstreamCalls.length = 0;
		// What an earlier run left in R2 when its own cleanup failed.
		await (await snapshots()).put(`imports/${(await store()).id.toString()}/earlier-run/tree.json`, "{}");
		await send("workflowy-import", "POST");
		const run = await importFinished();
		const scan = await harness.mf.dispatchFetch(`http://localhost/api/v1/files/${SCAN}/original`);
		expect(
			{
				status: run.status,
				files: run.files,
				upstreamCalls,
				parked: await parkedObjects(),
				scan:
				{
					status: scan.status,
					body: await scan.text(),
				},
			},
		).toStrictEqual(
			{
				status: "ok",
				files:
				{
					found: 2,
					copied: 1,
					alreadyCopied: 1,
					failed: 0,
					bytes: SCAN_BYTES.length,
					failures: [],
				},
				upstreamCalls: [
					"/get_initialization_data",
					"/get_tree_data/",
					`/file-proxy/signed-original/123/${SCAN}/`,
					`s3:/${SCAN}`,
				],
				// A new run drops what every earlier run parked: only one run is ever in progress.
				parked: [],
				scan:
				{
					status: 200,
					body: SCAN_BYTES,
				},
			},
		);
	}, 60_000);

	async function alarmDue(job: "outbox" | "sync" | "import"): Promise<unknown>
	{
		return field(await probe(`/__alarm-due?job=${job}`), "due");
	}

	/** The cache.status op's sync summary, its oldest pending write time replaced by its type. */
	async function cacheSync(): Promise<unknown>
	{
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Miniflare types its namespace with undici classes
		const ns = (await harness.mf.getDurableObjectNamespace(
			"USER_STORE",
		)) as unknown as DurableObjectNamespace<UserStore>;
		const status = await storeClient(ns.getByName("dev")).call("cache.status", {});
		if (!status.ok)
		{
			return status;
		}
		const {sync} = status.value;
		return {
			...sync,
			oldestPendingAt: typeof sync.oldestPendingAt,
		};
	}

	async function outbox(): Promise<
	{
		pending: number;
		flagged: number;
		lastError: string | null;
	}>
	{
		const {pending, flagged, lastError} = (await (await store()).syncStatus()).outbox;
		return {
			pending,
			flagged,
			lastError,
		};
	}

	it("keeps syncing once turned on: catches up from the imported transaction id and delivers writes over the stored session", async () =>
	{
		pushes.length = 0;
		upstreamCalls.length = 0;
		const turnedOn = await send(
			"workflowy-connection",
			"PATCH",
			{
				mirror: true,
			},
		);
		await settled();
		const created = await send(
			"nodes",
			"POST",
			{
				parent_id: "None",
				name: "Written while mirroring",
			},
		);
		await settled();
		expect(
			{
				turnedOn,
				created: created.status,
				pushes,
				upstreamCalls,
				outbox: await outbox(),
				txId: field(await probe("/__tree-log"), "txId"),
				// Every request rode the cookie the connect stored; nothing logged in again.
				logins,
				syncScheduled: typeof (await alarmDue("sync")),
			},
		).toStrictEqual(
			{
				turnedOn:
				{
					status: 200,
					body:
					{
						connected: true,
						status: "connected",
						email: "alice@example.com",
						mirror: true,
						lastSyncAt: "number",
					},
				},
				created: 201,
				// The catch-up polls from the transaction id the import seeded, and the write's push follows it.
				pushes: [
					{
						from: "701",
						ops: [],
					},
					{
						from: "702",
						ops: ["bulk_create"],
					},
				],
				upstreamCalls: ["/get_initialization_data", "/push_and_poll", "/push_and_poll"],
				outbox:
				{
					pending: 0,
					flagged: 0,
					lastError: null,
				},
				txId: "703",
				logins: 1,
				syncScheduled: "number",
			},
		);

		// A push whose reply leaves the create out of its server run: with no API key to read the node back, and the whole
		// tree too big to read in the object, the drain flags the create's rows instead of closing them, so they are not
		// sent again and stay open until a catch-up shows the create.
		upstreamCalls.length = 0;
		serverRunDropped = true;
		const unechoed = await send(
			"nodes",
			"POST",
			{
				parent_id: "None",
				name: "Pushed but left out of the server run",
			},
		);
		await settled();
		const flagged = await outbox();
		const listed = await send("sync-status", "GET");
		// The banner's Send again: the drain sends the flagged rows at once, and a reply that leaves the same op out again
		// means workflowy.com already holds it, so the rows close instead of flagging again.
		const resent = await send("unconfirmed-writes/resend", "POST");
		await settled();
		const afterResend = await outbox();
		// A new left-out write flags again, and stays flagged for the tests that follow.
		const kept = await send(
			"nodes",
			"POST",
			{
				parent_id: "None",
				name: "Left out and kept flagged",
			},
		);
		await settled();
		serverRunDropped = false;
		const id = unechoedItems[0]?.id;
		expect(
			{
				created: unechoed.status,
				flagged,
				listed,
				resent,
				afterResend,
				kept: kept.status,
				upstreamCalls,
				outbox: await outbox(),
				unechoedItems: unechoedItems.map(({nm, prnt}) => [nm, prnt]),
				logins,
			},
		).toStrictEqual(
			{
				created: 201,
				flagged:
				{
					pending: 0,
					flagged: 2,
					lastError: null,
				},
				// The banner names each left-out write's item and the part of it the write changed.
				listed:
				{
					status: 200,
					body:
					{
						phase: "idle",
						applied: 0,
						unconfirmedWrites: [
							{
								nodeId: id,
								name: "Pushed but left out of the server run",
								aspect: "create",
							},
							{
								nodeId: id,
								name: "Pushed but left out of the server run",
								aspect: "placement",
							},
						],
					},
				},
				resent:
				{
					status: 200,
					body:
					{
						resent: 2,
					},
				},
				afterResend:
				{
					pending: 0,
					flagged: 0,
					lastError: null,
				},
				kept: 201,
				upstreamCalls: ["/push_and_poll", "/push_and_poll", "/push_and_poll"],
				outbox:
				{
					pending: 0,
					flagged: 2,
					lastError: null,
				},
				unechoedItems: [
					["Pushed but left out of the server run", null],
					["Pushed but left out of the server run", null],
					["Left out and kept flagged", null],
				],
				logins: 1,
			},
		);
	}, 60_000);

	/** Open the outline's events socket, as a tab does, collecting the type of each frame the object sends it. */
	async function openTab(): Promise<
	{
		ws: WebSocket;
		frames: unknown[];
		visible: (visible: boolean) => void;
		changed: () => Promise<void>;
	}>
	{
		const response = await harness.mf.dispatchFetch(
			"http://localhost/api/v1/nodes/events",
			{
				headers:
				{
					Upgrade: "websocket",
				},
			},
		);
		const ws = response.webSocket;
		if (!ws)
		{
			throw new Error("no websocket on the response");
		}
		ws.accept();
		const frames: unknown[] = [];
		const waiting: (() => void)[] = [];
		ws.addEventListener("message", (event) =>
		{
			frames.push(typeof event.data === "string" ? field(JSON.parse(event.data), "type") : event.data);
			if (frames.includes("tree.changed"))
			{
				for (const wake of waiting.splice(0))
				{
					wake();
				}
			}
		});
		return {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Miniflare types its socket with undici's class
			ws: ws as unknown as WebSocket,
			frames,
			visible: (visible) =>
			{
				ws.send(
					JSON.stringify(
						{
							type: "visibility",
							visible,
						},
					),
				);
			},
			// The frame comes from inside an alarm run, so the run is waited out too, for what it writes after the frame.
			changed: async () =>
			{
				if (!frames.includes("tree.changed"))
				{
					await new Promise<void>((resolve) =>
					{
						waiting.push(resolve);
					});
				}
				await settled();
			},
		};
	}

	/** Every signal socket the object opened: where to, with which cookie, what it sent and whether it closed. */
	async function signalLog(): Promise<
		{
			url: string;
			cookie: string | null;
			frames: string[];
			closed: boolean;
		}[]
	>
	{
		return JSON.parse(await (await store()).signalLog()) as
		{
			url: string;
			cookie: string | null;
			frames: string[];
			closed: boolean;
		}[];
	}

	async function projectsName(): Promise<string | undefined>
	{
		return (
			(await probe("/__nodes")) as
			{
				id: string;
				name: string;
			}[]
		).find((node) => node.id === PROJECTS)?.name;
	}

	it("holds workflowy.com's signal socket while a tab is visible, and catches up once per nudge", async () =>
	{
		const tab = await openTab();
		pushes.length = 0;
		// Made on workflowy.com while no signal socket was open, so no nudge announced it.
		remoteOps = [
			{
				type: "edit",
				data:
				{
					projectid: PROJECTS,
					name: "Projects, renamed while no tab was open",
				},
			},
		];
		// Becoming visible opens the signal socket, and opening it catches up once for the edits it could not hear about.
		tab.visible(true);
		await tab.changed();
		const visibleAt = Date.now();
		const opened =
		{
			signals: await signalLog(),
			pushes: pushes.length,
			name: await projectsName(),
			nextCatchUpAnHourOut: Number(await alarmDue("sync")) - visibleAt > 59 * 60_000,
		};
		// Another client edits the tree, and workflowy.com nudges the open socket: one catch-up pulls the edit in.
		pushes.length = 0;
		tab.frames.length = 0;
		remoteOps = [
			{
				type: "edit",
				data:
				{
					projectid: PROJECTS,
					name: "Projects, renamed on workflowy.com",
				},
			},
		];
		await (await store()).signalNudge();
		await tab.changed();
		const nudged =
		{
			pushes: pushes.length,
			frames: [...tab.frames],
			name: await projectsName(),
		};
		// Hidden, the object lets go of the socket; the hourly catch-up does not open it again.
		tab.visible(false);
		await (await store()).signalClosed();
		pushes.length = 0;
		// The rows one catch-up costs: the price of each nudge, and of the hourly poll.
		const {rowsRead, rowsWritten} = await (await store()).measuredSyncAlarm();
		const hidden =
		{
			pushes: pushes.length,
			signals: (await signalLog()).length,
			nextCatchUpAnHourOut: Number(await alarmDue("sync")) - Date.now() > 59 * 60_000,
		};
		tab.ws.close();
		expect(
			{
				opened,
				nudged,
				hidden,
				catchUpRows:
				{
					rowsRead,
					rowsWritten,
				},
			},
		).toStrictEqual(
			{
				opened:
				{
					signals: [
						{
							url: `http://upstream.test/ws/signal/${CLIENT_ID.replace(" ", "%20")}/`,
							cookie: "sessionid=upstream-session-1",
							frames: ['{"type":"do.subscribe","channels":[{"type":"OWNER_DOCUMENT_UPDATE"}]}'],
							closed: false,
						},
					],
					pushes: 1,
					name: "Projects, renamed while no tab was open",
					nextCatchUpAnHourOut: true,
				},
				nudged:
				{
					pushes: 1,
					frames: ["tree.changed"],
					name: "Projects, renamed on workflowy.com",
				},
				hidden:
				{
					pushes: 1,
					signals: 1,
					nextCatchUpAnHourOut: true,
				},
				// The fake moves the transaction id on every poll, so this one writes it; a quiet poll writes nothing. The
				// newest import is read through an index on the live versions, so the import history earlier tests leave,
				// which varies with timing, costs nothing.
				catchUpRows:
				{
					rowsRead: 32,
					rowsWritten: 6,
				},
			},
		);
	}, 60_000);

	/** One catch-up through the real sync alarm, as when its scheduled time arrives. */
	async function catchUp(): Promise<void>
	{
		await (await store()).fetch("http://localhost/__sync-due-now");
		await settled();
	}

	it("keeps the calendar metadata of a day created on workflowy.com, so the calendar day lookup finds it after a catch-up", async () =>
	{
		const calendarRoot = uuid(20);
		const year = uuid(21);
		const month = uuid(22);
		const day = uuid(23);
		const dayFirstChild = uuid(24);
		// A 📆 Calendar workflowy.com made earlier, with its year and month.
		remoteOps = [
			{
				type: "bulk_create",
				data:
				{
					parentid: "None",
					starting_priority: 99,
					project_trees: JSON.stringify([
						{
							id: calendarRoot,
							nm: "📆 Calendar",
							ct: 100,
							metadata:
							{
								calendar:
								{
									root: true,
								},
							},
							ch: [
								{
									id: year,
									nm: "2026",
									ct: 100,
									metadata:
									{
										calendar:
										{
											level: "year",
											value: "2026",
											timestamp: 1_767_243_600_000,
											dateId: 20_260_000,
										},
										restorableUniqueNode: true,
									},
									ch: [
										{
											id: month,
											nm: "November",
											ct: 100,
											metadata:
											{
												calendar:
												{
													level: "month",
													value: "11",
													timestamp: 1_793_505_600_000,
													dateId: 20_261_100,
												},
												restorableUniqueNode: true,
											},
										},
									],
								},
							],
						},
					]),
				},
			},
		];
		await catchUp();
		const beforeDay = await send("calendar/day/20261129", "GET");
		// The day Today makes on workflowy.com, in a later transaction, under the month the cache already holds: the
		// shape CMLR-4 found missing its calendar metadata on the hosted object.
		remoteOps = [
			{
				type: "bulk_create",
				data:
				{
					parentid: month,
					starting_priority: 0,
					project_trees: JSON.stringify([
						{
							id: day,
							nm: "Sun, Nov 29, 2026",
							ct: 200,
							metadata:
							{
								calendar:
								{
									level: "day",
									value: "29",
									timestamp: 1_795_928_400_000,
									dateId: 20_261_129,
								},
								restorableUniqueNode: true,
							},
							ch: [
								{
									id: dayFirstChild,
									nm: "",
									ct: 200,
								},
							],
						},
					]),
				},
			},
		];
		await catchUp();
		// The route runs calendar.day, the op the outlinedb_calendar_day MCP tool calls.
		expect(
			{
				beforeDay,
				month: await send("calendar/day/20261129?level=month", "GET"),
				day: await send("calendar/day/20261129", "GET"),
			},
		).toStrictEqual(
			{
				beforeDay:
				{
					status: 404,
					body:
					{
						error: "Calendar day not found",
					},
				},
				month:
				{
					status: 200,
					body:
					{
						id: month,
						firstChildId: day,
					},
				},
				day:
				{
					status: 200,
					body:
					{
						id: day,
						firstChildId: dayFirstChild,
					},
				},
			},
		);
	}, 60_000);

	/** The earlier test's flagged create, as the banner lists it. */
	function keptFlagged():
	{
		nodeId: string | undefined;
		name: string;
		aspect: string;
	}[]
	{
		const nodeId = unechoedItems.find(({nm}) => nm === "Left out and kept flagged")?.id;
		return ["create", "placement"].map((aspect) => (
		{
			nodeId,
			name: "Left out and kept flagged",
			aspect,
		}));
	}

	it("stops syncing and tells the user to import again once the transaction log no longer holds the stored id", async () =>
	{
		const before = await send("sync-status", "GET");
		refreshNeeded = true;
		const due = await (await store()).fetch("http://localhost/__sync-due-now");
		await settled();
		const stopped =
		{
			syncStatus: await send("sync-status", "GET"),
			syncDue: await alarmDue("sync"),
		};
		refreshNeeded = false;
		// Turning keep-syncing off and on again restarts the catch-up, which clears the stop.
		await send(
			"workflowy-connection",
			"PATCH",
			{
				mirror: false,
			},
		);
		await send(
			"workflowy-connection",
			"PATCH",
			{
				mirror: true,
			},
		);
		await settled();
		expect(
			{
				before,
				due: due.status,
				stopped,
				restarted: typeof (await alarmDue("sync")),
			},
		).toStrictEqual(
			{
				// The earlier test's left-out create is still flagged, and the user sees how many writes it holds.
				before:
				{
					status: 200,
					body:
					{
						phase: "idle",
						applied: 0,
						unconfirmedWrites: keptFlagged(),
					},
				},
				due: 204,
				stopped:
				{
					syncStatus:
					{
						status: 200,
						body:
						{
							phase: "needs_seed",
							applied: 0,
							error: "Workflowy answered need_refreshed_project_tree: the cache's transaction id 711 is no longer in the tree's log; run './bin/run.js cache import-api' to reseed it. Import again from Settings > Workflowy to resume syncing.",
							unconfirmedWrites: keptFlagged(),
						},
					},
					syncDue: null,
				},
				restarted: "number",
			},
		);
	}, 60_000);

	it("pauses syncing when workflowy.com refuses the session, keeps writes queued, and resumes once signed in again", async () =>
	{
		// A visible tab holds the signal socket, which a refused session closes.
		const tab = await openTab();
		tab.visible(true);
		await tab.changed();
		sessionsExpired = true;
		pushes.length = 0;
		upstreamCalls.length = 0;
		const due = await (await store()).fetch("http://localhost/__sync-due-now");
		await settled();
		const queued = await send(
			"nodes",
			"POST",
			{
				parent_id: "None",
				name: "Written while paused",
			},
		);
		// The write arms the outbox job; its alarm clears it without a drain, since sync is paused.
		await settled();
		const paused =
		{
			due: due.status,
			queued: queued.status,
			connection: (await send("workflowy-connection", "GET")).body,
			syncStatus: typedPendingAt((await send("sync-status", "GET")).body),
			cacheSync: await cacheSync(),
			upstreamCalls: [...upstreamCalls],
			outbox: await outbox(),
			syncDue: await alarmDue("sync"),
			logins,
			signalClosed: (await signalLog()).at(-1)?.closed,
		};
		tab.ws.close();
		sessionsExpired = false;
		pushes.length = 0;
		upstreamCalls.length = 0;
		const signedIn = await connect();
		await settled();
		const resumed =
		{
			signedIn: signedIn.body,
			pushes: [...pushes],
			outbox: await outbox(),
			syncScheduled: typeof (await alarmDue("sync")),
		};
		// The banner's Dismiss: the flagged rows close unsent, and the banner's count goes with them.
		const dismissed =
		{
			response: await send("unconfirmed-writes", "DELETE"),
			outbox: await outbox(),
			syncStatus: await send("sync-status", "GET"),
		};
		const turnedOff = await send(
			"workflowy-connection",
			"PATCH",
			{
				mirror: false,
			},
		);
		expect(
			{
				paused,
				resumed,
				dismissed,
				off:
				{
					connection: turnedOff.body,
					syncDue: await alarmDue("sync"),
					outboxDue: await alarmDue("outbox"),
				},
			},
		).toStrictEqual(
			{
				paused:
				{
					due: 204,
					queued: 201,
					connection:
					{
						connected: true,
						status: "expired",
						email: "alice@example.com",
						mirror: true,
						lastSyncAt: "number",
					},
					// The main page's poll says the mirror is paused and how many writes wait for sign-in; the flagged create is not among them.
					syncStatus:
					{
						phase: "idle",
						applied: 0,
						unconfirmedWrites: keptFlagged(),
						mirrorPaused:
						{
							connection: "expired",
							pendingWrites: 2,
							oldestPendingAt: "string",
						},
					},
					// The MCP server's outlinedb_cache_status reads the same pause through the cache.status op.
					cacheSync:
					{
						paused: true,
						connection: "expired",
						pendingWrites: 2,
						oldestPendingAt: "string",
						unconfirmedWrites: 2,
					},
					// One refused catch-up, and no password to log in again with.
					upstreamCalls: ["/push_and_poll"],
					// The earlier left-out create stays flagged: no catch-up has shown it.
					outbox:
					{
						pending: 2,
						flagged: 2,
						lastError: null,
					},
					syncDue: null,
					logins: 1,
					signalClosed: true,
				},
				resumed:
				{
					signedIn:
					{
						connected: true,
						status: "connected",
						email: "alice@example.com",
						mirror: true,
						lastSyncAt: "number",
					},
					// The queued write drains first, then the catch-up polls on from its transaction.
					pushes: [
						{
							from: "713",
							ops: ["bulk_create"],
						},
						{
							from: "714",
							ops: [],
						},
					],
					outbox:
					{
						pending: 0,
						flagged: 2,
						lastError: null,
					},
					syncScheduled: "number",
				},
				dismissed:
				{
					response:
					{
						status: 200,
						body:
						{
							dismissed: 2,
						},
					},
					outbox:
					{
						pending: 0,
						flagged: 0,
						lastError: null,
					},
					syncStatus:
					{
						status: 200,
						body:
						{
							phase: "idle",
							applied: 0,
						},
					},
				},
				off:
				{
					connection:
					{
						connected: true,
						status: "connected",
						email: "alice@example.com",
						mirror: false,
						lastSyncAt: "number",
					},
					syncDue: null,
					outboxDue: null,
				},
			},
		);
	}, 60_000);

	it("fails a run whose tree download died with its object instance, without downloading again or running its alarm on", async () =>
	{
		treeStalls = true;
		upstreamCalls.length = 0;
		// Earlier tests' imports parked their own first chunks, so the wait counts only what this run parks.
		const parkMark = await (await store()).parkMark();
		const started = await send("workflowy-import", "POST");
		// The first chunk lands in R2 while the body is still arriving: the tree is never held whole.
		await (await store()).parked("/chunks/0.json", parkMark);
		const parkedMidDownload = (await parkedObjects()).map((key) => key.replace(/^imports\/[^/]+\/[^/]+\//u, ""));
		await (await store()).fetch("http://localhost/__abort").catch(() => null);
		// Only the alarm the download armed before it started wakes the new instance; no status read helps it along.
		await settled();
		treeStalls = false;
		stalledTree?.close();
		const run = (await send("workflowy-import", "GET")).body as
		{
			run: Record<string, unknown>;
		};
		expect(
			{
				started: field(started.body, "run") !== null,
				parkedMidDownload,
				run:
				{
					phase: run.run.phase,
					status: run.run.status,
					message: run.run.message,
				},
				upstreamCalls,
				parked: await parkedObjects(),
				importDue: await alarmDue("import"),
			},
		).toStrictEqual(
			{
				started: true,
				parkedMidDownload: ["chunks/0.json"],
				run:
				{
					phase: "idle",
					status: "error",
					message: "the tree download ran out of memory or was interrupted; not retried",
				},
				// One download, never a second.
				upstreamCalls: ["/get_initialization_data", "/get_tree_data/"],
				parked: [],
				importDue: null,
			},
		);
	}, 60_000);

	it("marks the connection expired when workflowy.com refuses the stored session, keeping the outline", async () =>
	{
		const before = await probe("/__nodes");
		sessionsExpired = true;
		upstreamCalls.length = 0;
		await send("workflowy-import", "POST");
		const run = await importFinished();
		expect(
			{
				run:
				{
					status: run.status,
					message: run.message,
					phase: run.phase,
				},
				upstreamCalls,
				connection: (await send("workflowy-connection", "GET")).body,
				restart: await send("workflowy-import", "POST"),
				outlineKept: await probe("/__nodes"),
				cookie: await (await store()).openedWorkflowySession(),
			},
		).toStrictEqual(
			{
				run:
				{
					status: "expired",
					message: "workflowy-session-expired",
					phase: "idle",
				},
				upstreamCalls: ["/get_initialization_data"],
				connection:
				{
					connected: true,
					status: "expired",
					email: "alice@example.com",
					mirror: false,
					lastSyncAt: "number",
				},
				restart:
				{
					status: 409,
					body:
					{
						ok: false,
						status: 409,
						error: "workflowy-session-expired",
					},
				},
				outlineKept: before,
				cookie: null,
			},
		);
	}, 60_000);
});

/** A connection body with its `lastSyncAt` timestamp replaced by its type, so expectations stay exact. */
function typedSyncTime(body: unknown): unknown
{
	if (typeof body !== "object" || body === null || typeof Reflect.get(body, "lastSyncAt") !== "number")
	{
		return body;
	}
	return {
		...body,
		lastSyncAt: "number",
	};
}

/** A sync status with its paused mirror's oldest pending write time replaced by its type, which the test cannot pin. */
function typedPendingAt(body: unknown): unknown
{
	if (typeof body !== "object" || body === null)
	{
		return body;
	}
	const paused: unknown = Reflect.get(body, "mirrorPaused");
	if (typeof paused !== "object" || paused === null)
	{
		return body;
	}
	return {
		...body,
		mirrorPaused:
		{
			...paused,
			oldestPendingAt: typeof Reflect.get(paused, "oldestPendingAt"),
		},
	};
}
