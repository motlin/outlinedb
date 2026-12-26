// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import type {Root} from "react-dom/client";
import type {NodeResponse} from "../src/node-types.js";
import {act, createElement} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {MemoryRouter} from "react-router-dom";
import {OutlineView} from "../src/client/app.js";
import {selectionTextOffsets} from "../src/client/caret-dom.js";
import {emptySelection, selectIds} from "../src/client/item-selection.js";
import {nodeKeys} from "../src/client/node-cache.js";
import {useOutlineStore} from "../src/client/stores/outline.js";
import {answeringBatches} from "./helpers/answer-batch.js";

declare global
{
	// React reads this to know act() wraps every update.
	var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function row(id: string, parentId: string | null, priority: number, layoutMode: string | null = null): NodeResponse
{
	return {
		id,
		parent_id: parentId,
		name: id,
		note: null,
		priority,
		data:
		{
			layoutMode,
		},
		completedAt: null,
		createdAt: 0,
		modifiedAt: 0,
		hasChildren: id.length === 1,
		hasUncompletedChildren: id.length === 1,
	};
}

/** Table t: header row h and body row a, two cells each. */
const LISTS: [string | null, NodeResponse[]][] = [
	[null, [row("t", null, 0, "table")]],
	["t", [row("h", "t", 0), row("a", "t", 1)]],
	["h", [row("h0", "h", 0), row("h1", "h", 1)]],
	["a", [row("a0", "a", 0), row("a1", "a", 1)]],
];

let root: Root | undefined;
let writes: string[] = [];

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
			writes.push(`${init.method} ${input}`);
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
	useOutlineStore.setState(useOutlineStore.getInitialState(), true);
	useOutlineStore.setState(
		{
			expandedIds: new Set(["t", "h", "a"]),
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

afterEach(() =>
{
	act(() =>
	{
		root?.unmount();
	});
	root = undefined;
	document.body.replaceChildren();
	vi.unstubAllGlobals();
});

describe("Tab in a table cell", () =>
{
	it.each([
		["Tab to the next cell", "a0", false, "a1", 0],
		["Shift+Tab to the end of the previous cell", "a1", true, "a0", 2],
		["Tab in the last cell", "a1", false, "a1", 0],
		["Shift+Tab in the first cell", "h0", true, "h0", 0],
	])("%s moves only the caret, never a cell", async (_label, from, shiftKey, editingId, offset) =>
	{
		act(() =>
		{
			useOutlineStore.getState().resumeEditing(from, 0);
		});
		await settle();

		act(() =>
		{
			document.activeElement?.dispatchEvent(
				new KeyboardEvent(
					"keydown",
					{
						key: "Tab",
						// oxlint-disable-next-line typescript/no-deprecated -- the keymap reads `which`, which happy-dom fills from `keyCode`.
						keyCode: 9,
						shiftKey,
						bubbles: true,
						cancelable: true,
					},
				),
			);
		});
		await settle();

		const content = document.activeElement;
		expect(
			{
				writes,
				editingId: useOutlineStore.getState().editingId,
				text: content?.textContent,
				offset: content instanceof HTMLElement ? selectionTextOffsets(content).start : null,
			},
		).toStrictEqual(
			{
				writes: [],
				editingId,
				text: editingId,
				offset,
			},
		);
	});
});

describe("Backspace on selected table cells", () =>
{
	it("clears each cell in place, so the columns do not shift", async () =>
	{
		const tree =
		{
			zoomRootId: "home",
			parentOf: (id: string) =>
				id === "home" ? null : (LISTS.find(([, nodes]) => nodes.some((node) => node.id === id))?.[0] ?? "home"),
			visibleOrder: ["home", "t", "h", "h0", "h1", "a", "a0", "a1"],
			nextPotentiallyVisibleSiblingOf: () => null,
			previousPotentiallyVisibleSiblingOf: () => null,
		};
		act(() =>
		{
			useOutlineStore.getState().setItemSelection(selectIds(emptySelection(), tree, ["h0", "a0"]));
		});
		await settle();
		const deleted: string[] = [];
		const created: unknown[] = [];
		vi.stubGlobal(
			"fetch",
			answeringBatches(async (input: string, init?: RequestInit) =>
			{
				if (init?.method === "DELETE")
				{
					deleted.push(input);
				}
				if (init?.method === "POST" && input === "/api/v1/nodes" && typeof init.body === "string")
				{
					const {parent_id: parentId, name, index} = JSON.parse(init.body) as Record<string, unknown>;
					created.push([parentId, name, index]);
				}
				return Promise.resolve(Response.json({}));
			}),
		);

		act(() =>
		{
			globalThis.dispatchEvent(
				new KeyboardEvent(
					"keydown",
					{
						key: "Backspace",
						// oxlint-disable-next-line typescript/no-deprecated -- the keymap reads `which`, which happy-dom fills from `keyCode`.
						keyCode: 8,
						bubbles: true,
						cancelable: true,
					},
				),
			);
		});
		await settle();

		expect(
			{
				deleted,
				created,
			},
		).toStrictEqual(
			{
				deleted: ["/api/v1/nodes/a0", "/api/v1/nodes/h0"],
				created: [
					["a", "", 0],
					["h", "", 0],
				],
			},
		);
	});
});
