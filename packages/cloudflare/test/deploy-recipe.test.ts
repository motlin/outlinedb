import {describe, expect, it} from "vite-plus/test";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {workerDevVars} from "../../web/worker-dev-vars.js";

const root = new URL("../../..", import.meta.url).pathname;

function runDeploy(confirm: string | undefined)
{
	const env =
	{
		...process.env,
	};
	delete env.CONFIRM_DEPLOY;
	if (confirm !== undefined)
	{
		env.CONFIRM_DEPLOY = confirm;
	}
	// Only the refusal path is ever exercised here: every value below must stop before cf runs.
	return spawnSync(
		"just",
		["--no-deps", "cf-deploy"],
		{
			cwd: root,
			env,
			encoding: "utf8",
		},
	);
}

describe("just cf-deploy", () =>
{
	const refusal = "cf-deploy refused: set CONFIRM_DEPLOY=1 to deploy";

	it("refuses when CONFIRM_DEPLOY is unset", () =>
	{
		const result = runDeploy(undefined);
		expect(
			{
				status: result.status,
				stderr: result.stderr.split("\n")[0],
			},
		).toStrictEqual(
			{
				status: 1,
				stderr: refusal,
			},
		);
	});

	it("refuses when CONFIRM_DEPLOY is anything but 1", () =>
	{
		const result = runDeploy("yes");
		expect(
			{
				status: result.status,
				stderr: result.stderr.split("\n")[0],
			},
		).toStrictEqual(
			{
				status: 1,
				stderr: refusal,
			},
		);
	});

	it("is not reachable from verify, precommit or test", () =>
	{
		const justfile = readFileSync(`${root}justfile`, "utf8");
		const verify = justfile.slice(justfile.indexOf("\nverify quick"), justfile.indexOf("# Deprecated alias"));
		expect(verify).not.toContain("cf-deploy");
		expect(verify).not.toContain("cf-smoke");
	});
});

describe("Worker dev through the Cloudflare Vite plugin", () =>
{
	const justfile = readFileSync(`${root}justfile`, "utf8");
	const recipe = (name: string) =>
	{
		const start = justfile.indexOf(`\n${name}`);
		const end = justfile.indexOf("\n\n", start + 1);
		return justfile.slice(start, end);
	};

	it("runs dev as vp dev with the worker config, and keeps the Node host as dev-node", () =>
	{
		expect(recipe("dev *args")).toContain("vp dev -c vite.worker.config.ts");
		expect(recipe("dev *args")).not.toContain("wrangler dev");
		expect(recipe("dev-node")).toContain("vp run --filter @outlinedb/web dev");
	});

	it("passes the Worker .dev.vars values, with the environment winning and unknown or empty names left out", () =>
	{
		expect(
			workerDevVars(
				"# comment\nSIGNUP_MODE=invite\nSIGNUP_INVITES=alice@example.com\nBETTER_AUTH_SECRET=\nDEV_IDENTITY=file\nUNKNOWN=x\n",
				{
					DEV_IDENTITY: "environment",
				},
			),
		).toStrictEqual(
			{
				DEV_IDENTITY: "environment",
				SIGNUP_INVITES: "alice@example.com",
				SIGNUP_MODE: "invite",
			},
		);
	});

	it("builds with cf-build and deploys that build", () =>
	{
		expect(recipe("cf-build")).toContain("vp build -c vite.worker.config.ts");
		expect(recipe("cf-deploy")).toContain("cd packages/web && vp exec cf deploy --prebuilt --no-provision");
	});
});

describe("deploy on push to main", () =>
{
	const workflow = readFileSync(`${root}.github/workflows/push.yml`, "utf8");
	const job = (name: string) =>
	{
		const start = workflow.indexOf(`\n  ${name}:\n`);
		expect(start, `job ${name}`).toBeGreaterThan(-1);
		const next = workflow.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/u);
		return next === -1 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
	};

	it("runs on push to main and never cancels a deploy in progress", () =>
	{
		expect(workflow).toContain("on:\n  push:\n    branches:\n      - main\n");
		expect(workflow).toContain("cancel-in-progress: false");
	});

	it("tests before deploying", () =>
	{
		expect(job("test")).toContain("- run: just test");
		expect(job("deploy")).toContain("needs: [test]");
	});

	it("applies the remote AUTH_DB migrations, then deploys the build the way cf-deploy does, with the Cloudflare secrets", () =>
	{
		const deploy = job("deploy");
		const steps = [
			"- run: just cf-build",
			"vp exec cf d1 migrations apply 754f5300-f773-489b-8ca1-89dd8d6077f3 --dir ../cloudflare/migrations",
			"vp exec cf deploy --prebuilt --no-provision",
		].map((step) => deploy.indexOf(step));
		expect(steps).not.toContain(-1);
		expect(steps).toStrictEqual([...steps].toSorted((left, right) => left - right));
		expect(deploy).toContain("CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}");
		expect(deploy).toContain("CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}");
		expect(deploy).not.toContain("CONFIRM_DEPLOY");
	});
});
