import {nodeContent} from "@outlinedb/shared/db";
import {FAR_FUTURE_DATE} from "@outlinedb/shared/temporal";
import {and, eq, like} from "drizzle-orm";
import {z} from "zod";
import {defineOp, ok} from "./define.js";

/** A tag not glued to a word character or an entity's `&`; Python's Unicode `\w` is letters, digits and `_`. */
const TAG = /(?<![\p{L}\p{N}_&])#([A-Za-z][A-Za-z0-9_-]*)/gu;
const HTML_TAG = /<[^>]+>/gu;

/**
 * Each tag's occurrences across every current node name, most used first then by name (code point order): HTML
 * markup is stripped first and tags are case-sensitive. The scan reads only the names that hold a `#`, so it never
 * materializes the tree. `taggedRowsScanned` counts those names.
 */
export const outlineTagCounts = defineOp(
	{
		input: z.object({}),
		output: z.strictObject(
			{
				distinctTags: z.number(),
				taggedRowsScanned: z.number(),
				tags: z.record(z.string(), z.number()),
			},
		),
		run({db})
		{
			const rows = db
				.select(
					{
						name: nodeContent.name,
					},
				)
				.from(nodeContent)
				.where(and(eq(nodeContent.systemTo, FAR_FUTURE_DATE), like(nodeContent.name, "%#%")))
				.all();
			const counts = new Map<string, number>();
			for (const {name} of rows)
			{
				for (const [, tag] of (name ?? "").replaceAll(HTML_TAG, " ").matchAll(TAG))
				{
					const key = `#${tag}`;
					counts.set(key, (counts.get(key) ?? 0) + 1);
				}
			}
			const sorted = [...counts].toSorted(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0));
			return ok(
				{
					distinctTags: counts.size,
					taggedRowsScanned: rows.length,
					tags: Object.fromEntries(sorted),
				},
			);
		},
	},
);
