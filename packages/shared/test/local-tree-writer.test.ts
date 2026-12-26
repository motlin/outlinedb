import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {and, asc, eq, gte, inArray, isNull} from "drizzle-orm";
import {drizzle} from "drizzle-orm/better-sqlite3";
import {AccountNotProvisionedError} from "../src/cache/account-store.js";
import {provisionLocalAccount} from "../src/cache/local-account.js";
import {LocalTreeWriter} from "../src/cache/local-tree-writer.js";
import {OutboxRecorder, pendingAspects} from "../src/cache/outbox.js";
import type {OutboxAspect} from "../src/cache/outbox.js";
import {SameMicrosecondOverwriteError} from "../src/cache/temporal-merge.js";
import * as schema from "../src/db/schema.js";
import
{
	mirrors,
	nodeContent,
	nodeDisplayMetadata,
	nodeMetadata,
	nodeTableCellSizes,
	outbox,
	rootPreferences,
} from "../src/db/schema.js";
import {FAR_FUTURE_DATE, systemTimeAt} from "../src/temporal/constants.js";
import {migratedMemoryDatabase} from "./helpers/migrated-memory-database.js";

const SEEDED_AT = systemTimeAt("2026-01-01 00:00:00.000");
const SEEDED = new Date("2026-01-01T00:00:00.000Z");
const NOW = systemTimeAt("2026-03-01 00:00:00.000");
const NOW_DATE = new Date("2026-03-01T00:00:00.000Z");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const LINKED_ID = "00000000-0000-4000-8000-0123456789ab";
const LINK_TO_NEW = '<a href="https://workflowy.com/#/0123456789ab">new</a>';
const NEW_ROW =
{
	id: "n",
	parentId: "p",
	name: "",
};

type Seed = [id: string, parentId: string | null, priority: number][];

/**
 * Home holds p and q; p holds a, b and c; c holds c1; q holds x. m, under q, mirrors c1. Every row is current since
 * SEEDED_AT, with priorities already 0..n-1.
 */
const SEED: Seed = [
	["p", null, 0],
	["q", null, 1],
	["a", "p", 0],
	["b", "p", 1],
	["c", "p", 2],
	["c1", "c", 0],
	["x", "q", 0],
	["m", "q", 1],
];

function setup()
{
	const sqlite = migratedMemoryDatabase();
	const database = drizzle(
		sqlite,
		{
			schema,
		},
	);
	database
		.insert(nodeContent)
		.values(
			SEED.map(([id, parentId]) => (
			{
				id,
				name: id === "m" ? null : id,
				note: null,
				parentId,
				systemFrom: SEEDED_AT,
				systemTo: FAR_FUTURE_DATE,
			})),
		)
		.run();
	database
		.insert(nodeMetadata)
		.values(
			SEED.map(([id, , priority]) => (
			{
				nodeId: id,
				orderKey: `a${priority}`,
				createdAt: SEEDED,
				modifiedAt: SEEDED,
				systemFrom: SEEDED_AT,
				systemTo: FAR_FUTURE_DATE,
			})),
		)
		.run();
	database
		.insert(mirrors)
		.values(
			{
				mirrorId: "m",
				originalId: "c1",
				systemFrom: SEEDED_AT,
				systemTo: FAR_FUTURE_DATE,
			},
		)
		.run();

	const writer = new LocalTreeWriter(
		database,
		{
			outbox: new OutboxRecorder(),
		},
	);

	/** A parent's current children (Home's for null) in sibling order, with their order key. */
	const siblings = (parentId: string | null) =>
		database
			.select(
				{
					id: nodeContent.id,
					name: nodeContent.name,
					orderKey: nodeMetadata.orderKey,
				},
			)
			.from(nodeContent)
			.innerJoin(
				nodeMetadata,
				and(eq(nodeMetadata.nodeId, nodeContent.id), eq(nodeMetadata.systemTo, FAR_FUTURE_DATE)),
			)
			.where(
				and(
					parentId === null ? isNull(nodeContent.parentId) : eq(nodeContent.parentId, parentId),
					eq(nodeContent.systemTo, FAR_FUTURE_DATE),
				),
			)
			.orderBy(asc(nodeMetadata.orderKey), asc(nodeMetadata.createdAt), asc(nodeContent.id))
			.all();

	/** Every node_metadata version, closed ones included, of `ids`. */
	const metadataVersions = (ids: string[]) =>
		database
			.select(
				{
					nodeId: nodeMetadata.nodeId,
					orderKey: nodeMetadata.orderKey,
					createdAt: nodeMetadata.createdAt,
					modifiedAt: nodeMetadata.modifiedAt,
					completedAt: nodeMetadata.completedAt,
					layoutMode: nodeMetadata.layoutMode,
					systemFrom: nodeMetadata.systemFrom,
					systemTo: nodeMetadata.systemTo,
				},
			)
			.from(nodeMetadata)
			.where(inArray(nodeMetadata.nodeId, ids))
			.orderBy(asc(nodeMetadata.nodeId), asc(nodeMetadata.systemFrom))
			.all();

	/** Every node_content version, closed ones included, of `ids`. */
	const contentVersions = (ids: string[]) =>
		database
			.select()
			.from(nodeContent)
			.where(inArray(nodeContent.id, ids))
			.orderBy(asc(nodeContent.id), asc(nodeContent.systemFrom))
			.all();

	const mirrorVersions = () => database.select().from(mirrors).all();

	const outboxRows = () =>
		database.select().from(outbox).orderBy(asc(outbox.nodeId), asc(outbox.aspect), asc(outbox.systemFrom)).all();

	const displayVersions = () =>
		database.select().from(nodeDisplayMetadata).orderBy(asc(nodeDisplayMetadata.systemFrom)).all();

	const cellSizeVersions = () => database.select().from(nodeTableCellSizes).all();

	const homeLayoutVersions = () =>
		database
			.select(
				{
					userId: rootPreferences.userId,
					homeLayoutMode: rootPreferences.homeLayoutMode,
					systemFrom: rootPreferences.systemFrom,
					systemTo: rootPreferences.systemTo,
				},
			)
			.from(rootPreferences)
			.orderBy(asc(rootPreferences.systemFrom))
			.all();

	return {
		database,
		writer,
		siblings,
		metadataVersions,
		contentVersions,
		mirrorVersions,
		outboxRows,
		displayVersions,
		cellSizeVersions,
		homeLayoutVersions,
	};
}

/** A current outbox row first enqueued at `at`. */
function pending(nodeId: string, aspect: OutboxAspect, at = NOW)
{
	return {
		nodeId,
		aspect,
		enqueuedAt: at,
		lastError: null,
		leftOutOp: null,
		systemFrom: at,
		systemTo: FAR_FUTURE_DATE,
	};
}

/** A metadata version a seeded node keeps, or the one it ends at `NOW`, keyed as the integer key of its seed position. */
function seeded(nodeId: string, priority: number, systemTo = FAR_FUTURE_DATE)
{
	return {
		nodeId,
		orderKey: `a${priority}`,
		createdAt: SEEDED,
		modifiedAt: SEEDED,
		completedAt: null,
		layoutMode: null,
		systemFrom: SEEDED_AT,
		systemTo,
	};
}

/** The version a seeded node opens at `NOW`, before the changes a test spreads over it. */
function reversioned(nodeId: string, priority: number)
{
	return {
		...seeded(nodeId, priority),
		systemFrom: NOW,
	};
}

describe("LocalTreeWriter", () =>
{
	beforeEach(() =>
	{
		vi.useFakeTimers(
			{
				toFake: ["Date"],
				now: NOW_DATE,
			},
		);
	});

	afterEach(() =>
	{
		vi.useRealTimers();
	});

	it("creates a node at the top with the client's id and a key before its first sibling, writing no sibling", () =>
	{
		const {writer, siblings, metadataVersions, contentVersions, outboxRows} = setup();

		const result = writer.createAt(
			{
				parentId: "p",
				index: 0,
				id: "n",
				name: "new",
				note: "a note",
			},
		);

		expect(
			{
				result,
				siblings: siblings("p"),
				metadata: metadataVersions(["a", "b", "c", "n"]),
				content: contentVersions(["n"]),
				outbox: outboxRows(),
			},
		).toStrictEqual(
			{
				result:
				{
					id: "n",
				},
				siblings: [
					{
						id: "n",
						name: "new",
						orderKey: "Zz",
					},
					{
						id: "a",
						name: "a",
						orderKey: "a0",
					},
					{
						id: "b",
						name: "b",
						orderKey: "a1",
					},
					{
						id: "c",
						name: "c",
						orderKey: "a2",
					},
				],
				metadata: [
					seeded("a", 0),
					seeded("b", 1),
					seeded("c", 2),
					{
						nodeId: "n",
						orderKey: "Zz",
						createdAt: NOW_DATE,
						modifiedAt: NOW_DATE,
						completedAt: null,
						layoutMode: null,
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				content: [
					{
						id: "n",
						name: "new",
						note: "a note",
						parentId: "p",
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				outbox: [pending("n", "create"), pending("n", "placement")],
			},
		);
	});

	it("creates a node in the middle by index with a key between its neighbours, writing no sibling", () =>
	{
		const {writer, siblings, metadataVersions} = setup();

		writer.createAt(
			{
				parentId: "p",
				index: 1,
				id: "n",
				name: "new",
			},
		);

		expect(
			{
				siblings: siblings("p"),
				metadata: metadataVersions(["a", "b", "c"]),
			},
		).toStrictEqual(
			{
				siblings: [
					{
						id: "a",
						name: "a",
						orderKey: "a0",
					},
					{
						id: "n",
						name: "new",
						orderKey: "a0V",
					},
					{
						id: "b",
						name: "b",
						orderKey: "a1",
					},
					{
						id: "c",
						name: "c",
						orderKey: "a2",
					},
				],
				metadata: [seeded("a", 0), seeded("b", 1), seeded("c", 2)],
			},
		);
	});

	it("creates a node between siblings with tied keys, rekeying only the tied sibling after the slot", () =>
	{
		const {database, writer, siblings, metadataVersions} = setup();
		// b ties a's key, so created_at and then id put it after a.
		database
			.update(nodeMetadata)
			.set(
				{
					orderKey: "a0",
				},
			)
			.where(eq(nodeMetadata.nodeId, "b"))
			.run();

		writer.createAt(
			{
				parentId: "p",
				index: 1,
				id: "n",
				name: "new",
			},
		);

		expect(
			{
				siblings: siblings("p"),
				metadata: metadataVersions(["a", "b", "c"]),
			},
		).toStrictEqual(
			{
				siblings: [
					{
						id: "a",
						name: "a",
						orderKey: "a0",
					},
					{
						id: "n",
						name: "new",
						orderKey: "a0V",
					},
					{
						id: "b",
						name: "b",
						orderKey: "a1",
					},
					{
						id: "c",
						name: "c",
						orderKey: "a2",
					},
				],
				metadata: [
					seeded("a", 0),
					seeded("b", 0, NOW),
					{
						...reversioned("b", 0),
						orderKey: "a1",
					},
					seeded("c", 2),
				],
			},
		);
	});

	it("creates a node right after afterId, which wins over index while it is a live sibling", () =>
	{
		const {writer, siblings} = setup();

		writer.createAt(
			{
				parentId: "p",
				afterId: "b",
				index: 0,
				id: "n",
				name: "new",
			},
		);

		expect(siblings("p")).toStrictEqual([
			{
				id: "a",
				name: "a",
				orderKey: "a0",
			},
			{
				id: "b",
				name: "b",
				orderKey: "a1",
			},
			{
				id: "n",
				name: "new",
				orderKey: "a1V",
			},
			{
				id: "c",
				name: "c",
				orderKey: "a2",
			},
		]);
	});

	it("creates a node at the bottom by default with a generated id, writing no sibling", () =>
	{
		const {writer, siblings, metadataVersions} = setup();

		const {id} = writer.createAt(
			{
				parentId: null,
				name: "new",
			},
		);

		expect(
			{
				id: UUID.test(id),
				siblings: siblings(null),
				metadata: metadataVersions(["p", "q"]),
			},
		).toStrictEqual(
			{
				id: true,
				siblings: [
					{
						id: "p",
						name: "p",
						orderKey: "a0",
					},
					{
						id: "q",
						name: "q",
						orderKey: "a1",
					},
					{
						id: id,
						name: "new",
						orderKey: "a2",
					},
				],
				metadata: [seeded("p", 0), seeded("q", 1)],
			},
		);
	});

	it("edits a node's name and note, closing the old content version and touching modifiedAt", () =>
	{
		const {writer, contentVersions, metadataVersions, outboxRows} = setup();

		writer.updateNode(
			"a",
			{
				name: "renamed",
				note: "noted",
			},
		);

		expect(
			{
				content: contentVersions(["a"]),
				metadata: metadataVersions(["a"]),
				outbox: outboxRows(),
			},
		).toStrictEqual(
			{
				content: [
					{
						id: "a",
						name: "a",
						note: null,
						parentId: "p",
						systemFrom: SEEDED_AT,
						systemTo: NOW,
					},
					{
						id: "a",
						name: "renamed",
						note: "noted",
						parentId: "p",
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				metadata: [
					seeded("a", 0, NOW),
					{
						...reversioned("a", 0),
						modifiedAt: NOW_DATE,
					},
				],
				outbox: [pending("a", "name"), pending("a", "note")],
			},
		);
	});

	it("coalesces two renames into the one pending name row the first opened, and writes no row for an unchanged name", () =>
	{
		const {writer, outboxRows} = setup();

		writer.updateNode(
			"a",
			{
				name: "first",
			},
		);
		vi.setSystemTime(new Date("2026-03-02T00:00:00.000Z"));
		writer.updateNode(
			"a",
			{
				name: "second",
			},
		);
		writer.updateNode(
			"b",
			{
				name: "b",
			},
		);

		expect(outboxRows()).toStrictEqual([pending("a", "name")]);
	});

	it("reads the pending aspects of the given nodes, including a deleted node's", () =>
	{
		const {database, writer} = setup();

		writer.updateNode(
			"a",
			{
				name: "renamed",
				note: "noted",
			},
		);
		writer.deleteNode("b");

		expect(pendingAspects(database, ["a", "b", "c"])).toStrictEqual(
			new Map([
				["a", new Set(["name", "note"])],
				["b", new Set(["delete"])],
			]),
		);
	});

	it("writes a mirror's edit and completion to its original", () =>
	{
		const {writer, contentVersions, metadataVersions} = setup();

		writer.updateNode(
			"m",
			{
				name: "via mirror",
			},
		);
		vi.setSystemTime(new Date("2026-03-01T00:00:01.000Z"));
		writer.completeNode("m");
		const deletedAt = new Date("2026-03-01T00:00:02.000Z");
		vi.setSystemTime(deletedAt);
		writer.deleteNode("m");

		const later = new Date("2026-03-01T00:00:01.000Z");
		expect(
			{
				content: contentVersions(["c1", "m"]),
				metadata: metadataVersions(["c1", "m"]),
			},
		).toStrictEqual(
			{
				content: [
					{
						id: "c1",
						name: "c1",
						note: null,
						parentId: "c",
						systemFrom: SEEDED_AT,
						systemTo: NOW,
					},
					{
						id: "c1",
						name: "via mirror",
						note: null,
						parentId: "c",
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
					{
						id: "m",
						name: null,
						note: null,
						parentId: "q",
						systemFrom: SEEDED_AT,
						systemTo: systemTimeAt("2026-03-01 00:00:02.000"),
					},
				],
				metadata: [
					seeded("c1", 0, NOW),
					{
						...reversioned("c1", 0),
						modifiedAt: NOW_DATE,
						systemTo: systemTimeAt("2026-03-01 00:00:01.000"),
					},
					{
						...seeded("c1", 0),
						modifiedAt: later,
						completedAt: later,
						systemFrom: systemTimeAt("2026-03-01 00:00:01.000"),
						systemTo: systemTimeAt("2026-03-01 00:00:02.000"),
					},
					// The drain drops m from c1's mirrorRootIds with an edit, which stamps c1 upstream.
					{
						...seeded("c1", 0),
						modifiedAt: deletedAt,
						completedAt: later,
						systemFrom: systemTimeAt("2026-03-01 00:00:02.000"),
					},
					seeded("m", 1, systemTimeAt("2026-03-01 00:00:02.000")),
				],
			},
		);
	});

	it("completes and uncompletes a node, keeping every version", () =>
	{
		const {writer, metadataVersions, outboxRows} = setup();

		writer.completeNode("a");
		const later = new Date("2026-03-02T00:00:00.000Z");
		vi.setSystemTime(later);
		writer.uncompleteNode("a");

		expect(
			{
				metadata: metadataVersions(["a"]),
				outbox: outboxRows(),
			},
		).toStrictEqual(
			{
				metadata: [
					seeded("a", 0, NOW),
					{
						...reversioned("a", 0),
						modifiedAt: NOW_DATE,
						completedAt: NOW_DATE,
						systemTo: systemTimeAt("2026-03-02 00:00:00.000"),
					},
					{
						...seeded("a", 0),
						modifiedAt: later,
						systemFrom: systemTimeAt("2026-03-02 00:00:00.000"),
					},
				],
				outbox: [pending("a", "completion")],
			},
		);
	});

	it("moves a node down within its parent, counting the slot before removal and touching the parent's modifiedAt", () =>
	{
		const {writer, siblings, metadataVersions, contentVersions} = setup();

		writer.moveTo(
			{
				ids: ["a"],
				parentId: "p",
				index: 3,
			},
		);

		expect(
			{
				siblings: siblings("p"),
				metadata: metadataVersions(["a", "b", "c", "p"]),
				content: contentVersions(["a"]),
			},
		).toStrictEqual(
			{
				siblings: [
					{
						id: "b",
						name: "b",
						orderKey: "a1",
					},
					{
						id: "c",
						name: "c",
						orderKey: "a2",
					},
					{
						id: "a",
						name: "a",
						orderKey: "a3",
					},
				],
				metadata: [
					seeded("a", 0, NOW),
					{
						...reversioned("a", 0),
						orderKey: "a3",
						modifiedAt: NOW_DATE,
					},
					seeded("b", 1),
					seeded("c", 2),
					seeded("p", 0, NOW),
					{
						...reversioned("p", 0),
						modifiedAt: NOW_DATE,
					},
				],
				content: [
					{
						id: "a",
						name: "a",
						note: null,
						parentId: "p",
						systemFrom: SEEDED_AT,
						systemTo: FAR_FUTURE_DATE,
					},
				],
			},
		);
	});

	it("moves a node across parents with a key before its new first sibling, touching only the new parent's modifiedAt", () =>
	{
		const {writer, siblings, metadataVersions, contentVersions, outboxRows} = setup();

		writer.moveTo(
			{
				ids: ["b"],
				parentId: "q",
				index: 0,
			},
		);

		expect(
			{
				p: siblings("p"),
				q: siblings("q"),
				metadata: metadataVersions(["b", "c", "x", "m", "p", "q"]),
				content: contentVersions(["b"]),
				outbox: outboxRows(),
			},
		).toStrictEqual(
			{
				p: [
					{
						id: "a",
						name: "a",
						orderKey: "a0",
					},
					{
						id: "c",
						name: "c",
						orderKey: "a2",
					},
				],
				q: [
					{
						id: "b",
						name: "b",
						orderKey: "Zz",
					},
					{
						id: "x",
						name: "x",
						orderKey: "a0",
					},
					{
						id: "m",
						name: null,
						orderKey: "a1",
					},
				],
				metadata: [
					seeded("b", 1, NOW),
					{
						...reversioned("b", 1),
						orderKey: "Zz",
						modifiedAt: NOW_DATE,
					},
					seeded("c", 2),
					seeded("m", 1),
					seeded("p", 0),
					seeded("q", 1, NOW),
					{
						...reversioned("q", 1),
						modifiedAt: NOW_DATE,
					},
					seeded("x", 0),
				],
				content: [
					{
						id: "b",
						name: "b",
						note: null,
						parentId: "p",
						systemFrom: SEEDED_AT,
						systemTo: NOW,
					},
					{
						id: "b",
						name: "b",
						note: null,
						parentId: "q",
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				outbox: [pending("b", "placement")],
			},
		);
	});

	it("moves several blocks in one unit of work, each planned against the outline the earlier ones leave", () =>
	{
		const {writer, siblings} = setup();

		writer.moveBlocks([
			{
				ids: ["a", "c"],
				parentId: "q",
			},
			{
				ids: ["x"],
				parentId: "q",
			},
		]);

		expect(
			{
				p: siblings("p"),
				q: siblings("q"),
			},
		).toStrictEqual(
			{
				p: [
					{
						id: "b",
						name: "b",
						orderKey: "a1",
					},
				],
				q: [
					{
						id: "m",
						name: null,
						orderKey: "a1",
					},
					{
						id: "a",
						name: "a",
						orderKey: "a2",
					},
					{
						id: "c",
						name: "c",
						orderKey: "a3",
					},
					{
						id: "x",
						name: "x",
						orderKey: "a4",
					},
				],
			},
		);
	});

	it("writes a rename and a move of one node in one unit as a single new version each, recording each aspect once", () =>
	{
		const {writer, contentVersions, metadataVersions, outboxRows} = setup();

		writer.inOneUnit(() =>
		{
			writer.updateNode(
				"a",
				{
					name: "typed",
				},
			);
			writer.moveTo(
				{
					ids: ["a"],
					parentId: "q",
				},
			);
		});

		expect(
			{
				content: contentVersions(["a"]),
				metadata: metadataVersions(["a"]),
				outbox: outboxRows(),
			},
		).toStrictEqual(
			{
				content: [
					{
						id: "a",
						name: "a",
						note: null,
						parentId: "p",
						systemFrom: SEEDED_AT,
						systemTo: NOW,
					},
					{
						id: "a",
						name: "typed",
						note: null,
						parentId: "q",
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				metadata: [
					seeded("a", 0, NOW),
					{
						...reversioned("a", 0),
						orderKey: "a2",
						modifiedAt: NOW_DATE,
					},
				],
				outbox: [pending("a", "name"), pending("a", "placement")],
			},
		);
	});

	it.each<[string, ((writer: LocalTreeWriter) => unknown)[]]>([
		[
			"edits, completes and numbers a row it created",
			[
				(writer) => writer.createAt(NEW_ROW),
				(writer) =>
					writer.updateNode(
						"n",
						{
							name: "typed",
						},
					),
				(writer) => writer.completeNode("n"),
				(writer) =>
					writer.updateNode(
						"n",
						{
							metadata: [
								{
									path: ["numbered_start"],
									value: 3,
								},
							],
						},
					),
				(writer) =>
					writer.updateNode(
						"n",
						{
							metadata: [
								{
									path: ["numbered_start"],
									value: 5,
								},
							],
						},
					),
			],
		],
		[
			"creates a row under a row it created, then moves both",
			[
				(writer) => writer.createAt(NEW_ROW),
				(writer) =>
					writer.createAt(
						{
							...NEW_ROW,
							id: "n1",
							parentId: "n",
						},
					),
				(writer) =>
				{
					writer.moveTo(
						{
							ids: ["n"],
							parentId: "q",
							index: 0,
						},
					);
				},
				(writer) =>
				{
					writer.moveTo(
						{
							ids: ["n1"],
							parentId: "q",
							index: 0,
						},
					);
				},
			],
		],
		[
			"completes several rows, one of them twice",
			[
				(writer) => writer.completeNode("a"),
				(writer) => writer.completeNode("b"),
				(writer) => writer.uncompleteNode("a"),
				(writer) => writer.completeNode("m"),
			],
		],
		[
			"adds and removes a link's backlink",
			[
				(writer) =>
					writer.updateNode(
						"a",
						{
							name: LINK_TO_NEW,
						},
					),
				(writer) =>
					writer.createAt(
						{
							...NEW_ROW,
							id: LINKED_ID,
						},
					),
				(writer) => writer.syncBacklinks(["a"]),
				(writer) =>
					writer.updateNode(
						"a",
						{
							name: "a",
						},
					),
				(writer) => writer.syncBacklinks(["a"]),
			],
		],
		[
			"deletes several rows, restores one and edits it",
			[
				(writer) =>
				{
					writer.deleteNode("a");
				},
				(writer) =>
				{
					writer.deleteNode("c");
				},
				(writer) =>
					writer.restoreNode(
						{
							id: "c",
							parentId: "p",
							index: 0,
						},
					),
				(writer) =>
					writer.updateNode(
						"c1",
						{
							name: "typed",
						},
					),
			],
		],
		[
			"keeps an original in its mirror's slot, then deletes it",
			[
				(writer) =>
				{
					writer.deleteNode(
						"c",
						{
							mirrorIds: [],
							promotions: [
								{
									originalId: "c1",
									mirrorId: "m",
								},
							],
							nodeId: "c",
						},
					);
				},
				(writer) =>
				{
					writer.deleteNode("c1");
				},
			],
		],
	])("leaves the outline as separate units would when one unit %s", (_name, writes) =>
	{
		const outcome = (run: (writer: LocalTreeWriter) => void) =>
		{
			vi.setSystemTime(NOW_DATE);
			const {database} = setup();
			let made = 0;
			run(
				new LocalTreeWriter(
					database,
					{
						outbox: new OutboxRecorder(),
						generateId: () => `made-${(made += 1)}`,
					},
				),
			);
			const live = [nodeContent, nodeMetadata, mirrors, nodeDisplayMetadata].map((table) =>
				database
					.select()
					.from(table)
					.where(eq(table.systemTo, FAR_FUTURE_DATE))
					.all()
					.map(({systemFrom: _systemFrom, ...row}) => JSON.stringify(row))
					.toSorted(),
			);
			const emptyVersions = [nodeContent, nodeMetadata, mirrors, nodeDisplayMetadata].flatMap((table) =>
				database.select().from(table).where(gte(table.systemFrom, table.systemTo)).all(),
			);
			const waiting = database
				.select(
					{
						nodeId: outbox.nodeId,
						aspect: outbox.aspect,
					},
				)
				.from(outbox)
				.where(eq(outbox.systemTo, FAR_FUTURE_DATE))
				.orderBy(asc(outbox.nodeId), asc(outbox.aspect))
				.all();
			return {
				live,
				emptyVersions,
				waiting,
			};
		};

		const together = outcome((writer) =>
		{
			writer.inOneUnit(() =>
			{
				for (const write of writes)
				{
					write(writer);
				}
			});
		});
		const apart = outcome((writer) =>
		{
			for (const write of writes)
			{
				write(writer);
				vi.advanceTimersByTime(1);
			}
		});

		expect(together.emptyVersions).toStrictEqual([]);
		expect(together).toStrictEqual(apart);
	});

	it("rolls back only the attempt that throws, keeping the unit's other writes", () =>
	{
		const {writer, siblings, outboxRows} = setup();

		writer.inOneUnit(() =>
		{
			writer.attempt(() =>
				writer.updateNode(
					"a",
					{
						name: "typed",
					},
				),
			);
			expect(() =>
				writer.attempt(() =>
				{
					writer.updateNode(
						"b",
						{
							name: "lost",
						},
					);
					throw new Error("refused");
				}),
			).toThrow("refused");
			writer.attempt(() =>
				writer.updateNode(
					"b",
					{
						note: "kept",
					},
				),
			);
		});

		expect(
			{
				names: siblings("p").map(({name}) => name),
				outbox: outboxRows(),
			},
		).toStrictEqual(
			{
				names: ["typed", "b", "c"],
				outbox: [pending("a", "name"), pending("b", "note")],
			},
		);
	});

	it("still refuses a second unit that overwrites a version from the same microsecond", () =>
	{
		const {writer} = setup();
		writer.updateNode(
			"a",
			{
				name: "typed",
			},
		);

		expect(() =>
		{
			writer.moveTo(
				{
					ids: ["a"],
					parentId: "q",
				},
			);
		}).toThrow(SameMicrosecondOverwriteError);
	});

	it("refuses to move a node under itself", () =>
	{
		const {writer} = setup();

		expect(() =>
		{
			writer.moveTo(
				{
					ids: ["p"],
					parentId: "c1",
				},
			);
		}).toThrow("Cannot move p under its own subtree");
	});

	it("deletes a subtree, closing its rows and mirror rows, and leaves the remaining siblings' keys alone", () =>
	{
		const {writer, siblings, metadataVersions, contentVersions, mirrorVersions, outboxRows} = setup();

		writer.deleteNode("b");
		vi.setSystemTime(new Date("2026-03-02T00:00:00.000Z"));
		writer.deleteNode("c");

		expect(
			{
				siblings: siblings("p"),
				metadata: metadataVersions(["b", "c", "c1"]),
				content: contentVersions(["c1"]),
				mirrors: mirrorVersions(),
				outbox: outboxRows(),
			},
		).toStrictEqual(
			{
				siblings: [
					{
						id: "a",
						name: "a",
						orderKey: "a0",
					},
				],
				metadata: [
					seeded("b", 1, NOW),
					seeded("c", 2, systemTimeAt("2026-03-02 00:00:00.000")),
					seeded("c1", 0, systemTimeAt("2026-03-02 00:00:00.000")),
				],
				content: [
					{
						id: "c1",
						name: "c1",
						note: null,
						parentId: "c",
						systemFrom: SEEDED_AT,
						systemTo: systemTimeAt("2026-03-02 00:00:00.000"),
					},
				],
				mirrors: [
					{
						mirrorId: "m",
						originalId: "c1",
						systemFrom: SEEDED_AT,
						systemTo: systemTimeAt("2026-03-02 00:00:00.000"),
					},
				],
				outbox: [
					pending("b", "delete"),
					pending("c", "delete", systemTimeAt("2026-03-02 00:00:00.000")),
					pending("c1", "delete", systemTimeAt("2026-03-02 00:00:00.000")),
				],
			},
		);
	});

	it("creates a forest of trees at one slot with notes, completion, metadata, children and child mirrors", () =>
	{
		const {writer, siblings, metadataVersions, contentVersions, mirrorVersions, displayVersions, outboxRows} =
			setup();

		const result = writer.createTreesAt(
			{
				parentId: "p",
				afterId: "a",
				index: 0,
				trees: [
					{
						id: "t1",
						name: "t1",
						note: "a note",
						completed: true,
						metadata:
						{
							layoutMode: "board",
							numbered_start: 3,
						},
						children: [
							{
								id: "t2",
								name: "t2",
							},
							{
								id: "t3",
								name: "",
								metadata:
								{
									mirror:
									{
										originalId: "x",
										isMirrorRoot: true,
									},
								},
							},
						],
					},
					{
						name: "t4",
					},
				],
			},
		);
		const [, t4 = ""] = result.ids;
		const created = (nodeId: string, orderKey: string, extra: object = {}) => (
		{
			nodeId,
			orderKey,
			createdAt: NOW_DATE,
			modifiedAt: NOW_DATE,
			completedAt: null,
			layoutMode: null,
			systemFrom: NOW,
			systemTo: FAR_FUTURE_DATE,
			...extra,
		});

		expect(
			{
				result,
				t4: UUID.test(t4),
				siblings: siblings("p"),
				children: siblings("t1"),
				metadata: metadataVersions(["t1", "t2", "t3", t4, "x"]),
				content: contentVersions(["t1", "t3"]),
				mirrors: mirrorVersions(),
				display: displayVersions(),
				outbox: outboxRows(),
			},
		).toStrictEqual(
			{
				result:
				{
					ids: ["t1", t4],
				},
				t4: true,
				siblings: [
					{
						id: "a",
						name: "a",
						orderKey: "a0",
					},
					{
						id: "t1",
						name: "t1",
						orderKey: "a0G",
					},
					{
						id: t4,
						name: "t4",
						orderKey: "a0V",
					},
					{
						id: "b",
						name: "b",
						orderKey: "a1",
					},
					{
						id: "c",
						name: "c",
						orderKey: "a2",
					},
				],
				children: [
					{
						id: "t2",
						name: "t2",
						orderKey: "a0",
					},
					{
						id: "t3",
						name: "",
						orderKey: "a1",
					},
				],
				metadata: [
					...[
						created(
							"t1",
							"a0G",
							{
								completedAt: NOW_DATE,
								layoutMode: "board",
							},
						),
						created("t2", "a0"),
						created("t3", "a1"),
						created(t4, "a0V"),
					].toSorted((left, right) => left.nodeId.localeCompare(right.nodeId)),
					// The drain lists t3 in x's mirrorRootIds with an edit, which stamps x upstream.
					seeded("x", 0, NOW),
					{
						...reversioned("x", 0),
						modifiedAt: NOW_DATE,
					},
				],
				content: [
					{
						id: "t1",
						name: "t1",
						note: "a note",
						parentId: "p",
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
					{
						id: "t3",
						name: "",
						note: null,
						parentId: "t1",
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				mirrors: [
					{
						mirrorId: "m",
						originalId: "c1",
						systemFrom: SEEDED_AT,
						systemTo: FAR_FUTURE_DATE,
					},
					{
						mirrorId: "t3",
						originalId: "x",
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				display: [
					{
						nodeId: "t1",
						numberedStart: 3,
						restorableUniqueNode: null,
						tableHeaders: null,
						tableSkipHeaders: null,
						tableBg: null,
						priorityDefaultToBottom: null,
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				// t4 is a generated UUID, which sorts before "t1".
				outbox: [
					pending(t4, "create"),
					pending(t4, "placement"),
					pending("t1", "create"),
					pending("t1", "placement"),
					pending("t2", "create"),
					pending("t3", "create"),
					pending("t3", "mirror"),
				],
			},
		);
	});

	it("sets a node's metadata values in the typed tables and removes a key for an undefined value", () =>
	{
		const {writer, metadataVersions, displayVersions, cellSizeVersions, outboxRows} = setup();
		const LATER = systemTimeAt("2026-03-02 00:00:00.000");
		const LATER_DATE = new Date("2026-03-02T00:00:00.000Z");

		writer.setNodeMetaValues("a", [
			{
				path: ["layoutMode"],
				value: "numbered",
			},
			{
				path: ["numbered_start"],
				value: 5,
			},
			{
				path: ["priority", "defaultToBottom"],
				value: true,
			},
			{
				path: ["table", "sizes", "c1"],
				value: 200,
			},
		]);
		vi.setSystemTime(LATER_DATE);
		writer.setNodeMetaValues("a", [
			{
				path: ["numbered_start"],
				value: undefined,
			},
		]);

		const display =
		{
			nodeId: "a",
			numberedStart: 5,
			restorableUniqueNode: null,
			tableHeaders: null,
			tableSkipHeaders: null,
			tableBg: null,
			priorityDefaultToBottom: 1,
		};
		expect(
			{
				metadata: metadataVersions(["a"]),
				display: displayVersions(),
				sizes: cellSizeVersions(),
				outbox: outboxRows(),
			},
		).toStrictEqual(
			{
				metadata: [
					seeded("a", 0, NOW),
					{
						...reversioned("a", 0),
						modifiedAt: NOW_DATE,
						layoutMode: "numbered",
						systemTo: LATER,
					},
					{
						...reversioned("a", 0),
						modifiedAt: LATER_DATE,
						layoutMode: "numbered",
						systemFrom: LATER,
					},
				],
				display: [
					{
						...display,
						systemFrom: NOW,
						systemTo: LATER,
					},
					{
						...display,
						numberedStart: null,
						systemFrom: LATER,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				sizes: [
					{
						nodeId: "a",
						cellId: "c1",
						size: 200,
						systemFrom: NOW,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				outbox: [pending("a", "metadata")],
			},
		);
	});

	it("sets Home's layout in the root preferences", () =>
	{
		const {database, writer, homeLayoutVersions} = setup();
		const LATER = systemTimeAt("2026-03-02 00:00:00.000");
		provisionLocalAccount(
			database,
			{
				userId: "user-a",
				email: "a@example.com",
				joinedAt: new Date(0),
			},
		);

		writer.setNodeMetaValues("home", [
			{
				path: ["layoutMode"],
				value: "board",
			},
		]);
		vi.setSystemTime(new Date("2026-03-02T00:00:00.000Z"));
		writer.setNodeMetaValues("home", [
			{
				path: ["layoutMode"],
				value: undefined,
			},
		]);

		expect(homeLayoutVersions()).toStrictEqual([
			{
				userId: "user-a",
				homeLayoutMode: "board",
				systemFrom: NOW,
				systemTo: LATER,
			},
			{
				userId: "user-a",
				homeLayoutMode: null,
				systemFrom: LATER,
				systemTo: FAR_FUTURE_DATE,
			},
		]);
	});

	it("refuses Home's layout when no account row exists, rather than inventing a user id", () =>
	{
		const {writer} = setup();

		expect(() =>
		{
			writer.setNodeMetaValues("home", [
				{
					path: ["layoutMode"],
					value: "board",
				},
			]);
		}).toThrow(new AccountNotProvisionedError());
	});

	it("restores a deleted subtree where it was, from its last closed versions under the original ids", () =>
	{
		const {writer, siblings, metadataVersions, contentVersions, mirrorVersions} = setup();
		const LATER = systemTimeAt("2026-03-02 00:00:00.000");
		const LATER_DATE = new Date("2026-03-02T00:00:00.000Z");

		writer.deleteNode("c");
		vi.setSystemTime(LATER_DATE);
		const restored = writer.restoreNode(
			{
				id: "c",
			},
		);

		expect(
			{
				restored,
				siblings: siblings("p"),
				metadata: metadataVersions(["c", "c1"]),
				content: contentVersions(["c1"]),
				mirrors: mirrorVersions(),
			},
		).toStrictEqual(
			{
				restored: true,
				siblings: [
					{
						id: "a",
						name: "a",
						orderKey: "a0",
					},
					{
						id: "b",
						name: "b",
						orderKey: "a1",
					},
					{
						id: "c",
						name: "c",
						orderKey: "a2",
					},
				],
				// workflowy.com's undelete stamps every restored node's modifiedAt and keeps its createdAt.
				metadata: [
					seeded("c", 2, NOW),
					{
						...seeded("c", 2),
						modifiedAt: LATER_DATE,
						systemFrom: LATER,
					},
					seeded("c1", 0, NOW),
					{
						...seeded("c1", 0),
						modifiedAt: LATER_DATE,
						systemFrom: LATER,
					},
				],
				content: [
					{
						id: "c1",
						name: "c1",
						note: null,
						parentId: "c",
						systemFrom: SEEDED_AT,
						systemTo: NOW,
					},
					{
						id: "c1",
						name: "c1",
						note: null,
						parentId: "c",
						systemFrom: LATER,
						systemTo: FAR_FUTURE_DATE,
					},
				],
				mirrors: [
					{
						mirrorId: "m",
						originalId: "c1",
						systemFrom: SEEDED_AT,
						systemTo: NOW,
					},
					{
						mirrorId: "m",
						originalId: "c1",
						systemFrom: LATER,
						systemTo: FAR_FUTURE_DATE,
					},
				],
			},
		);
	});

	it("restores a deleted node at a requested parent and slot, and refuses a live or unknown node", () =>
	{
		const {writer, siblings} = setup();

		writer.deleteNode("b");
		vi.setSystemTime(new Date("2026-03-02T00:00:00.000Z"));
		const restored = writer.restoreNode(
			{
				id: "b",
				parentId: "q",
				index: 0,
			},
		);

		expect(
			{
				restored,
				unknown: writer.restoreNode(
					{
						id: "nope",
					},
				),
				p: siblings("p"),
				q: siblings("q"),
			},
		).toStrictEqual(
			{
				restored: true,
				unknown: false,
				p: [
					{
						id: "a",
						name: "a",
						orderKey: "a0",
					},
					{
						id: "c",
						name: "c",
						orderKey: "a2",
					},
				],
				q: [
					{
						id: "b",
						name: "b",
						orderKey: "Zz",
					},
					{
						id: "x",
						name: "x",
						orderKey: "a0",
					},
					{
						id: "m",
						name: null,
						orderKey: "a1",
					},
				],
			},
		);
		expect(() =>
			writer.restoreNode(
				{
					id: "a",
				},
			),
		).toThrow("Node a is not deleted");
	});

	it("puts each new backlink first in the target's references root", () =>
	{
		const {database, writer, siblings} = setup();
		database
			.update(nodeContent)
			.set(
				{
					name: '<a href="https://workflowy.com/#/00000000000f">t</a>',
				},
			)
			.where(inArray(nodeContent.id, ["a", "b", "c1"]))
			.run();
		const target = "00000000-0000-4000-8000-00000000000f";
		writer.createAt(
			{
				id: target,
				name: "t",
				parentId: "q",
				index: 0,
			},
		);

		const created = ["a", "b", "c1"].flatMap((source) => writer.syncBacklinks([source]).created);

		const sourceOf = new Map(created.map(({id, sourceId}) => [id, sourceId]));
		const [root] = siblings(target);
		expect(siblings(root?.id ?? "").map(({id}) => sourceOf.get(id))).toStrictEqual(["c1", "b", "a"]);
	});
});
