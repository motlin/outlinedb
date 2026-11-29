import {afterAll, beforeAll, describe, expect, it} from "vite-plus/test";
import {startHarness} from "./harness";
import type {Harness} from "./harness";

describe("worker /health", () =>
{
	let harness: Harness;

	beforeAll(async () =>
	{
		harness = await startHarness("../src/worker.ts");
	}, 60_000);

	afterAll(async () =>
	{
		await harness.dispose();
	});

	it("answers an unrouted API path with 404 from the Worker, not from the Durable Object", async () =>
	{
		const response = await harness.mf.dispatchFetch("http://localhost/api/v1/decisions/meetings");
		expect(
			{
				status: response.status,
				body: await response.text(),
			},
		).toStrictEqual(
			{
				status: 404,
				body: "Not found",
			},
		);
	});

	it("redirects plain HTTP on a public host to HTTPS instead of crashing the OAuth provider", async () =>
	{
		const response = await harness.mf.dispatchFetch(
			"http://app.outlinedb.com/.well-known/security.txt",
			{
				redirect: "manual",
			},
		);
		expect(
			{
				status: response.status,
				location: response.headers.get("location"),
			},
		).toStrictEqual(
			{
				status: 308,
				location: "https://app.outlinedb.com/.well-known/security.txt",
			},
		);
	});

	it("returns 200 with status ok", async () =>
	{
		const response = await harness.mf.dispatchFetch("http://localhost/health");
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toStrictEqual(
			{
				status: "ok",
			},
		);
	});
});

describe("worker sign-in gate", () =>
{
	let harness: Harness;

	beforeAll(async () =>
	{
		harness = await startHarness("../src/worker.ts", "UserStore", undefined, {});
	}, 60_000);

	afterAll(async () =>
	{
		await harness.dispose();
	});

	it("rejects API requests without a session when the dev identity is unset", async () =>
	{
		const response = await harness.mf.dispatchFetch("http://localhost/api/v1/nodes");
		expect(response.status).toBe(401);
		const health = await harness.mf.dispatchFetch("http://localhost/health");
		expect(health.status).toBe(401);
	});
});
