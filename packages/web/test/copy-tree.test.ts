import {describe, expect, it} from "vite-plus/test";
import {drizzle} from "drizzle-orm/better-sqlite3";
import {CacheService} from "@outlinedb/shared/cache";
import * as schema from "@outlinedb/shared/db";
import type {WorkflowyNode} from "@outlinedb/shared/types";
import {MAX_COPY_ITEMS, copySubtree} from "../src/server/copy-tree.js";
import {migratedMemoryDatabase} from "../../shared/test/helpers/migrated-memory-database.js";

function apiNode(id: string, parentId: string | null, priority: number): WorkflowyNode
{
	return {
		id,
		name: id,
		note: null,
		parent_id: parentId,
		priority,
		createdAt: 100,
		modifiedAt: 200,
	};
}

describe("copySubtree", () =>
{
	it("limits the copy to upstream's 2000 items unless given a lower limit, and reports the limit it went over", async () =>
	{
		const cacheService = new CacheService(
			drizzle(
				migratedMemoryDatabase(),
				{
					schema,
				},
			),
		);
		cacheService.insertNode(apiNode("R", null, 0), null);
		cacheService.insertNode(apiNode("a", "R", 0), "R");
		cacheService.insertNode(apiNode("b", "R", 1), "R");
		const copy = async (maxItems?: number) =>
		{
			let counter = 0;
			const copied = await copySubtree(
				cacheService,
				"R",
				{
					rootCompleted: false,
					mirrorOriginals: false,
					originalsWithMirrors: () => new Set(),
					maxItems,
					newId: () =>
					{
						counter += 1;
						return `copy${counter}`;
					},
				},
			);
			return copied?.ok === true ? copied.tree : copied;
		};

		expect(
			{
				defaultLimit: MAX_COPY_ITEMS,
				byDefault: await copy(),
				atLimit: await copy(3),
				overLimit: await copy(2),
			},
		).toStrictEqual(
			{
				defaultLimit: 2000,
				byDefault:
				{
					id: "copy1",
					name: "R",
					children: [
						{
							id: "copy2",
							name: "a",
						},
						{
							id: "copy3",
							name: "b",
						},
					],
				},
				atLimit:
				{
					id: "copy1",
					name: "R",
					children: [
						{
							id: "copy2",
							name: "a",
						},
						{
							id: "copy3",
							name: "b",
						},
					],
				},
				overLimit:
				{
					ok: false,
					reason: "tooMany",
					count: 3,
					limit: 2,
				},
			},
		);
	});
});
