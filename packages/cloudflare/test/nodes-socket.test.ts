import {afterAll, beforeAll, describe, expect, it} from "vite-plus/test";
import {startHarness} from "./harness";
import type {Harness} from "./harness";

describe("the nodes events WebSocket on the Durable Object", () =>
{
	let h: Harness;
	beforeAll(async () =>
	{
		h = await startHarness("../src/worker.ts");
	}, 120_000);
	afterAll(async () =>
	{
		await h.dispose();
	});

	it("rejects a non-upgrade request to the events path", async () =>
	{
		const response = await h.mf.dispatchFetch("http://localhost/api/v1/nodes/events");
		await response.arrayBuffer();
		expect(response.status).toBe(426);
	});

	it("refuses an upgrade on the retired ladder events path, at the Worker and at the Durable Object", async () =>
	{
		const viaWorker = await h.mf.dispatchFetch(
			"http://localhost/api/v1/ladder/events",
			{
				headers:
				{
					Upgrade: "websocket",
				},
			},
		);
		await viaWorker.arrayBuffer();
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Miniflare types its namespace with undici classes
		const ns = (await h.mf.getDurableObjectNamespace("USER_STORE")) as unknown as DurableObjectNamespace;
		const viaDo = await ns.get(ns.idFromName("dev")).fetch(
			"http://localhost/api/v1/ladder/events",
			{
				headers:
				{
					Upgrade: "websocket",
				},
			},
		);
		await viaDo.arrayBuffer();
		expect([viaWorker.status, viaDo.status, viaDo.webSocket]).toStrictEqual([404, 404, null]);
	});
});
