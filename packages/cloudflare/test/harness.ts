import {mkdtempSync, readFileSync, readdirSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Miniflare} from "miniflare";
import {inject} from "vite-plus/test";
import type {MiniflareOptions} from "miniflare";

const clientDir = new URL("../../web/dist/client", import.meta.url).pathname;

type OutboundHandler = Extract<
	NonNullable<NonNullable<MiniflareOptions["workers"][number]["dev"]>["outboundService"]>,
	{
		type: "fetcher";
	}
>["handler"];

/** The one Worker in each harness, which its Durable Object bindings name. */
const WORKER_NAME = "outlinedb";

const bundles = new Map<string, string>();

/** The entry's bundle, which the bundle-workers global setup built once for the run; read once per test file. */
function workerBundle(entry: string): string
{
	const path = new URL(entry, import.meta.url).pathname;
	let bundle = bundles.get(path);
	if (bundle === undefined)
	{
		const file = inject("workerBundles")[path];
		if (file === undefined)
		{
			throw new Error(`No Worker bundle for ${path}: bundle-workers bundles src/worker.ts and test/*-entry.ts`);
		}
		bundle = readFileSync(file, "utf8");
		bundles.set(path, bundle);
	}
	return bundle;
}

export interface Harness
{
	mf: Miniflare;
	persistDir: string;
	dispose(keepData?: boolean): Promise<void>;
}

/** A Miniflare running the bundled Worker with persisted USER_STORE and OAUTH_STORE Durable Objects and the built client as assets. */
export async function startHarness(
	entry: string,
	className = "UserStore",
	existingPersistDir?: string,
	bindings: Record<string, string> =
	{
		DEV_IDENTITY: "dev",
	},
	extra:
	{
		outboundService?: (request: Request) => Promise<Response>;
	} = {},
): Promise<Harness>
{
	const script = workerBundle(entry);
	const persistDir = existingPersistDir ?? mkdtempSync(join(tmpdir(), "wf-cf-"));
	const {outboundService} = extra;
	const mf = new Miniflare(
		{
			// Each kind of resource persists in a folder of its own here: `do`, `r2` and `d1`.
			resourcePersistencePath: persistDir,
			workers: [
				{
					config:
					{
						name: WORKER_NAME,
						compatibilityDate: "2026-08-01",
						compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
						manifest:
						{
							mainModule: "worker.mjs",
							modulesRoot: "/",
							modules:
							{
								"worker.mjs":
								{
									type: "esm",
									contents: script,
								},
							},
						},
						env:
						{
							...Object.fromEntries(
								Object.entries(bindings).map(([name, value]) => [
									name,
									{
										type: "text" as const,
										value,
									},
								]),
							),
							USER_STORE:
							{
								type: "durable-object",
								worker: WORKER_NAME,
								exportName: className,
							},
							OAUTH_STORE:
							{
								type: "durable-object",
								worker: WORKER_NAME,
								exportName: "OAuthStore",
							},
							SNAPSHOTS:
							{
								type: "r2",
								name: "SNAPSHOTS",
							},
							FILES:
							{
								type: "r2",
								name: "FILES",
							},
							AUTH_DB:
							{
								type: "d1",
								id: "AUTH_DB",
							},
							TREE_DOWNLOADS:
							{
								type: "analytics-engine-dataset",
								name: "outlinedb_tree_downloads",
							},
							ASSETS:
							{
								type: "assets",
							},
						},
						exports:
						{
							[className]:
							{
								type: "durable-object",
								storage: "sqlite",
							},
							OAuthStore:
							{
								type: "durable-object",
								storage: "sqlite",
							},
						},
						assets:
						{
							directory: clientDir,
							hasUserWorker: true,
							notFoundHandling: "single-page-application",
							runWorkerFirst: false,
						},
					},
					...(outboundService === undefined
						? {}
						:
							{
								dev:
								{
									outboundService:
									{
										type: "fetcher",
										// The Workers and Miniflare request types describe the same object but do not match structurally.
										// oxlint-disable-next-line typescript/no-unsafe-type-assertion
										handler: outboundService as unknown as OutboundHandler,
									},
								},
							}),
				},
			],
		},
	);
	await mf.ready;
	return {
		mf,
		persistDir,
		async dispose(keepData = false)
		{
			await mf.dispose();
			if (!keepData)
			{
				rmSync(
					persistDir,
					{
						recursive: true,
						force: true,
					},
				);
			}
		},
	};
}

/** The AUTH_DB D1 binding, typed with the Workers types. */
export async function authDb(mf: Miniflare): Promise<D1Database>
{
	// Miniflare's D1 return type does not resolve here, so the linter sees an error type; cast to the Workers type.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-assertion
	return (await mf.getD1Database("AUTH_DB")) as unknown as D1Database;
}

const migrationsDir = new URL("../migrations/", import.meta.url);

/**
 * Apply the AUTH_DB migrations not yet recorded in `d1_migrations` (the table wrangler uses), in file-name order.
 * Returns the names it applied, so a re-run returns `[]`.
 */
export async function applyD1Migrations(mf: Miniflare): Promise<string[]>
{
	const db = await authDb(mf);
	await db
		.prepare(
			"CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)",
		)
		.run();
	const applied = new Set(
		(
			await db.prepare("SELECT name FROM d1_migrations").all<
			{
				name: string;
			}>()
		).results.map((row) => row.name),
	);
	const pending = readdirSync(migrationsDir)
		.filter((name) => name.endsWith(".sql") && !applied.has(name))
		.toSorted();
	for (const name of pending)
	{
		const statements = readFileSync(new URL(name, migrationsDir), "utf8")
			.split("\n")
			.filter((line) => !line.trim().startsWith("--"))
			.join("\n")
			.split(";")
			.map((statement) => statement.trim())
			.filter((statement) => statement !== "");
		await db.batch([
			...statements.map((statement) => db.prepare(statement)),
			db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").bind(name),
		]);
	}
	return pending;
}

/** Read a response body as JSON, inflating it first when the app compressed it (Miniflare drops the header). */
export async function readJson(response: {arrayBuffer(): Promise<ArrayBuffer>}): Promise<unknown>
{
	const bytes = new Uint8Array(await response.arrayBuffer());
	const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
	const body = gzipped ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")) : new Blob([bytes]);
	return new Response(body).json();
}

export interface SchemaRow
{
	type: string;
	name: string;
	sql: string;
}

export interface ProbeResult
{
	names: string[];
	schema: SchemaRow[];
	migrations: number;
	appliedOnBoot: number;
}

/** GET the probe path straight from the "dev" Durable Object, which the Worker does not route. */
export async function probeStore<T = ProbeResult>(mf: Miniflare, path = "/__probe"): Promise<T>
{
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Miniflare types its namespace with undici classes
	const ns = (await mf.getDurableObjectNamespace("USER_STORE")) as unknown as DurableObjectNamespace;
	const response = await ns.get(ns.idFromName("dev")).fetch(`http://localhost${path}`);
	return response.json();
}

/** Run one HTTP request and return how many `UserStore.call`s it made on the named Durable Object (needs the ProbeStore entry). */
export async function countStoreCalls(mf: Miniflare, name: string, request: () => Promise<unknown>): Promise<number>
{
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Miniflare types its namespace with undici classes
	const ns = (await mf.getDurableObjectNamespace("USER_STORE")) as unknown as DurableObjectNamespace;
	const stub = ns.get(ns.idFromName(name));
	await stub.fetch("http://localhost/__calls?reset");
	await request();
	const result:
	{
		calls: number;
	} = await (await stub.fetch("http://localhost/__calls")).json();
	return result.calls;
}
