import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {z} from "zod";
import {subpathsNotLoadedFromSource} from "./helpers/source-resolution.js";

describe("@outlinedb/shared resolution in CLI tests", () =>
{
	it("loads every subpath from source, never from the gitignored dist build", async () =>
	{
		await expect(subpathsNotLoadedFromSource(async (specifier) => import(specifier))).resolves.toStrictEqual([]);
	});

	it("type-checks every subpath against source, so vp check never reads a stale or missing dist build", () =>
	{
		const {exports} = z
			.object(
				{
					exports: z.record(
						z.string(),
						z.object(
							{
								source: z.string(),
								types: z.string(),
							},
						),
					),
				},
			)
			.parse(JSON.parse(readFileSync(new URL("../../shared/package.json", import.meta.url), "utf8")));
		const typesNotFromSource = Object.entries(exports)
			.filter(([, entry]) => entry.types !== entry.source)
			.map(([subpath]) => subpath);
		expect(typesNotFromSource).toStrictEqual([]);
	});
});
