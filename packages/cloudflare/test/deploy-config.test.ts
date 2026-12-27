import {TRANSACTION_TIMEOUT_MS} from "@outlinedb/shared/cache";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {beforeAll, describe, expect, it} from "vite-plus/test";
import {field} from "./json-field";

const root = new URL("../../..", import.meta.url).pathname;

function run(command: string, args: string[], cwd: string)
{
	const result = spawnSync(
		command,
		args,
		{
			cwd,
			encoding: "utf8",
			env:
			{
				...process.env,
				CF_SEND_TELEMETRY: "false",
			},
		},
	);
	expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
	return `${result.stdout}${result.stderr}`;
}

describe("the Worker that cf-build builds and cf deploys", () =>
{
	let config: unknown;

	beforeAll(() =>
	{
		run("just", ["--no-deps", "cf-build"], root);
		config = JSON.parse(
			readFileSync(`${root}packages/web/.cloudflare/output/v1/workers/default/worker.config.json`, "utf8"),
		);
	}, 240_000);

	it("serves only the custom domain, with workers.dev and preview URLs off", () =>
	{
		expect(
			["name", "domains", "triggers", "workersDev", "previewUrls"].map((key) => field(config, key)),
		).toStrictEqual(["outlinedb", ["app.outlinedb.com"], undefined, false, false]);
	});

	it("raises the CPU limit so the alarm-driven import is not cut off at 30 s, and the transaction timeout the change feed trails the clock by is no shorter", () =>
	{
		const limits = field(config, "limits");
		expect(
			{
				limits,
				transactionTimeoutCoversCpuLimit: TRANSACTION_TIMEOUT_MS >= Number(field(limits, "cpuMs")),
			},
		).toStrictEqual(
			{
				limits:
				{
					cpuMs: 300_000,
				},
				transactionTimeoutCoversCpuLimit: true,
			},
		);
	});

	it("keeps every invocation's Workers Logs, exceptions included, with traces off so spans don't multiply the log bill", () =>
	{
		expect(field(config, "observability")).toStrictEqual(
			{
				logs:
				{
					enabled: true,
					headSamplingRate: 1,
					invocationLogs: true,
				},
				traces:
				{
					enabled: false,
				},
			},
		);
	});

	it("declares both live Durable Object classes with the SQLite storage they were created with", () =>
	{
		const sqlite =
		{
			type: "durable-object",
			storage: "sqlite",
		};
		expect(field(config, "exports")).toStrictEqual(
			{
				UserStore: sqlite,
				OAuthStore: sqlite,
			},
		);
	});

	it("binds the production resources, and no secret or local dev value, which a deploy would overwrite", () =>
	{
		const text = (value: string) => (
		{
			type: "text",
			value,
		});
		expect(field(config, "env")).toStrictEqual(
			{
				ASSETS:
				{
					type: "assets",
				},
				USER_STORE:
				{
					type: "durable-object",
					worker: "outlinedb",
					exportName: "UserStore",
				},
				OAUTH_STORE:
				{
					type: "durable-object",
					worker: "outlinedb",
					exportName: "OAuthStore",
				},
				AUTH_DB:
				{
					type: "d1",
					name: "outlinedb-auth",
					id: "754f5300-f773-489b-8ca1-89dd8d6077f3",
				},
				SNAPSHOTS:
				{
					type: "r2",
					name: "outlinedb-snapshots",
				},
				FILES:
				{
					type: "r2",
					name: "outlinedb-files",
				},
				AI:
				{
					type: "ai",
				},
				RELATED_INDEX:
				{
					type: "vectorize",
					name: "outlinedb-related",
				},
				TREE_DOWNLOADS:
				{
					type: "analytics-engine-dataset",
					name: "outlinedb_tree_downloads",
				},
				EMAIL:
				{
					type: "send-email",
				},
				SYNC_INTERVAL_MINUTES: text("60"),
				EMAIL_PROVIDER: text("cloudflare"),
				EMAIL_FROM: text("no-reply@outlinedb.com"),
				APP_ORIGIN: text("https://app.outlinedb.com"),
				SIGNUP_MODE: text("open"),
				TURNSTILE_SITE_KEY: text("0x4AAAAAAF9lnLIbCzEVI1SE"),
			},
		);
	});

	it("passes cf's own deploy checks", () =>
	{
		const output = run(
			"vp",
			["exec", "cf", "deploy", "--prebuilt", "--no-provision", "--dry-run"],
			`${root}packages/web`,
		);
		expect(output).toContain("--dry-run: exiting now.");
	}, 60_000);
});
