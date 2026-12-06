import {afterAll, beforeAll, describe, expect, it} from "vite-plus/test";
import {TRANSACTION_TIMEOUT_MS} from "@outlinedb/shared/cache";
import {readJson, startHarness} from "./harness";
import type {Harness} from "./harness";
import type {EmbeddingProbeStore} from "./embedding-probe-entry";

interface EmbeddingState
{
	status: string | null;
	indexed: string[];
	batches: number[];
}

interface AdminStatus
{
	embeddings:
	{
		phase: string;
		queued: number;
		lastError?: string;
	} | null;
}

async function probe(h: Harness, path: string): Promise<unknown>
{
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Miniflare types its namespace with undici classes
	const ns = (await h.mf.getDurableObjectNamespace("USER_STORE")) as unknown as DurableObjectNamespace;
	return (await ns.get(ns.idFromName("dev")).fetch(`http://localhost${path}`)).json();
}

async function node(h: Harness, id: string, name: string, parent?: string): Promise<void>
{
	const params = new URLSearchParams(
		{
			id,
			name,
			...(parent === undefined
				? {}
				:
					{
						parent,
					}),
		},
	);
	await probe(h, `/__node?${params.toString()}`);
}

async function embeddingState(h: Harness): Promise<EmbeddingState>
{
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test reads its own probe
	return (await probe(h, "/__embeddings")) as EmbeddingState;
}

async function store(h: Harness): Promise<DurableObjectStub<EmbeddingProbeStore>>
{
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Miniflare types its namespace with undici classes
	const ns = (await h.mf.getDurableObjectNamespace(
		"USER_STORE",
	)) as unknown as DurableObjectNamespace<EmbeddingProbeStore>;
	return ns.getByName("dev");
}

async function adminStatus(h: Harness): Promise<AdminStatus>
{
	// The RPC result is built in another realm, so compare it as JSON; structuredClone keeps that realm's prototypes.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, unicorn/prefer-structured-clone -- a JSON copy of the RPC result
	return JSON.parse(JSON.stringify(await (await store(h)).adminStatus())) as AdminStatus;
}

async function related(
	h: Harness,
	nodeId: string,
): Promise<
{
	status: number;
	ids: string[];
}>
{
	const response = await h.mf.dispatchFetch(
		"http://localhost/api/related",
		{
			method: "POST",
			headers:
			{
				"content-type": "application/json",
			},
			body: JSON.stringify(
				{
					nodeId,
					type: "similar",
					threshold: 2,
				},
			),
		},
	);
	const body = await readJson(response);
	const results = typeof body === "object" && body !== null && "results" in body ? body.results : [];
	return {
		status: response.status,
		ids: Array.isArray(results) ? results.map((r: {id: string}) => r.id).toSorted() : [],
	};
}

/** Wait out the embedding runs the requests so far armed, then read what they left. */
async function settledEmbeddings(h: Harness): Promise<
{
	admin: AdminStatus["embeddings"];
	state: EmbeddingState;
}>
{
	await (await store(h)).alarmsSettled();
	return {
		admin: (await adminStatus(h)).embeddings,
		state: await embeddingState(h),
	};
}

describe("related notes on the Worker", () =>
{
	let h: Harness;

	beforeAll(async () =>
	{
		h = await startHarness(
			"./embedding-probe-entry.ts",
			"EmbeddingProbeStore",
			undefined,
			{
				DEV_IDENTITY: "dev",
				AI: "bound",
				RELATED_INDEX: "bound",
			},
		);
	}, 120_000);

	afterAll(async () =>
	{
		await h.dispose();
	});

	it("embeds nothing until AI is enabled", async () =>
	{
		await node(h, "garden", "Garden");
		await node(h, "tomatoes", "Tomatoes", "garden");
		await node(h, "basil", "Basil", "garden");
		await node(h, "kitchen", "Kitchen");
		await node(h, "recipes", "Recipes", "kitchen");
		await expect(related(h, "garden")).resolves.toStrictEqual(
			{
				status: 404,
				ids: [],
			},
		);
		await expect(adminStatus(h)).resolves.toMatchObject(
			{
				embeddings:
				{
					phase: "off",
					queued: 0,
				},
			},
		);
		await expect(embeddingState(h)).resolves.toStrictEqual(
			{
				status: null,
				indexed: [],
				batches: [],
			},
		);
	});

	it("backfills every container once Enable AI requests it, then marks the status finished", async () =>
	{
		await probe(h, "/__ai-status?value=requested");
		await related(h, "garden");
		const {admin, state} = await settledEmbeddings(h);
		expect(
			{
				phase: admin?.phase,
				queued: admin?.queued,
				state,
			},
		).toStrictEqual(
			{
				phase: "ready",
				queued: 0,
				state:
				{
					status: "finished",
					indexed: ["garden", "kitchen"],
					batches: [2],
				},
			},
		);
		await expect(related(h, "garden")).resolves.toStrictEqual(
			{
				status: 200,
				ids: ["kitchen"],
			},
		);
	});

	it("embeds a node that gained a child after an app write, leaving unchanged neighbours alone", async () =>
	{
		await node(h, "pesto", "Pesto", "basil");
		await related(h, "garden");
		const {admin, state} = await settledEmbeddings(h);
		expect(
			{
				phase: admin?.phase,
				queued: admin?.queued,
				indexed: state.indexed,
				last: state.batches.at(-1),
			},
		).toStrictEqual(
			{
				phase: "ready",
				queued: 0,
				indexed: ["basil", "garden", "kitchen"],
				last: 1,
			},
		);
		await expect(related(h, "garden")).resolves.toStrictEqual(
			{
				status: 200,
				ids: ["basil", "kitchen"],
			},
		);
	});

	it("embeds a node again when it changes while its batch is embedding, even once the change scan has read past the change", async () =>
	{
		const before = (await settledEmbeddings(h)).state.batches.length;
		const probeStore = await store(h);
		await probeStore.holdNextEmbed();
		await node(h, "rosemary", "Rosemary", "garden");
		await related(h, "garden");
		await probeStore.embedStarted();
		await node(h, "mint", "Mint", "garden");
		await probeStore.advanceSystemClock(2 * TRANSACTION_TIMEOUT_MS);
		await related(h, "kitchen");
		await probeStore.releaseEmbed();
		await related(h, "garden");
		const {admin, state} = await settledEmbeddings(h);
		expect(
			{
				phase: admin?.phase,
				queued: admin?.queued,
				batches: state.batches.slice(before),
			},
		).toStrictEqual(
			{
				phase: "ready",
				queued: 0,
				batches: [1, 1],
			},
		);
	});

	it("tries a failing embedder once per retry delay, not again for each request after a write under a node still queued", async () =>
	{
		await probe(h, "/__embedder-down?value=true");
		await node(h, "sage", "Sage", "garden");
		await related(h, "garden");
		const stalled = await settledEmbeddings(h);
		await node(h, "thyme", "Thyme", "garden");
		await related(h, "garden");
		await related(h, "kitchen");
		const {admin, state} = await settledEmbeddings(h);
		await probe(h, "/__embedder-down?value=false");
		expect(
			{
				admin,
				attempts: state.batches.length - stalled.state.batches.length,
			},
		).toStrictEqual(
			{
				admin:
				{
					phase: "ready",
					queued: 3,
					lastError: "Workers AI is down",
				},
				attempts: 0,
			},
		);
	});

	it("drops every vector of the account when the account is deleted", async () =>
	{
		await (await store(h)).deleteAccount();
		await expect(probe(h, "/__vectors")).resolves.toStrictEqual([]);
	});
});
