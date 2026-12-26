import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {drizzle} from "drizzle-orm/better-sqlite3";
import {Hono} from "hono";
import {CacheService, readPendingOutbox} from "@outlinedb/shared/cache";
import * as schema from "@outlinedb/shared/db";
import {FAR_FUTURE_DATE, systemTimeAt} from "@outlinedb/shared/temporal";
import {WorkflowyInternalClient} from "@outlinedb/shared/api";
import {WorkflowyInternalAdapter} from "@outlinedb/shared/internal";
import type {WorkflowyNode} from "@outlinedb/shared/types";
import type {AppEnv, ServerContext} from "../src/server/context.js";
import type {BatchResponse} from "../src/node-types.js";
import {httpAppFor} from "./http-app-for.js";
import {fakeSessionStore} from "../../shared/test/helpers/fake-internal-api.js";
import {migratedMemoryDatabase} from "../../shared/test/helpers/migrated-memory-database.js";

const WRITE_CLIENT_REQUIRED = "WORKFLOWY_API_KEY environment variable is required";
const NEW_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

function apiNode(id: string, parentId: string | null, priority: number): WorkflowyNode
{
	return {
		id,
		name: id.toUpperCase(),
		note: null,
		parent_id: parentId,
		priority,
		createdAt: 100,
		modifiedAt: 200,
	};
}

/** An internal adapter whose every member fails the test: a mirror-mode tree write never calls upstream. */
function untouchableAdapter(db: ServerContext["db"]): WorkflowyInternalAdapter
{
	return new Proxy(
		new WorkflowyInternalAdapter(
			{
				client: new WorkflowyInternalClient(
					{
						sessionStore: fakeSessionStore(),
					},
				),
				db,
			},
		),
		{
			get: (_target, member) =>
			{
				throw new Error(`a mirror-mode tree write called the adapter's ${String(member)}`);
			},
		},
	);
}

/** A mirror Node host whose Home holds `a`, `b`, `c` (priorities 0..2); `configured` gives it the internal API. */
function setup(configured: boolean)
{
	const sqlite = migratedMemoryDatabase();
	const db = drizzle(
		sqlite,
		{
			schema,
		},
	);
	const cacheService = new CacheService(db);
	for (const [index, id] of ["a", "b", "c"].entries())
	{
		cacheService.insertNode(apiNode(id, null, index), null);
	}
	const ctx =
	{
		db,
		cacheService,
		mode: "mirror",
		apiKey: "test-key",
		config: {} as ServerContext["config"],
		internalAuth: configured ? {} : undefined,
		internalAdapter: () => (configured ? untouchableAdapter(db) : undefined),
	} as unknown as ServerContext;
	const app = new Hono<AppEnv>();
	app.use("*", async (c, next) =>
	{
		c.set("ctx", ctx);
		await next();
	});
	app.route("/", httpAppFor(ctx));
	const post = async (path: string, body: unknown) =>
		app.fetch(
			new Request(
				`http://x/api/v1/nodes${path}`,
				{
					method: "POST",
					headers:
					{
						"content-type": "application/json",
					},
					body: JSON.stringify(body),
				},
			),
		);
	/** A parent's children in order (Home's for `null`). */
	const order = (parentId: string | null) => cacheService.getChildren(parentId).map(({id}) => id);
	/** How many distinct times the content versions written after the seed start at. */
	const versionStarts = () =>
		new Set(
			db
				.select()
				.from(schema.nodeContent)
				.all()
				.map(({systemFrom}) => systemFrom)
				.filter((systemFrom) => systemFrom >= systemTimeAt("2026-03-01 00:00:01.000")),
		).size;
	/** Every pending outbox row as `id:aspect`, sorted. */
	const pending = () =>
		readPendingOutbox(db, 1000)
			.map(({nodeId, aspect}) => `${nodeId}:${aspect}`)
			// oxlint-disable-next-line unicorn/no-array-sort -- the test tsconfig lib has no toSorted
			.sort();
	/**
	 * Add `r`, a references root hidden from every list the client reads, at the bottom as a first backlink puts it,
	 * then append `c` below it, as a later create or move at the end does: Home holds a, b, r, c.
	 */
	const addHiddenReferencesRoot = async () =>
	{
		cacheService.insertNode(apiNode("r", null, 3), null);
		db.insert(schema.referencesRoots)
			.values(
				{
					nodeId: "r",
					systemFrom: 0,
					systemTo: FAR_FUTURE_DATE,
				},
			)
			.run();
		await post(
			"/c/move",
			{
				parent_id: "home",
			},
		);
	};
	return {
		cacheService,
		post,
		order,
		pending,
		versionStarts,
		addHiddenReferencesRoot,
	};
}

describe("POST /api/v1/nodes in mirror mode", () =>
{
	it("creates locally at the exact index under a client-generated id and records the create for the drain", async () =>
	{
		const {order, pending, post} = setup(true);

		const res = await post(
			"",
			{
				parent_id: "home",
				name: "",
				index: 1,
				id: NEW_ID,
			},
		);
		const body = (await res.json()) as
		{
			node:
			{
				id: string;
				priority: number;
			};
		};

		expect(
			{
				status: res.status,
				node: [body.node.id, body.node.priority],
				order: order(null),
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 201,
				node: [NEW_ID, 1],
				order: ["a", NEW_ID, "b", "c"],
				pending: [`${NEW_ID}:create`, `${NEW_ID}:placement`],
			},
		);
	});

	it("creates at the bottom when the index is omitted", async () =>
	{
		const {order, post} = setup(true);

		await post(
			"",
			{
				parent_id: "home",
				name: "x",
				id: NEW_ID,
			},
		);

		expect(order(null)).toStrictEqual(["a", "b", "c", NEW_ID]);
	});

	it("counts the index among the siblings the client lists, skipping a hidden references root", async () =>
	{
		const {order, post, addHiddenReferencesRoot} = setup(true);
		await addHiddenReferencesRoot();
		const listedBefore = order(null);

		// Enter at the end of `c`, the last listed child: the slot after it among the listed a, b, c.
		await post(
			"",
			{
				parent_id: "home",
				name: "",
				index: 3,
				id: NEW_ID,
			},
		);

		expect([listedBefore, order(null)]).toStrictEqual([
			["a", "b", "r", "c"],
			["a", "b", "r", "c", NEW_ID],
		]);
	});

	it("keeps note and layoutMode and treats a null parent as Home", async () =>
	{
		const {order, post} = setup(true);

		const res = await post(
			"",
			{
				parent_id: null,
				name: "x",
				note: "n",
				layoutMode: "board",
				index: 0,
				id: NEW_ID,
			},
		);
		const {node} = (await res.json()) as
		{
			node:
			{
				name: string;
				note: string | null;
				data:
				{
					layoutMode: string | null;
				};
			};
		};

		expect(
			{
				node: [node.name, node.note, node.data.layoutMode],
				order: order(null),
			},
		).toStrictEqual(
			{
				node: ["x", "n", "board"],
				order: [NEW_ID, "a", "b", "c"],
			},
		);
	});

	it("rejects a malformed or already used client id", async () =>
	{
		const {post} = setup(true);

		const malformed = await post(
			"",
			{
				parent_id: "home",
				name: "",
				id: "not-a-uuid",
			},
		);
		await post(
			"",
			{
				parent_id: "home",
				name: "",
				id: NEW_ID,
			},
		);
		const taken = await post(
			"",
			{
				parent_id: "home",
				name: "",
				id: NEW_ID,
			},
		);

		expect(
			{
				malformed: [malformed.status, await malformed.json()],
				taken: [taken.status, await taken.json()],
			},
		).toStrictEqual(
			{
				malformed: [
					400,
					{
						error: "Invalid request body",
					},
				],
				taken: [
					409,
					{
						error: `Node already exists: ${NEW_ID}`,
					},
				],
			},
		);
	});

	it("maps a legacy negative position to the top", async () =>
	{
		const {order, post} = setup(true);
		await post(
			"",
			{
				parent_id: "a",
				name: "first",
			},
		);

		await post(
			"",
			{
				parent_id: "a",
				name: "x",
				position: -1,
				id: NEW_ID,
			},
		);

		expect(order("a")[0]).toBe(NEW_ID);
	});

	it("answers 500 without the internal API to drain through", async () =>
	{
		const {order, post} = setup(false);

		const res = await post(
			"",
			{
				parent_id: "home",
				name: "x",
			},
		);

		expect(
			{
				status: res.status,
				body: await res.json(),
				order: order(null),
			},
		).toStrictEqual(
			{
				status: 500,
				body:
				{
					error: WRITE_CLIENT_REQUIRED,
				},
				order: ["a", "b", "c"],
			},
		);
	});
});

describe("POST /api/v1/nodes/batch", () =>
{
	afterEach(() =>
	{
		vi.useRealTimers();
	});

	const batch = async (post: ReturnType<typeof setup>["post"], writes: [op: string, input: object][]) =>
		post(
			"/batch",
			{
				writes: writes.map(([op, input]) => (
				{
					op,
					input,
				})),
			},
		);

	it("runs unrelated writes in order in one millisecond and one transaction, answering each", async () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["Date"],
				now: new Date("2026-03-01T00:00:00.000Z"),
			},
		);
		const {cacheService, order, pending, post, versionStarts} = setup(true);
		vi.setSystemTime(new Date("2026-03-01T00:00:01.000Z"));

		const res = await batch(post, [
			[
				"nodes.delete",
				{
					id: "b",
				},
			],
			[
				"nodes.create",
				{
					id: NEW_ID,
					parent_id: "None",
					index: 0,
					name: "",
				},
			],
			[
				"nodes.update",
				{
					id: NEW_ID,
					name: "typed",
				},
			],
			[
				"nodes.update",
				{
					id: "c",
					name: "typed too",
				},
			],
			[
				"nodes.moveOne",
				{
					id: "c",
					parent_id: NEW_ID,
				},
			],
			[
				"nodes.complete",
				{
					id: "c",
				},
			],
			[
				"nodes.complete",
				{
					id: "a",
				},
			],
			[
				"nodes.restore",
				{
					id: "b",
					parent_id: "None",
					index: 0,
				},
			],
		]);
		const {results} = (await res.json()) as BatchResponse;
		const c = cacheService.getNode("c");

		expect(
			{
				status: res.status,
				ok: results.map((result) => result.ok),
				home: order(null),
				under: order(NEW_ID),
				names: [cacheService.getNode(NEW_ID)?.name, c?.name],
				completed: [cacheService.getNode("a")?.completedAt, c?.completedAt],
				pending: pending(),
				versionStarts: versionStarts(),
			},
		).toStrictEqual(
			{
				status: 200,
				ok: Array.from(
					{
						length: 8,
					},
					() => true,
				),
				home: ["b", NEW_ID, "a"],
				under: ["c"],
				names: ["typed", "typed too"],
				completed: [new Date("2026-03-01T00:00:01.000Z"), new Date("2026-03-01T00:00:01.000Z")],
				pending: [
					`${NEW_ID}:create`,
					`${NEW_ID}:name`,
					`${NEW_ID}:placement`,
					"a:completion",
					"b:create",
					"b:delete",
					"b:placement",
					"c:completion",
					"c:name",
					"c:placement",
				],
				versionStarts: 1,
			},
		);
	});

	it("answers a refused write by itself and keeps the others", async () =>
	{
		const {cacheService, order, pending, post} = setup(true);

		const res = await batch(post, [
			[
				"nodes.update",
				{
					id: "c",
					name: "typed",
				},
			],
			[
				"nodes.moveOne",
				{
					id: "c",
					parent_id: "c",
				},
			],
			[
				"nodes.complete",
				{
					id: "gone",
				},
			],
			[
				"nodes.moveOne",
				{
					id: "c",
					parent_id: "None",
					index: 0,
				},
			],
		]);
		const {results} = (await res.json()) as BatchResponse;

		expect(
			{
				status: res.status,
				results: results.map((result) => (result.ok ? "ok" : [result.status, result.body])),
				name: cacheService.getNode("c")?.name,
				order: order(null),
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 200,
				results: [
					"ok",
					[
						400,
						{
							error: "Cannot move c under its own subtree",
						},
					],
					[
						404,
						{
							error: "Node not found",
						},
					],
					"ok",
				],
				name: "typed",
				order: ["c", "a", "b"],
				pending: ["c:name", "c:placement"],
			},
		);
	});

	it("refuses a delete after another write, which a restore could not bring back", async () =>
	{
		const {cacheService, post} = setup(true);

		const res = await batch(post, [
			[
				"nodes.update",
				{
					id: "c",
					name: "typed",
				},
			],
			[
				"nodes.delete",
				{
					id: "c",
				},
			],
		]);

		expect(
			{
				status: res.status,
				name: cacheService.getNode("c")?.name,
			},
		).toStrictEqual(
			{
				status: 400,
				name: "C",
			},
		);
	});
});

describe("POST /api/v1/nodes/:id/move and /move in mirror mode", () =>
{
	it("moves one node to the exact index, records its placement and returns the affected sibling list", async () =>
	{
		const {order, pending, post} = setup(true);

		const res = await post(
			"/c/move",
			{
				parent_id: "home",
				index: 0,
			},
		);
		const {nodes} = (await res.json()) as
		{
			nodes:
			{
				id: string;
			}[];
		};

		expect(
			{
				status: res.status,
				nodes: nodes.map(({id}) => id),
				order: order(null),
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 200,
				nodes: ["c", "a", "b"],
				order: ["c", "a", "b"],
				pending: ["c:placement"],
			},
		);
	});

	it("counts the index among the siblings the client lists, skipping a hidden references root", async () =>
	{
		const {order, post, addHiddenReferencesRoot} = setup(true);
		await addHiddenReferencesRoot();

		// Move-down of `b` below `c`, the last listed child: slot 3 among the listed a, b, c, counted before removal.
		await post(
			"/b/move",
			{
				parent_id: "home",
				index: 3,
			},
		);
		const afterMoveDown = order(null);
		// Move-up of `b` back above `c`: slot 1 among the listed a, c, b puts it right before `c`.
		await post(
			"/move",
			{
				ids: ["b"],
				parent_id: "home",
				index: 1,
			},
		);

		expect([afterMoveDown, order(null)]).toStrictEqual([
			["a", "r", "c", "b"],
			["a", "r", "b", "c"],
		]);
	});

	it("moves to the bottom when the index is omitted", async () =>
	{
		const {order, post} = setup(true);

		await post(
			"/c/move",
			{
				parent_id: "a",
			},
		);

		expect([order(null), order("a")]).toStrictEqual([["a", "b"], ["c"]]);
	});

	it("moves a block, then several blocks in turn", async () =>
	{
		const {order, pending, post} = setup(true);

		await post(
			"/move",
			{
				ids: ["b", "c"],
				parent_id: "a",
				index: 0,
			},
		);
		const blockOrder = [order(null), order("a")];
		await post(
			"/move",
			{
				moves: [
					{
						ids: ["c"],
						parent_id: "b",
						index: 0,
					},
					{
						ids: ["b"],
						parent_id: null,
					},
				],
			},
		);

		expect(
			{
				blockOrder,
				order: [order(null), order("a"), order("b")],
				pending: pending(),
			},
		).toStrictEqual(
			{
				blockOrder: [["a"], ["b", "c"]],
				order: [["a", "b"], [], ["c"]],
				pending: ["b:placement", "c:placement"],
			},
		);
	});

	it("rejects a move onto the node itself or into its own subtree with 400 and writes nothing", async () =>
	{
		const {order, pending, post} = setup(true);
		await post(
			"/c/move",
			{
				parent_id: "a",
			},
		);
		const before = pending();

		const onto = await post(
			"/a/move",
			{
				parent_id: "a",
			},
		);
		const under = await post(
			"/move",
			{
				ids: ["b", "a"],
				parent_id: "c",
			},
		);

		expect(
			{
				onto:
				{
					status: onto.status,
					body: await onto.json(),
				},
				under:
				{
					status: under.status,
					body: await under.json(),
				},
				order: [order(null), order("a"), order("c")],
				pending: pending(),
			},
		).toStrictEqual(
			{
				onto:
				{
					status: 400,
					body:
					{
						error: "Cannot move a under its own subtree",
					},
				},
				under:
				{
					status: 400,
					body:
					{
						error: "Cannot move a under its own subtree",
					},
				},
				order: [["a", "b"], ["c"], []],
				pending: before,
			},
		);
	});

	it("rejects a move into a deleted or unknown parent with 404 and writes nothing", async () =>
	{
		const {cacheService, order, pending, post} = setup(true);
		// Deleted upstream and already caught up: no pending delete.
		cacheService.deleteNode("c");

		const single = await post(
			"/a/move",
			{
				parent_id: "c",
			},
		);
		const block = await post(
			"/move",
			{
				ids: ["a", "b"],
				parent_id: NEW_ID,
			},
		);

		expect(
			{
				single:
				{
					status: single.status,
					body: await single.json(),
				},
				block:
				{
					status: block.status,
					body: await block.json(),
				},
				order: order(null),
				pending: pending(),
			},
		).toStrictEqual(
			{
				single:
				{
					status: 404,
					body:
					{
						error: "Parent node not found",
					},
				},
				block:
				{
					status: 404,
					body:
					{
						error: "Parent node not found",
					},
				},
				order: ["a", "b"],
				pending: [],
			},
		);
	});

	it("rejects a body without ids", async () =>
	{
		const {pending, post} = setup(true);

		const res = await post(
			"/move",
			{
				parent_id: "a",
				index: 0,
			},
		);

		expect(
			{
				status: res.status,
				body: await res.json(),
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 400,
				body:
				{
					error: "Invalid request body",
				},
				pending: [],
			},
		);
	});
});

describe("POST /api/v1/nodes/:id/restore in mirror mode", () =>
{
	it("restores a deleted node from its local history into the given slot and records the create", async () =>
	{
		const {cacheService, order, pending, post} = setup(true);
		// Deleted upstream and already caught up: no pending delete.
		cacheService.deleteNode("c");

		const res = await post(
			"/c/restore",
			{
				parent_id: "home",
				index: 0,
			},
		);
		const {node} = (await res.json()) as
		{
			node:
			{
				id: string;
			};
		};

		expect(
			{
				status: res.status,
				node: node.id,
				order: order(null),
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 200,
				node: "c",
				order: ["c", "a", "b"],
				pending: ["c:create", "c:placement"],
			},
		);
	});

	it("restores to the original location without a slot", async () =>
	{
		const {cacheService, order, post} = setup(true);
		cacheService.deleteNode("b");

		await post("/b/restore", {});

		expect(order(null)).toStrictEqual(["a", "b", "c"]);
	});

	it("answers 409 when the node is not deleted", async () =>
	{
		const {pending, post} = setup(true);

		const res = await post("/a/restore", {});

		expect(
			{
				status: res.status,
				body: await res.json(),
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 409,
				body:
				{
					error: "Node is not deleted",
				},
				pending: [],
			},
		);
	});
});

describe("POST /api/v1/nodes/trees in mirror mode", () =>
{
	it("creates the trees locally at the slot and records a create for every node, and a placement for each root", async () =>
	{
		const {order, pending, post} = setup(true);

		const res = await post(
			"/trees",
			{
				parent_id: null,
				index: 1,
				after_id: "a",
				trees: [
					{
						name: "x",
						children: [
							{
								name: "y",
							},
						],
					},
					{
						name: "z",
					},
				],
			},
		);
		const {ids} = (await res.json()) as
		{
			ids: string[];
		};
		const [x = "", z = ""] = ids;
		const [y = ""] = order(x);

		expect(
			{
				status: res.status,
				order: order(null),
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 201,
				order: ["a", x, z, "b", "c"],
				pending: [
					`${x}:create`,
					`${x}:placement`,
					`${y}:create`,
					`${z}:create`,
					`${z}:placement`,
					// oxlint-disable-next-line unicorn/no-array-sort -- the test tsconfig lib has no toSorted
				].sort(),
			},
		);
	});

	it("rejects more than 10000 nodes in total", async () =>
	{
		const {pending, post} = setup(true);
		const trees = [
			{
				name: "p",
				children: Array.from(
					{
						length: 10_000,
					},
					() => (
					{
						name: "c",
					}),
				),
			},
		];

		const res = await post(
			"/trees",
			{
				parent_id: "home",
				index: 0,
				trees,
			},
		);

		expect(
			{
				status: res.status,
				body: await res.json(),
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 400,
				body:
				{
					error: "Too many nodes: 10001 (max 10000)",
				},
				pending: [],
			},
		);
	});

	it("answers 500 without the internal API to drain through", async () =>
	{
		const {post} = setup(false);

		const res = await post(
			"/trees",
			{
				parent_id: "home",
				index: 0,
				trees: [
					{
						name: "a",
					},
				],
			},
		);

		expect(res.status).toBe(500);
	});
});
