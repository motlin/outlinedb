import type DatabaseConstructor from "better-sqlite3";
import {sql} from "drizzle-orm";
import {drizzle} from "drizzle-orm/better-sqlite3";
import {afterEach, assert, describe, expect, it, vi} from "vite-plus/test";
import {applyApiBatch, beginApiImport, finishApiImport, importFromApi} from "../src/cache/api-import.js";
import {BULK_IMPORT_LEASE_NAME} from "../src/cache/bulk-import.js";
import {CacheService} from "../src/cache/cache-service.js";
import {importInternalMetadata} from "../src/cache/internal-metadata.js";
import {LocalTreeWriter} from "../src/cache/local-tree-writer.js";
import {OutboxRecorder, pendingAspects} from "../src/cache/outbox.js";
import {BULK_IMPORT_TIMEOUT_MS, TRANSACTION_TIMEOUT_MS, TransactionTimeoutError} from "../src/cache/system-time.js";
import * as schema from "../src/db/schema.js";
import {FAR_FUTURE_DATE, systemTimeAt} from "../src/temporal/index.js";
import type {WorkflowyNode} from "../src/types/index.js";
import {migratedMemoryDatabase} from "./helpers/migrated-memory-database.js";

const T0 = new Date("2026-03-01T00:00:00.000Z");
const T1 = new Date("2026-03-02T00:00:00.000Z");

function apiNode(id: string, overrides: Partial<WorkflowyNode> = {}): WorkflowyNode
{
	return {
		id,
		name: `Name ${id}`,
		note: null,
		parent_id: null,
		priority: 0,
		completed: false,
		createdAt: 1_700_000_000,
		modifiedAt: 1_700_000_100,
		completedAt: null,
		data:
		{
			layoutMode: "bullets",
		},
		...overrides,
	};
}

const FIXTURE: WorkflowyNode[] = [
	apiNode(
		"a",
		{
			priority: 0,
		},
	),
	apiNode(
		"b",
		{
			parent_id: "a",
			priority: 1,
			note: "a note",
		},
	),
	apiNode(
		"c",
		{
			parent_id: "a",
			priority: 2,
		},
	),
	apiNode(
		"d",
		{
			parent_id: "b",
			priority: 3,
		},
	),
	apiNode(
		"e",
		{
			priority: 4,
			completedAt: 1_700_000_200,
		},
	),
	apiNode(
		"f",
		{
			parent_id: "e",
			priority: 5,
		},
	),
	apiNode(
		"g",
		{
			priority: 6,
		},
	),
];

describe("shared API import", () =>
{
	const open: DatabaseConstructor.Database[] = [];

	function createDb()
	{
		const sqlite = migratedMemoryDatabase();
		open.push(sqlite);
		const db = drizzle(
			sqlite,
			{
				schema,
			},
		);
		return db;
	}

	function snapshot(db: ReturnType<typeof createDb>)
	{
		return {
			content: db
				.select()
				.from(schema.nodeContent)
				.all()
				.toSorted((x, y) => x.id.localeCompare(y.id)),
			metadata: db
				.select()
				.from(schema.nodeMetadata)
				.all()
				.toSorted((x, y) => x.nodeId.localeCompare(y.nodeId)),
		};
	}

	afterEach(() =>
	{
		vi.useRealTimers();
		for (const sqlite of open.splice(0))
		{
			sqlite.close();
		}
	});

	describe("one-shot import as a bulk unit of work", () =>
	{
		/** A database whose clock moves `tick` ms on every node_content insert, so a merge's length grows with its size. */
		function slowDb(tick: number)
		{
			const db = createDb();
			const sqlite = open.at(-1);
			assert(sqlite !== undefined);
			sqlite.function("advance_clock", () =>
			{
				vi.setSystemTime(Date.now() + tick);
				return 0;
			});
			sqlite.exec(
				"CREATE TEMP TRIGGER advance_clock_on_insert AFTER INSERT ON node_content BEGIN SELECT advance_clock(); END",
			);
			return {
				db,
				stampsAndLeases: () => (
				{
					stamps: sqlite
						.prepare(
							"SELECT system_from AS systemFrom, count(*) AS rows FROM node_content WHERE system_to = ? GROUP BY system_from",
						)
						.all(FAR_FUTURE_DATE),
					openLeases: sqlite
						.prepare("SELECT count(*) AS open FROM api_import_timestamp WHERE name = ? AND system_to = ?")
						.get(BULK_IMPORT_LEASE_NAME, FAR_FUTURE_DATE),
				}),
			};
		}

		it("commits an import that outlasts the transaction timeout under one system time", () =>
		{
			vi.useFakeTimers(
				{
					toFake: ["Date"],
					now: T0,
				},
			);
			const {db, stampsAndLeases} = slowDb(Math.ceil((2 * TRANSACTION_TIMEOUT_MS) / FIXTURE.length));

			const result = importFromApi(db, FIXTURE);

			expect(
				{
					importTimestamp: result.importTimestamp,
					...stampsAndLeases(),
				},
			).toStrictEqual(
				{
					importTimestamp: T0,
					stamps: [
						{
							systemFrom: systemTimeAt("2026-03-01 00:00:00.000"),
							rows: FIXTURE.length,
						},
					],
					openLeases:
					{
						open: 0,
					},
				},
			);
		});

		it("commits nothing when the import outlasts the bulk import timeout", () =>
		{
			vi.useFakeTimers(
				{
					toFake: ["Date"],
					now: T0,
				},
			);
			const {db, stampsAndLeases} = slowDb(BULK_IMPORT_TIMEOUT_MS / 2);

			expect(() => importFromApi(db, FIXTURE)).toThrow(
				new TransactionTimeoutError(
					systemTimeAt("2026-03-01 00:00:00.000"),
					FIXTURE.length * (BULK_IMPORT_TIMEOUT_MS / 2),
					BULK_IMPORT_TIMEOUT_MS,
				),
			);

			expect(stampsAndLeases()).toStrictEqual(
				{
					stamps: [],
					openLeases:
					{
						open: 0,
					},
				},
			);
		});
	});

	it("importing a 3-batch split gives the same rows as the one-shot import, each batch writing only its own nodes' rows", () =>
	{
		const tagged = FIXTURE.map((node) => (
		{
			...node,
			name: `${node.name} #tag`,
		}));
		const oneShot = createDb();
		importFromApi(
			oneShot,
			tagged,
			{
				timestamp: T0,
			},
		);

		const batched = createDb();
		const changes = (): number =>
			batched.get<
			{
				n: number;
			}>(sql`SELECT total_changes() AS n`).n;
		const state = beginApiImport(
			batched,
			{
				timestamp: T0,
			},
		);
		const written: number[] = [];
		for (const batch of [tagged.slice(0, 3), tagged.slice(3, 5), tagged.slice(5)])
		{
			const before = changes();
			applyApiBatch(state, batch);
			written.push(changes() - before);
		}
		const beforeFinish = changes();
		const result = finishApiImport(state);
		written.push(changes() - beforeFinish);

		expect(
			{
				...snapshot(batched),
				tags: batched.select().from(schema.nodeTags).orderBy(schema.nodeTags.nodeId).all(),
			},
		).toStrictEqual(
			{
				...snapshot(oneShot),
				tags: oneShot.select().from(schema.nodeTags).orderBy(schema.nodeTags.nodeId).all(),
			},
		);
		// A content row, a metadata row and a tag row per node of the batch, none for an earlier batch's nodes, and none at
		// the finish, whose rescan finds every tag already current.
		expect(written).toStrictEqual([9, 6, 6, 0]);
		expect(
			{
				totalNodes: result.totalNodes,
				nodesAdded: result.nodesAdded,
				nodesUpdated: result.nodesUpdated,
				nodesUnchanged: result.nodesUnchanged,
				nodesDeleted: result.nodesDeleted,
			},
		).toStrictEqual(
			{
				totalNodes: 7,
				nodesAdded: 7,
				nodesUpdated: 0,
				nodesUnchanged: 0,
				nodesDeleted: 0,
			},
		);
	});

	it("phases out nodes absent from every batch", () =>
	{
		const db = createDb();
		importFromApi(
			db,
			FIXTURE,
			{
				timestamp: T0,
			},
		);

		const state = beginApiImport(
			db,
			{
				timestamp: T1,
			},
		);
		applyApiBatch(state, FIXTURE.slice(0, 4));
		applyApiBatch(state, FIXTURE.slice(4, 6));
		const result = finishApiImport(state);

		const current = db
			.select()
			.from(schema.nodeContent)
			.all()
			.filter((row) => row.systemTo === FAR_FUTURE_DATE)
			.map((row) => row.id)
			.toSorted();
		expect(
			{
				current,
				nodesDeleted: result.nodesDeleted,
				nodesPhasedOut: result.nodesPhasedOut,
			},
		).toStrictEqual(
			{
				current: ["a", "b", "c", "d", "e", "f"],
				nodesDeleted: 1,
				nodesPhasedOut: 1,
			},
		);
	});

	it("keeps a node that fails schema validation live instead of treating it as deleted", () =>
	{
		const db = createDb();
		importFromApi(
			db,
			FIXTURE,
			{
				timestamp: T0,
			},
		);

		const withUnknownField =
		{
			...apiNode(
				"g",
				{
					priority: 6,
				},
			),
			color: "red",
		} as WorkflowyNode;
		const result = importFromApi(
			db,
			[...FIXTURE.slice(0, 6), withUnknownField],
			{
				timestamp: T1,
			},
		);

		const current = db
			.select()
			.from(schema.nodeContent)
			.all()
			.filter((row) => row.systemTo === FAR_FUTURE_DATE)
			.map((row) => row.id)
			.toSorted();
		expect(
			{
				current,
				nodesDeleted: result.nodesDeleted,
				nodesPhasedOut: result.nodesPhasedOut,
			},
		).toStrictEqual(
			{
				current: ["a", "b", "c", "d", "e", "f", "g"],
				nodesDeleted: 0,
				nodesPhasedOut: 0,
			},
		);
	});

	describe("rows written after the snapshot was taken", () =>
	{
		const SNAPSHOT_TAKEN = new Date("2026-03-01T12:00:00.000Z");
		const WRITTEN_AFTER = new Date("2026-03-01T13:00:00.000Z");

		function liveContent(db: ReturnType<typeof createDb>)
		{
			return db
				.select()
				.from(schema.nodeContent)
				.all()
				.filter((row) => row.systemTo === FAR_FUTURE_DATE)
				.map((row) => (
				{
					id: row.id,
					name: row.name,
				}))
				.toSorted((x, y) => x.id.localeCompare(y.id));
		}

		function invertedIntervals(db: ReturnType<typeof createDb>)
		{
			return [
				...db.select().from(schema.nodeContent).all(),
				...db.select().from(schema.nodeMetadata).all(),
			].filter((row) => row.systemTo < row.systemFrom);
		}

		function writeAfterSnapshot(db: ReturnType<typeof createDb>)
		{
			vi.useFakeTimers(
				{
					toFake: ["Date"],
					now: T0,
				},
			);
			importFromApi(
				db,
				FIXTURE,
				{
					timestamp: T0,
				},
			);
			vi.setSystemTime(WRITTEN_AFTER);
			const cache = new CacheService(db);
			cache.insertNode(
				apiNode(
					"h",
					{
						parent_id: "a",
						priority: 7,
					},
				),
				"a",
			);
			cache.insertNode(
				apiNode(
					"b",
					{
						parent_id: "a",
						priority: 1,
						note: "a note",
						name: "Edited",
					},
				),
				"a",
			);
			cache.deleteNode("g");
			vi.setSystemTime(T1);
		}

		it("keeps nodes created, edited or deleted after the snapshot as the later write left them", () =>
		{
			const db = createDb();
			writeAfterSnapshot(db);

			const state = beginApiImport(
				db,
				{
					timestamp: T1,
					snapshotTakenAt: SNAPSHOT_TAKEN,
				},
			);
			applyApiBatch(state, FIXTURE.slice(0, 4));
			applyApiBatch(state, FIXTURE.slice(4));
			const result = finishApiImport(state);

			expect(
				{
					live: liveContent(db),
					inverted: invertedIntervals(db),
					nodesDeleted: result.nodesDeleted,
					nodesAdded: result.nodesAdded,
					nodesUpdated: result.nodesUpdated,
				},
			).toStrictEqual(
				{
					live: [
						{
							id: "a",
							name: "Name a",
						},
						{
							id: "b",
							name: "Edited",
						},
						{
							id: "c",
							name: "Name c",
						},
						{
							id: "d",
							name: "Name d",
						},
						{
							id: "e",
							name: "Name e",
						},
						{
							id: "f",
							name: "Name f",
						},
						{
							id: "h",
							name: "Name h",
						},
					],
					inverted: [],
					nodesDeleted: 0,
					nodesAdded: 0,
					nodesUpdated: 0,
				},
			);
		});

		it("guards the one-shot import too", () =>
		{
			const db = createDb();
			writeAfterSnapshot(db);

			importFromApi(
				db,
				FIXTURE,
				{
					timestamp: T1,
					snapshotTakenAt: SNAPSHOT_TAKEN,
				},
			);

			expect(liveContent(db).map((row) => row.id)).toStrictEqual(["a", "b", "c", "d", "e", "f", "h"]);
		});

		it("still applies the snapshot over rows written before it was taken", () =>
		{
			const db = createDb();
			writeAfterSnapshot(db);

			importFromApi(
				db,
				FIXTURE,
				{
					timestamp: T1,
					snapshotTakenAt: T1,
				},
			);

			expect(liveContent(db).map((row) => `${row.id}:${row.name}`)).toStrictEqual([
				"a:Name a",
				"b:Name b",
				"c:Name c",
				"d:Name d",
				"e:Name e",
				"f:Name f",
				"g:Name g",
			]);
		});
	});

	describe("pending outbox rows", () =>
	{
		const LOCAL_WRITE = new Date("2026-03-01T13:00:00.000Z");

		/**
		 * After the FIXTURE import, a mirror-mode write creates n under a, renames c and moves d under e, leaving
		 * pending create, name and placement rows; upstream meanwhile moved d under g.
		 */
		function writePending(db: ReturnType<typeof createDb>)
		{
			vi.useFakeTimers(
				{
					toFake: ["Date"],
					now: T0,
				},
			);
			importFromApi(
				db,
				FIXTURE,
				{
					timestamp: T0,
				},
			);
			vi.setSystemTime(LOCAL_WRITE);
			const writer = new LocalTreeWriter(
				db,
				{
					outbox: new OutboxRecorder(),
				},
			);
			writer.createAt(
				{
					parentId: "a",
					id: "n",
					name: "New",
				},
			);
			writer.updateNode(
				"c",
				{
					name: "Renamed",
				},
			);
			writer.moveTo(
				{
					ids: ["d"],
					parentId: "e",
				},
			);
			vi.setSystemTime(T1);
			return FIXTURE.map((node) =>
				node.id === "d"
					?
						{
							...node,
							parent_id: "g",
						}
					: node,
			);
		}

		function merged(db: ReturnType<typeof createDb>)
		{
			const metadata = new Map(
				db
					.select()
					.from(schema.nodeMetadata)
					.all()
					.filter((row) => row.systemTo === FAR_FUTURE_DATE)
					.map((row) => [row.nodeId, row.orderKey]),
			);
			return {
				live: db
					.select()
					.from(schema.nodeContent)
					.all()
					.filter((row) => row.systemTo === FAR_FUTURE_DATE)
					.map((row) => `${row.id}:${row.name}:${row.parentId}`)
					.toSorted(),
				dOrderKey: metadata.get("d"),
				pending: pendingAspects(db, ["n", "c", "d"]),
			};
		}

		const EXPECTED_LIVE = [
			"a:Name a:null",
			"b:Name b:a",
			"c:Renamed:a",
			"d:Name d:e",
			"e:Name e:null",
			"f:Name f:e",
			"g:Name g:null",
			"n:New:a",
		];

		const EXPECTED_PENDING = new Map([
			["c", new Set(["name"])],
			["d", new Set(["placement"])],
			["n", new Set(["create", "placement"])],
		]);

		it("keeps a pending create absent from the export, a pending rename over the old name and a pending placement over a remote move", () =>
		{
			const db = createDb();
			const upstream = writePending(db);
			const before = merged(db);

			const state = beginApiImport(
				db,
				{
					timestamp: T1,
				},
			);
			applyApiBatch(state, upstream.slice(0, 4));
			applyApiBatch(state, upstream.slice(4));
			const result = finishApiImport(state);

			expect(
				{
					...merged(db),
					nodesDeleted: result.nodesDeleted,
				},
			).toStrictEqual(
				{
					live: EXPECTED_LIVE,
					dOrderKey: before.dOrderKey,
					pending: EXPECTED_PENDING,
					nodesDeleted: 0,
				},
			);
		});

		it("merges the one-shot import the same way", () =>
		{
			const db = createDb();
			const upstream = writePending(db);
			const before = merged(db);

			importFromApi(
				db,
				upstream,
				{
					timestamp: T1,
				},
			);

			expect(merged(db)).toStrictEqual(
				{
					live: EXPECTED_LIVE,
					dOrderKey: before.dOrderKey,
					pending: EXPECTED_PENDING,
				},
			);
		});

		it("keeps the mirrors row of a pending mirror that the tree data lacks", () =>
		{
			const db = createDb();
			const upstream = writePending(db);
			vi.setSystemTime(LOCAL_WRITE);
			const
			{
				ids: [mirrorId],
			} = new LocalTreeWriter(
				db,
				{
					outbox: new OutboxRecorder(),
				},
			).createMirrorsAt(
				{
					originalIds: ["c"],
					parentId: "e",
				},
			);
			vi.setSystemTime(T1);

			const state = beginApiImport(
				db,
				{
					timestamp: T1,
				},
			);
			applyApiBatch(state, upstream);
			finishApiImport(
				state,
				upstream.map((node) => (
				{
					id: node.id,
				})),
			);

			expect(
				db
					.select(
						{
							mirrorId: schema.mirrors.mirrorId,
							originalId: schema.mirrors.originalId,
							systemTo: schema.mirrors.systemTo,
						},
					)
					.from(schema.mirrors)
					.all(),
			).toStrictEqual([
				{
					mirrorId,
					originalId: "c",
					systemTo: FAR_FUTURE_DATE,
				},
			]);
		});
	});

	it("does not phase out a node in an earlier batch when a later batch is applied", () =>
	{
		const db = createDb();
		const state = beginApiImport(
			db,
			{
				timestamp: T0,
			},
		);
		applyApiBatch(state, FIXTURE.slice(0, 2));
		applyApiBatch(state, FIXTURE.slice(2, 4));
		const ids = db
			.select()
			.from(schema.nodeContent)
			.all()
			.map((row) => row.id)
			.toSorted();
		expect(ids).toStrictEqual(["a", "b", "c", "d"]);
	});

	it("reports no changes when re-run with no changes, even for a mirror the export gives its original's layoutMode", () =>
	{
		const db = createDb();
		// The export gives a mirror its original's layoutMode; the mirror's own item metadata carries none.
		const nodes = [
			...FIXTURE.map((node) =>
				node.id === "b"
					?
						{
							...node,
							data:
							{
								layoutMode: "bullet",
							},
						}
					: node,
			),
			apiNode(
				"m",
				{
					parent_id: "g",
					priority: 7,
					data:
					{
						layoutMode: "bullet",
					},
				},
			),
		];
		const treeItems = [
			{
				id: "m",
				metadata:
				{
					mirror:
					{
						originalId: "b",
						isMirrorRoot: true,
					},
				},
			},
		];
		importFromApi(
			db,
			nodes,
			{
				timestamp: T0,
				treeItems,
			},
		);
		importInternalMetadata(
			db,
			{
				items: treeItems,
				txId: "tx",
				expandedKeys: [],
			},
			T0.getTime(),
		);
		const before = snapshot(db);

		const state = beginApiImport(
			db,
			{
				timestamp: T1,
			},
		);
		applyApiBatch(state, nodes.slice(0, 3));
		applyApiBatch(state, nodes.slice(3));
		const result = finishApiImport(state, treeItems);
		importInternalMetadata(
			db,
			{
				items: treeItems,
				txId: "tx",
				expandedKeys: [],
			},
			T1.getTime(),
		);

		expect(
			{
				nodesAdded: result.nodesAdded,
				nodesUpdated: result.nodesUpdated,
				nodesDeleted: result.nodesDeleted,
				nodesUnchanged: result.nodesUnchanged,
				rows: snapshot(db),
			},
		).toStrictEqual(
			{
				nodesAdded: 0,
				nodesUpdated: 0,
				nodesDeleted: 0,
				nodesUnchanged: 8,
				rows: before,
			},
		);
	});

	it("counts a stranded backlink item the export keeps as deleted once and unchanged after, never as added", () =>
	{
		const db = createDb();
		const nodes = [
			...FIXTURE,
			apiNode(
				"r",
				{
					parent_id: "g",
					priority: 7,
				},
			),
			apiNode(
				"s",
				{
					parent_id: "r",
					priority: 8,
					name: "",
				},
			),
		];
		const treeItems = [
			{
				id: "r",
				metadata:
				{
					isReferencesRoot: true,
				},
			},
			{
				id: "s",
				metadata:
				{
					backlink:
					{
						sourceID: "deleted-source",
					},
				},
			},
		];
		const counts = (result: ReturnType<typeof importFromApi>) => (
		{
			totalNodes: result.totalNodes,
			nodesAdded: result.nodesAdded,
			nodesUpdated: result.nodesUpdated,
			nodesUnchanged: result.nodesUnchanged,
			nodesDeleted: result.nodesDeleted,
		});
		importFromApi(
			db,
			nodes,
			{
				timestamp: T0,
			},
		);

		const state = beginApiImport(
			db,
			{
				timestamp: T1,
			},
		);
		applyApiBatch(state, nodes.slice(0, 4));
		applyApiBatch(state, nodes.slice(4));
		const strandedRun = finishApiImport(state, treeItems);
		const rerun = importFromApi(
			db,
			nodes,
			{
				timestamp: new Date("2026-03-03T00:00:00.000Z"),
				treeItems,
			},
		);

		expect(
			{
				strandedRun: counts(strandedRun),
				rerun: counts(rerun),
				live: snapshot(db)
					.content.filter((row) => row.systemTo === FAR_FUTURE_DATE)
					.map((row) => row.id),
			},
		).toStrictEqual(
			{
				strandedRun:
				{
					totalNodes: 9,
					nodesAdded: 0,
					nodesUpdated: 0,
					nodesUnchanged: 8,
					nodesDeleted: 1,
				},
				rerun:
				{
					totalNodes: 9,
					nodesAdded: 0,
					nodesUpdated: 0,
					nodesUnchanged: 9,
					nodesDeleted: 0,
				},
				live: ["a", "b", "c", "d", "e", "f", "g", "r"],
			},
		);
	});

	describe("sibling order keys", () =>
	{
		// Backup imports number siblings 0,100,200 while REST numbers them 0,1,2 for the
		// same order; only the order maps to keys, so re-importing one scheme over the other opens no version.
		const parent = apiNode(
			"p",
			{
				priority: 0,
			},
		);
		const backupScheme = [
			parent,
			apiNode(
				"x",
				{
					parent_id: "p",
					priority: 0,
				},
			),
			apiNode(
				"y",
				{
					parent_id: "p",
					priority: 100,
				},
			),
			apiNode(
				"z",
				{
					parent_id: "p",
					priority: 200,
				},
			),
		];
		const restScheme = [
			parent,
			apiNode(
				"x",
				{
					parent_id: "p",
					priority: 0,
				},
			),
			apiNode(
				"y",
				{
					parent_id: "p",
					priority: 1,
				},
			),
			apiNode(
				"z",
				{
					parent_id: "p",
					priority: 2,
				},
			),
		];

		function orderKeys(db: ReturnType<typeof createDb>)
		{
			return db
				.select()
				.from(schema.nodeMetadata)
				.all()
				.filter((row) => row.systemTo === FAR_FUTURE_DATE && row.nodeId !== "p")
				.toSorted((x, y) => x.nodeId.localeCompare(y.nodeId))
				.map((row) => [row.nodeId, row.orderKey]);
		}

		function versionCount(db: ReturnType<typeof createDb>)
		{
			return db.select().from(schema.nodeMetadata).all().length;
		}

		it("opens no version when the same sibling order arrives in another numbering", () =>
		{
			const db = createDb();
			importFromApi(
				db,
				backupScheme,
				{
					timestamp: T0,
				},
			);
			const result = importFromApi(
				db,
				restScheme,
				{
					timestamp: T1,
				},
			);
			// The write-through cache then stores the same child list in a third numbering.
			new CacheService(db).storeApiResponse(
				["x", "y", "z"].map((id, index) =>
					apiNode(
						id,
						{
							parent_id: "p",
							priority: 7 + index * 3,
						},
					),
				),
				"p",
			);

			expect(
				{
					versions: versionCount(db),
					orderKeys: orderKeys(db),
					metadataUpdated: result.metadataUpdated,
				},
			).toStrictEqual(
				{
					versions: 4,
					orderKeys: [
						["x", "a0"],
						["y", "a1"],
						["z", "a2"],
					],
					metadataUpdated: 0,
				},
			);
		});

		it("opens no version going the other way either", () =>
		{
			const db = createDb();
			importFromApi(
				db,
				restScheme,
				{
					timestamp: T0,
				},
			);
			importFromApi(
				db,
				backupScheme,
				{
					timestamp: T1,
				},
			);

			expect(versionCount(db)).toBe(4);
		});

		it("gives only the moved sibling a new key when one sibling moves to the front", () =>
		{
			const db = createDb();
			importFromApi(
				db,
				restScheme,
				{
					timestamp: T0,
				},
			);
			const result = importFromApi(
				db,
				[
					parent,
					apiNode(
						"x",
						{
							parent_id: "p",
							priority: 1,
						},
					),
					apiNode(
						"y",
						{
							parent_id: "p",
							priority: 2,
						},
					),
					apiNode(
						"z",
						{
							parent_id: "p",
							priority: 0,
						},
					),
				],
				{
					timestamp: T1,
				},
			);

			expect(
				{
					versions: versionCount(db),
					orderKeys: orderKeys(db),
					metadataUpdated: result.metadataUpdated,
				},
			).toStrictEqual(
				{
					versions: 5,
					orderKeys: [
						["x", "a0"],
						["y", "a1"],
						["z", "Zz"],
					],
					metadataUpdated: 1,
				},
			);
		});

		it("gives a new sibling a key between its neighbours", () =>
		{
			const db = createDb();
			importFromApi(
				db,
				backupScheme,
				{
					timestamp: T0,
				},
			);
			importFromApi(
				db,
				[
					...restScheme,
					apiNode(
						"n",
						{
							parent_id: "p",
							priority: 1,
						},
					),
				],
				{
					timestamp: T1,
				},
			);

			expect(orderKeys(db)).toStrictEqual([
				["n", "a0V"],
				["x", "a0"],
				["y", "a1"],
				["z", "a2"],
			]);
		});

		it("places a new sibling between neighbours that an earlier batch placed", () =>
		{
			const db = createDb();
			importFromApi(
				db,
				restScheme,
				{
					timestamp: T0,
				},
			);
			const state = beginApiImport(
				db,
				{
					timestamp: T1,
				},
			);
			applyApiBatch(state, restScheme.slice(0, 3));
			applyApiBatch(state, [
				apiNode(
					"n",
					{
						parent_id: "p",
						priority: 2,
					},
				),
				apiNode(
					"z",
					{
						parent_id: "p",
						priority: 3,
					},
				),
			]);
			finishApiImport(state);

			expect(orderKeys(db)).toStrictEqual([
				["n", "a1V"],
				["x", "a0"],
				["y", "a1"],
				["z", "a2"],
			]);
		});
	});

	describe("one-second timestamp skew between REST and the internal API", () =>
	{
		// Modeled on a real node: the internal/backup integer second is the floor of
		// Workflowy's fractional time, REST is its ceiling, so the two sources disagree
		// by exactly one second on about a quarter of timestamps.
		const SKEW_NODE = "00000000-0000-0000-0000-00000000s1ew";
		const floorSide =
		{
			createdAt: 1_740_838_291,
			modifiedAt: 1_758_565_383,
			completedAt: 1_758_565_380,
		};
		const ceilSide =
		{
			createdAt: 1_740_838_292,
			modifiedAt: 1_758_565_384,
			completedAt: 1_758_565_381,
		};

		function metadataVersions(db: ReturnType<typeof createDb>)
		{
			return db
				.select()
				.from(schema.nodeMetadata)
				.all()
				.filter((row) => row.nodeId === SKEW_NODE)
				.toSorted((x, y) => x.systemFrom - y.systemFrom)
				.map((row) => (
				{
					orderKey: row.orderKey,
					layoutMode: row.layoutMode,
					createdAt: row.createdAt?.getTime() ?? null,
					modifiedAt: row.modifiedAt?.getTime() ?? null,
					completedAt: row.completedAt?.getTime() ?? null,
					open: row.systemTo === FAR_FUTURE_DATE,
				}));
		}

		it("opens no new version when only the timestamps differ by one second", () =>
		{
			const db = createDb();
			importFromApi(
				db,
				[
					apiNode(
						SKEW_NODE,
						{
							name: "Placeholder",
							...ceilSide,
						},
					),
				],
				{
					timestamp: T0,
				},
			);
			importFromApi(
				db,
				[
					apiNode(
						SKEW_NODE,
						{
							name: "Placeholder",
							...floorSide,
						},
					),
				],
				{
					timestamp: T1,
				},
			);

			expect(metadataVersions(db)).toStrictEqual([
				{
					orderKey: "a0",
					layoutMode: null,
					createdAt: ceilSide.createdAt * 1000,
					modifiedAt: ceilSide.modifiedAt * 1000,
					completedAt: ceilSide.completedAt * 1000,
					open: true,
				},
			]);
		});

		it("keeps the existing timestamps when a real change opens a new version", () =>
		{
			const db = createDb();
			importFromApi(
				db,
				[
					apiNode(
						SKEW_NODE,
						{
							name: "Placeholder",
							...ceilSide,
						},
					),
				],
				{
					timestamp: T0,
				},
			);
			importFromApi(
				db,
				[
					apiNode(
						SKEW_NODE,
						{
							name: "Placeholder",
							data:
							{
								layoutMode: "todo",
							},
							...floorSide,
						},
					),
				],
				{
					timestamp: T1,
				},
			);

			const kept =
			{
				createdAt: ceilSide.createdAt * 1000,
				modifiedAt: ceilSide.modifiedAt * 1000,
				completedAt: ceilSide.completedAt * 1000,
			};
			expect(metadataVersions(db)).toStrictEqual([
				{
					orderKey: "a0",
					layoutMode: null,
					...kept,
					open: false,
				},
				{
					orderKey: "a0",
					layoutMode: "todo",
					...kept,
					open: true,
				},
			]);
		});

		it("takes the incoming timestamp when it moved by more than one second", () =>
		{
			const db = createDb();
			importFromApi(
				db,
				[
					apiNode(
						SKEW_NODE,
						{
							name: "Placeholder",
							...ceilSide,
						},
					),
				],
				{
					timestamp: T0,
				},
			);
			importFromApi(
				db,
				[
					apiNode(
						SKEW_NODE,
						{
							name: "Placeholder",
							data:
							{
								layoutMode: "todo",
							},
							...floorSide,
							modifiedAt: 1_758_565_500,
						},
					),
				],
				{
					timestamp: T1,
				},
			);

			expect(metadataVersions(db).at(-1)).toStrictEqual(
				{
					orderKey: "a0",
					layoutMode: "todo",
					createdAt: ceilSide.createdAt * 1000,
					modifiedAt: 1_758_565_500_000,
					completedAt: ceilSide.completedAt * 1000,
					open: true,
				},
			);
		});

		it("keeps the existing timestamps when the write-through cache stores a changed child list", () =>
		{
			vi.useFakeTimers(
				{
					toFake: ["Date"],
					now: T0,
				},
			);
			const db = createDb();
			const cache = new CacheService(db);
			cache.storeApiResponse(
				[
					apiNode(
						SKEW_NODE,
						{
							name: "Placeholder",
							priority: 0,
							...ceilSide,
						},
					),
				],
				null,
			);
			vi.setSystemTime(T1);
			cache.storeApiResponse(
				[
					apiNode(
						SKEW_NODE,
						{
							name: "Placeholder",
							data:
							{
								layoutMode: "todo",
							},
							...floorSide,
						},
					),
				],
				null,
			);

			const kept =
			{
				createdAt: ceilSide.createdAt * 1000,
				modifiedAt: ceilSide.modifiedAt * 1000,
				completedAt: ceilSide.completedAt * 1000,
			};
			expect(metadataVersions(db)).toStrictEqual([
				{
					orderKey: "a0",
					layoutMode: null,
					...kept,
					open: false,
				},
				{
					orderKey: "a0",
					layoutMode: "todo",
					...kept,
					open: true,
				},
			]);
		});
	});
});
