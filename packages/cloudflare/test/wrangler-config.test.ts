import {TRANSACTION_TIMEOUT_MS} from "@outlinedb/shared/cache";
import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {field} from "./json-field";

function readWranglerConfig(): Record<string, unknown>
{
	const text = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
	const json = text
		.split("\n")
		.filter((line) => !line.trim().startsWith("//"))
		.join("\n")
		.replaceAll(/,(\s*[}\]])/gu, "$1");
	const parsed: unknown = JSON.parse(json);
	if (typeof parsed !== "object" || parsed === null)
	{
		throw new TypeError("wrangler.jsonc does not hold an object");
	}
	return {
		...parsed,
	};
}

describe("wrangler.jsonc", () =>
{
	it("names the Worker outlinedb, its R2 snapshots bucket outlinedb-snapshots and its attachments bucket outlinedb-files", () =>
	{
		const {name, r2_buckets} = readWranglerConfig();
		expect(
			{
				name,
				r2_buckets,
			},
		).toStrictEqual(
			{
				name: "outlinedb",
				r2_buckets: [
					{
						binding: "SNAPSHOTS",
						bucket_name: "outlinedb-snapshots",
					},
					{
						binding: "FILES",
						bucket_name: "outlinedb-files",
					},
				],
			},
		);
	});

	it("raises the CPU limit so the alarm-driven import is not cut off at 30 s, and the transaction timeout the change feed trails the clock by is no shorter", () =>
	{
		const {limits} = readWranglerConfig();
		expect(
			{
				limits,
				transactionTimeoutCoversCpuLimit: TRANSACTION_TIMEOUT_MS >= Number(field(limits, "cpu_ms")),
			},
		).toStrictEqual(
			{
				limits:
				{
					cpu_ms: 300_000,
				},
				transactionTimeoutCoversCpuLimit: true,
			},
		);
	});

	it("serves only the Access-protected custom domain, with workers.dev and preview URLs off", () =>
	{
		const {routes, workers_dev, preview_urls} = readWranglerConfig();
		expect(
			{
				routes,
				workers_dev,
				preview_urls,
			},
		).toStrictEqual(
			{
				routes: [
					{
						pattern: "app.outlinedb.com",
						custom_domain: true,
					},
				],
				workers_dev: false,
				preview_urls: false,
			},
		);
	});

	it("keeps every invocation's Workers Logs, exceptions included, with traces off so spans don't multiply the log bill", () =>
	{
		expect(readWranglerConfig().observability).toStrictEqual(
			{
				logs:
				{
					enabled: true,
					head_sampling_rate: 1,
					invocation_logs: true,
				},
				traces:
				{
					enabled: false,
				},
			},
		);
	});

	it("keeps the Access config out of vars so dashboard secrets are not reset on deploy", () =>
	{
		expect(readWranglerConfig().vars).toStrictEqual(
			{
				SYNC_INTERVAL_MINUTES: "60",
				EMAIL_PROVIDER: "cloudflare",
				EMAIL_FROM: "no-reply@outlinedb.com",
				APP_ORIGIN: "https://app.outlinedb.com",
				SIGNUP_MODE: "open",
				TURNSTILE_SITE_KEY: "0x4AAAAAAF9lnLIbCzEVI1SE",
			},
		);
	});

	it("never ships the log email sender", () =>
	{
		expect(field(readWranglerConfig().vars, "EMAIL_PROVIDER")).not.toBe("log");
	});

	it("binds Cloudflare Email Service as EMAIL with no destination restriction", () =>
	{
		expect(readWranglerConfig().send_email).toStrictEqual([
			{
				name: "EMAIL",
			},
		]);
	});

	it("binds Workers AI and the related-notes Vectorize index", () =>
	{
		const {ai, vectorize} = readWranglerConfig();
		expect(
			{
				ai,
				vectorize,
			},
		).toStrictEqual(
			{
				ai:
				{
					binding: "AI",
				},
				vectorize: [
					{
						binding: "RELATED_INDEX",
						index_name: "outlinedb-related",
					},
				],
			},
		);
	});

	it("binds the outlinedb-auth D1 database as AUTH_DB with a real id and the migrations dir", () =>
	{
		const databases = readWranglerConfig().d1_databases;
		expect(Array.isArray(databases)).toBe(true);
		const database: unknown = Array.isArray(databases) ? databases[0] : undefined;
		const databaseId = field(database, "database_id");
		expect(databaseId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
		expect(databaseId).not.toBe("00000000-0000-0000-0000-000000000000");
		expect(databases).toStrictEqual([
			{
				binding: "AUTH_DB",
				database_name: "outlinedb-auth",
				database_id: databaseId,
				migrations_dir: "migrations",
			},
		]);
	});
});

describe("push.yml deploy job", () =>
{
	const workflow = readFileSync(new URL("../../../.github/workflows/push.yml", import.meta.url), "utf8");
	const deployJob = workflow.slice(workflow.indexOf("\n  deploy:"));

	it("applies the remote AUTH_DB migrations from packages/cloudflare before deploying the Worker", () =>
	{
		const migrate = deployJob.indexOf("wrangler d1 migrations apply AUTH_DB --remote");
		const deploy = deployJob.indexOf("wrangler deploy");
		expect(
			{
				migrateFound: migrate !== -1,
				beforeDeploy: migrate < deploy,
			},
		).toStrictEqual(
			{
				migrateFound: true,
				beforeDeploy: true,
			},
		);
		const step = deployJob.slice(deployJob.lastIndexOf("- name:", migrate), migrate);
		expect(step).toContain("working-directory: packages/cloudflare");
	});
});
