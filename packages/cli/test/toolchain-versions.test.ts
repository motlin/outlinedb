import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {expect, it} from "vite-plus/test";
import {z} from "zod";

const repoRoot = resolve(import.meta.dirname, "../../..");

const manifestSchema = z.object(
	{
		version: z.string(),
		dependencies: z.record(z.string(), z.string()).optional(),
	},
);

function installedPackage(name: string)
{
	return manifestSchema.parse(
		JSON.parse(readFileSync(resolve(repoRoot, "node_modules", name, "package.json"), "utf8")),
	);
}

// vite-plus refuses `--coverage` unless the provider matches the vitest it was built against, and the catalog's vitest override replaces that vitest everywhere, so a vitest bump without a vite-plus bump breaks `just coverage` and mixes @vitest/* versions.
it("pins vitest and @vitest/coverage-v8 to the vitest vite-plus is built against", () =>
{
	const vitePlusVitest = installedPackage("vite-plus").dependencies?.vitest;
	expect(
		{
			vitest: installedPackage("vitest").version,
			coverageV8: installedPackage("@vitest/coverage-v8").version,
		},
	).toStrictEqual(
		{
			vitest: vitePlusVitest,
			coverageV8: vitePlusVitest,
		},
	);
});
