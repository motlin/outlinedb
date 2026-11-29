import {drizzle} from "drizzle-orm/better-sqlite3";
import {describe, expect, expectTypeOf, it} from "vite-plus/test";
import * as schema from "@outlinedb/shared/db";
import * as serverApp from "../src/server/app.js";
import type {ServerConfig} from "../src/server/config.js";
import {buildServerContext} from "../src/server/context.js";
import type {ServerContext, ServerContextDeps} from "../src/server/context.js";
import {migratedMemoryDatabase} from "../../shared/test/helpers/migrated-memory-database.js";

const baseConfig: ServerConfig =
{
	mode: "mirror",
	accountEmail: "",
	sqlQueryLogging: false,
	calendarEnsureEnabled: false,
	calendarLayoutEnabled: false,
	features:
	{
		embeddings: false,
		treeSnapshot: true,
	},
};

function memoryDb()
{
	const db = drizzle(
		migratedMemoryDatabase(),
		{
			schema,
		},
	);
	return db;
}

describe("server-app exports", () =>
{
	it("are the ops, store, http, context and blob-store pieces only, with no Hono app of their own", () =>
	{
		// oxlint-disable-next-line unicorn/no-array-sort -- the test tsconfig lib has no toSorted
		expect(Object.keys(serverApp).sort()).toStrictEqual([
			"MemoryEmbeddingIndex",
			"SIGNAL_SUBSCRIBE_FRAME",
			"TreeEventBus",
			"accountChangePublisher",
			"bindTreeHost",
			"blobKey",
			"buildServerContext",
			"changeWatermark",
			"createHttpApp",
			"inProcessStore",
			"isOwnerDocumentUpdate",
			"peekTreeSnapshotRows",
			"sha256Hex",
			"withTreeChangePublish",
		]);
	});
});

describe("buildServerContext", () =>
{
	it("derives the flags from its dependencies, with no internal adapter without auth", () =>
	{
		const db = memoryDb();
		const ctx = buildServerContext(
			{
				db,
				config:
				{
					...baseConfig,
					apiKey: "key",
					calendarEnsureEnabled: true,
					calendarLayoutEnabled: false,
				},
			},
		);
		expect(
			{
				db: ctx.db === db,
				mode: ctx.mode,
				apiKey: ctx.apiKey,
				ensure: ctx.calendarEnsureEnabled,
				layout: ctx.calendarLayoutEnabled,
				internalAuth: ctx.internalAuth,
				adapter: ctx.internalAdapter?.(),
			},
		).toStrictEqual(
			{
				db: true,
				mode: "mirror",
				apiKey: "key",
				ensure: true,
				layout: false,
				internalAuth: undefined,
				adapter: undefined,
			},
		);
	});

	it("has no decision-page store: decision pages live in the GTD repo's temporary server", () =>
	{
		expectTypeOf<"decisions" extends keyof ServerContext ? true : false>().toEqualTypeOf<false>();
		expectTypeOf<"decisions" extends keyof ServerContextDeps ? true : false>().toEqualTypeOf<false>();
	});
});
