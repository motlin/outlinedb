// @vitest-environment happy-dom
import {QueryClient} from "@tanstack/react-query";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

vi.mock("../src/client/hooks/use-saving.js", () => (
{
	trackReplay: async <T>(promise: Promise<T>) => promise,
}));

const {addChildRequest, planAddChild, planPrependChild} = await import("../src/client/tree-ops.js");
const {createNode, insertOptimisticCreate} = await import("../src/client/hooks/use-nodes.js");
const {pendingCreates} = await import("../src/client/pending-creates.js");

const bodies: unknown[] = [];

function stubFetch(): void
{
	vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) =>
	{
		bodies.push(JSON.parse(typeof init?.body === "string" ? init.body : "null"));
		return Promise.resolve(
			Response.json(
				{
					node:
					{
						id: "n",
					},
				},
				{
					status: 201,
				},
			),
		);
	});
}

afterEach(() =>
{
	bodies.length = 0;
	// The mutation's settle hook normally ends the optimistic create; without it the next create would wait on this one.
	pendingCreates.end("new");
});

describe("create request body", () =>
{
	it("sends no index and no after_id for the add button's at-end plan", async () =>
	{
		stubFetch();
		const plan = planAddChild(
			{
				childCount: 2,
				zoomedId: "p",
				shapeLayout: "todo",
			},
		);
		const request = addChildRequest(plan, "new");
		insertOptimisticCreate(new QueryClient(), request);
		await createNode(request);
		expect(bodies).toStrictEqual([
			{
				id: "new",
				parent_id: "p",
				name: "",
				layoutMode: "todo",
			},
		]);
	});

	it("sends index 0 and after_id null, with no layout, for the tab bar's prepend plan", async () =>
	{
		stubFetch();
		const request = addChildRequest(planPrependChild("p"), "new");
		insertOptimisticCreate(new QueryClient(), request);
		await createNode(request);
		expect(bodies).toStrictEqual([
			{
				id: "new",
				parent_id: "p",
				name: "",
				index: 0,
				after_id: null,
			},
		]);
	});
});
