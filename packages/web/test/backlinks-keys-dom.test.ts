// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import type {Root} from "react-dom/client";
import type {BacklinksResponse, NodeResponse} from "../src/node-types.js";
import {act, createElement} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {MemoryRouter} from "react-router-dom";
import {OutlineView} from "../src/client/app.js";
import {nodeKeys} from "../src/client/node-cache.js";
import {useOutlineStore} from "../src/client/stores/outline.js";

declare global
{
	// React reads this to know act() wraps every update.
	var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function row(id: string, parentId: string | null, priority: number, sourceId: string | null = null): NodeResponse
{
	return {
		id,
		parent_id: parentId,
		name: id,
		note: null,
		priority,
		data:
		{
			layoutMode: null,
		},
		completedAt: null,
		createdAt: 0,
		modifiedAt: 0,
		hasChildren: id === "t",
		hasUncompletedChildren: id === "t",
		isMirror: sourceId !== null,
		originalNodeId: sourceId,
	};
}

const b1 = row("b1", "refs", 0, "s1");
const b2 = row("b2", "refs", 1, "s2");

/** Target t's open Backlinks section: b1, then b2. */
const LISTS: [string | null, NodeResponse[]][] = [
	[null, [row("t", null, 0)]],
	["t", [row("c", "t", 0)]],
	["refs", [b1, b2]],
];
const BACKLINKS: BacklinksResponse =
{
	rootId: "refs",
	items: [
		{
			node: b1,
			sourceId: "s1",
			crumbs: [],
		},
		{
			node: b2,
			sourceId: "s2",
			crumbs: [],
		},
	],
};

let root: Root | undefined;
let writes: unknown[] = [];
let answerCreate: (() => void) | undefined;

async function settle(): Promise<void>
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

beforeEach(async () =>
{
	globalThis.IS_REACT_ACT_ENVIRONMENT = true;
	writes = [];
	vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
	{
		if (init?.method !== undefined && init.method !== "GET" && !input.endsWith("/nodes/view"))
		{
			const {id: _id, ...body} = (typeof init.body === "string" ? JSON.parse(init.body) : {}) as Record<
				string,
				unknown
			>;
			writes.push([init.method, input, body]);
		}
		if (init?.method === "POST" && input === "/api/v1/nodes")
		{
			// The create stays unanswered until the test ends, so the assertions see the optimistic row.
			return new Promise<Response>((resolve) =>
			{
				answerCreate = () =>
				{
					resolve(
						Response.json(
							{},
							{
								status: 404,
							},
						),
					);
				};
			});
		}
		return Promise.resolve(
			Response.json(
				{},
				{
					status: 404,
				},
			),
		);
	});
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
					staleTime: Number.POSITIVE_INFINITY,
				},
			},
		},
	);
	for (const [parentId, nodes] of LISTS)
	{
		queryClient.setQueryData(nodeKeys.children(parentId), nodes);
		for (const node of nodes)
		{
			queryClient.setQueryData(nodeKeys.detail(node.id), node);
		}
	}
	queryClient.setQueryData(nodeKeys.backlinks("t"), BACKLINKS);
	useOutlineStore.setState(useOutlineStore.getInitialState(), true);
	useOutlineStore.setState(
		{
			expandedIds: new Set(["t", "refs"]),
		},
	);
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() =>
	{
		root?.render(
			createElement(
				QueryClientProvider,
				{
					client: queryClient,
				},
				createElement(MemoryRouter, null, createElement(OutlineView)),
			),
		);
	});
	await settle();
});

afterEach(async () =>
{
	// Writes go out one at a time, so an unanswered create would hold up the next test's.
	answerCreate?.();
	answerCreate = undefined;
	await settle();
	act(() =>
	{
		root?.unmount();
	});
	root = undefined;
	document.body.replaceChildren();
	vi.unstubAllGlobals();
});

function press(key: string, keyCode: number): void
{
	act(() =>
	{
		document.activeElement?.dispatchEvent(
			new KeyboardEvent(
				"keydown",
				{
					key,
					// oxlint-disable-next-line typescript/no-deprecated -- the keymap reads `which`, which happy-dom fills from `keyCode`.
					keyCode,
					bubbles: true,
					cancelable: true,
				},
			),
		);
	});
}

function sectionRows(): (string | null)[]
{
	return [...document.querySelectorAll(".project.references > .children > .project")].map((project) =>
		project.getAttribute("projectid"),
	);
}

describe("keys in an open Backlinks section", () =>
{
	it.each([
		["a backlink row adds a row below it", "b1", 1, "b1", (id: string | null) => ["b1", id, "b2"]],
		["the label adds a row at the top", "refs", 0, null, (id: string | null) => [id, "b1", "b2"]],
	])("Enter at the end of %s and edits it", async (_label, editedId, index, afterId, rowsWith) =>
	{
		act(() =>
		{
			useOutlineStore.getState().resumeEditing(editedId, 2);
		});
		await settle();

		press("Enter", 13);
		await settle();

		const {editingId} = useOutlineStore.getState();
		expect(
			{
				rows: sectionRows(),
				focused: document.activeElement?.closest(".project")?.getAttribute("projectid"),
				writes: writes.filter((write) => Array.isArray(write) && write[1] === "/api/v1/nodes"),
			},
		).toStrictEqual(
			{
				rows: rowsWith(editingId),
				focused: editingId,
				writes: [
					[
						"POST",
						"/api/v1/nodes",
						{
							parent_id: "refs",
							index,
							after_id: afterId,
							name: "",
						},
					],
				],
			},
		);
	});

	it("Tab moves a backlink row under the row above it", async () =>
	{
		act(() =>
		{
			useOutlineStore.getState().resumeEditing("b2", 0);
		});
		await settle();

		press("Tab", 9);
		await settle();

		expect(writes.filter((write) => Array.isArray(write) && String(write[1]).endsWith("/move"))).toStrictEqual([
			[
				"POST",
				"/api/v1/nodes/b2/move",
				{
					parent_id: "b1",
					index: 0,
				},
			],
		]);
	});
});
