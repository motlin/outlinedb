import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {drizzle} from "drizzle-orm/better-sqlite3";
import {Hono} from "hono";
import
{
	CacheService,
	readPendingAccountOutbox,
	readPendingOutbox,
	replaceExpansion,
	runUnitOfWork,
} from "@outlinedb/shared/cache";
import * as schema from "@outlinedb/shared/db";
import type {WorkflowyInternalAdapter} from "@outlinedb/shared/internal";
import {FAR_FUTURE_DATE} from "@outlinedb/shared/temporal";
import type {WorkflowyNode} from "@outlinedb/shared/types";
import type {AppEnv, ServerContext} from "../src/server/context.js";
import {httpAppFor} from "./http-app-for.js";
import {migratedMemoryDatabase} from "../../shared/test/helpers/migrated-memory-database.js";

function apiNode(
	id: string,
	parentId: string | null,
	priority: number,
	extra: Partial<WorkflowyNode> = {},
): WorkflowyNode
{
	return {
		id,
		name: id.toLowerCase(),
		note: null,
		parent_id: parentId,
		priority,
		createdAt: 100,
		modifiedAt: 200,
		...extra,
	};
}

/**
 * Home holds P, O and X. O (completed, note "n") holds C (which holds G) and D, an original that has a mirror
 * under X, and E, a mirror of X. P holds A, M (mirror of O), B. Detaching M copies five nodes; `maxCopyItems`
 * lowers the copy limit so a test crosses it with a few rows instead of thousands.
 */
function setup(expanded: string[] = [], maxCopyItems?: number)
{
	vi.useFakeTimers(
		{
			toFake: ["Date"],
		},
	);
	vi.setSystemTime(1_600_000_000_000);
	const sqlite = migratedMemoryDatabase();
	const db = drizzle(
		sqlite,
		{
			schema,
		},
	);
	const cacheService = new CacheService(db);
	cacheService.insertNode(apiNode("P", null, 0), null);
	cacheService.insertNode(
		apiNode(
			"O",
			null,
			1,
			{
				note: "n",
				completed: true,
				completedAt: 5,
			},
		),
		null,
	);
	cacheService.insertNode(apiNode("X", null, 2), null);
	cacheService.insertNode(
		apiNode(
			"C",
			"O",
			0,
			{
				data:
				{
					layoutMode: "board",
				},
			},
		),
		"O",
	);
	cacheService.insertNode(
		apiNode(
			"G",
			"C",
			0,
			{
				completed: true,
				completedAt: 6,
			},
		),
		"C",
	);
	cacheService.insertNode(apiNode("D", "O", 1), "O");
	cacheService.insertNode(apiNode("E", "O", 2), "O");
	cacheService.insertNode(apiNode("A", "P", 0), "P");
	cacheService.insertNode(apiNode("M", "P", 1), "P");
	cacheService.insertNode(apiNode("B", "P", 2), "P");
	cacheService.insertNode(apiNode("DM", "X", 0), "X");
	const link = sqlite.prepare(
		"INSERT INTO mirrors (mirror_id, original_id, system_from, system_to) VALUES (?, ?, ?, ?)",
	);
	link.run("M", "O", "2000-01-01T00:00:00.000Z", FAR_FUTURE_DATE);
	link.run("DM", "D", "2000-01-01T00:00:00.000Z", FAR_FUTURE_DATE);
	link.run("E", "X", "2000-01-01T00:00:00.000Z", FAR_FUTURE_DATE);
	// Writes start later than the seed: a unit of work may not overwrite a version from its own millisecond.
	vi.setSystemTime(1_700_000_000_000);
	let counter = 0;
	vi.spyOn(crypto, "randomUUID").mockImplementation(() =>
	{
		counter += 1;
		return `copy${counter}` as ReturnType<typeof crypto.randomUUID>;
	});
	// Expansion is account state: it lands in the seeded local store with account outbox rows, never pushed first.
	runUnitOfWork(db, (unitOfWork) =>
	{
		replaceExpansion(unitOfWork, [], 0);
	});
	/** The expansion keys pending for the account outbox. */
	const opened = () => readPendingAccountOutbox(db).map(({key}) => key);
	const expansionTest = vi.fn<WorkflowyInternalAdapter["expansionTest"]>(() => (id: string) => expanded.includes(id));
	const ctx =
	{
		db,
		cacheService,
		apiKey: "test-key",
		config: {} as ServerContext["config"],
		maxCopyItems,
		internalAuth: {},
		outboxWritten: () =>
		{
			// The drain is the host's; these tests read the pending rows it would deliver.
		},
		internalAdapter: () =>
			(
			{
				expansionTest,
			}) as unknown as WorkflowyInternalAdapter,
	} as unknown as ServerContext;
	const app = new Hono<AppEnv>();
	app.use("*", async (c, next) =>
	{
		c.set("ctx", ctx);
		await next();
	});
	app.route("/", httpAppFor(ctx));
	const post = async (path: string) =>
		app.fetch(
			new Request(
				`http://x/api/v1/nodes${path}`,
				{
					method: "POST",
				},
			),
		);
	/** The subtree under `id` as nested `[label, children]` (a mirror labelled with its original), a leaf left bare. */
	const outline = (id: string | null): unknown[] =>
		cacheService.getChildren(id).map((node) =>
		{
			const original = cacheService.getMirrorOriginal(node.id);
			const label = original === null ? `${node.id} ${node.name ?? ""}` : `${node.id} mirror of ${original}`;
			const children = outline(node.id);
			return children.length === 0 ? label : [label, children];
		});
	const pending = () => readPendingOutbox(db, 100).map(({nodeId, aspect}) => `${nodeId} ${aspect}`);
	return {
		opened,
		cacheService,
		post,
		outline,
		pending,
	};
}

afterEach(() =>
{
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("POST /api/v1/nodes/:id/detach-mirror", () =>
{
	it("copies a mirror locally as an open item at its slot: descendant mirrors and originals-with-mirrors stay mirrors, then removes the mirror", async () =>
	{
		const {post, outline, pending} = setup();

		const res = await post("/M/detach-mirror");

		const {node} = (await res.json()) as
		{
			node:
			{
				id: string;
				parent_id: string | null;
				isMirror: boolean;
				completedAt: number | null;
			};
		};

		expect(
			{
				status: res.status,
				node:
				{
					id: node.id,
					parentId: node.parent_id,
					isMirror: node.isMirror,
					completedAt: node.completedAt,
				},
				outline: outline("P"),
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 201,
				node:
				{
					id: "copy1",
					parentId: "P",
					isMirror: false,
					completedAt: null,
				},
				outline: [
					"A a",
					["copy1 o", [["copy2 c", ["copy3 g"]], "copy4 mirror of D", "copy5 mirror of X"]],
					"B b",
				],
				// O stops listing M upstream; the copy's descendants ride in its create.
				pending: [
					"M delete",
					"O mirror",
					"copy1 create",
					"copy1 placement",
					"copy2 create",
					"copy3 create",
					"copy4 create",
					"copy4 mirror",
					"copy5 create",
					"copy5 mirror",
				],
			},
		);
	});

	it("keeps an original's own completion when it detaches in place, and deletes it so its first mirror takes over", async () =>
	{
		const {cacheService, post, outline} = setup();

		const res = await post("/O/detach-mirror");

		// O took M's slot under P; its copy sits where O was.

		expect(
			{
				status: res.status,
				home: outline(null),
				copyCompleted: cacheService.getNode("copy1")?.completedAt !== null,
			},
		).toStrictEqual(
			{
				status: 201,
				home: [
					["P p", ["A a", ["O o", [["C c", ["G g"]], "D d", "E mirror of X"]], "B b"]],
					["copy1 o", [["copy2 c", ["copy3 g"]], "copy4 mirror of D", "copy5 mirror of X"]],
					["X x", ["DM mirror of D"]],
				],
				copyCompleted: true,
			},
		);
	});

	it("opens the copy like the detached row", async () =>
	{
		const {opened, post} = setup(["M", "C"]);

		await post("/M/detach-mirror");

		expect(opened()).toStrictEqual(["copy1", "copy2"]);
	});

	it("refuses a subtree of more than the copy limit without writing, naming the limit", async () =>
	{
		const {cacheService, post, pending} = setup([], 5);
		cacheService.insertNode(apiNode("extra", "G", 0), "G");

		const res = await post("/M/detach-mirror");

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
					error: "Detaching mirror subtrees containing more than 5 items is not supported.",
				},
				pending: [],
			},
		);
	});

	it("counts a descendant mirror or original-with-mirrors as the one node it copies to, however large its subtree", async () =>
	{
		const {cacheService, post, outline} = setup([], 5);
		for (const parent of ["X", "D"])
		{
			cacheService.storeApiResponse(
				Array.from(
					{
						length: 5,
					},
					(_, i) => apiNode(`${parent}bulk${i}`, parent, i + 1),
				),
				parent,
			);
		}

		const res = await post("/M/detach-mirror");

		expect(
			{
				status: res.status,
				outline: outline("P"),
			},
		).toStrictEqual(
			{
				status: 201,
				outline: [
					"A a",
					["copy1 o", [["copy2 c", ["copy3 g"]], "copy4 mirror of D", "copy5 mirror of X"]],
					"B b",
				],
			},
		);
	});

	it("refuses a subtree deeper than 50 levels without writing, rather than cutting it off", async () =>
	{
		const {cacheService, post, pending} = setup();
		let parent = "G";
		for (let level = 0; level < 49; level++)
		{
			const id = `deep${level}`;
			cacheService.insertNode(apiNode(id, parent, 0), parent);
			parent = id;
		}

		const res = await post("/M/detach-mirror");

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
					error: "Detaching mirror subtrees more than 50 levels deep is not supported.",
				},
				pending: [],
			},
		);
	});

	it("refuses a plain node", async () =>
	{
		const {post, pending} = setup();

		const res = await post("/A/detach-mirror");

		expect(
			{
				status: res.status,
				pending: pending(),
			},
		).toStrictEqual(
			{
				status: 400,
				pending: [],
			},
		);
	});
});
