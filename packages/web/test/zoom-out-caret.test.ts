// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {act, createElement} from "react";
import {createRoot} from "react-dom/client";
import type {Root} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {MemoryRouter} from "react-router-dom";
import type {NodeResponse} from "../src/node-types.js";
import {nodeKeys} from "../src/client/node-cache.js";
import {StableNavigateProvider} from "../src/client/hooks/use-stable-navigate.js";
import {useOutlineStore} from "../src/client/stores/outline.js";

declare global
{
	var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const calls: [string, string | null][] = [];

vi.mock("../src/client/zoom-animation.js", () => (
{
	zoomAnimationEnabled: () => true,
	ZOOMING_CLASS: "item--zooming-in-progress",
	waitForZoomRow: async () =>
	{
	},
	runZoomAnimation: vi.fn<() => Promise<void>>(async () =>
	{
		calls.push(["animate", useOutlineStore.getState().editingId]);
		return Promise.resolve();
	}),
}));

const {useZoomTo} = await import("../src/client/hooks/use-zoom-to.js");

const ALICE = "4823cefa-5fc0-478c-88ac-aaaaaaaaaaaa";
const ZOOMING = "item--zooming-in-progress";
const BOB = "9a1f6c2e-0b7d-4e5a-8c3f-bbbbbbbbbbbb";
const CAROL = "1b2c3d4e-0b7d-4e5a-8c3f-cccccccccccc";

function row(id: string, parentId: string | null): NodeResponse
{
	return {
		id,
		parent_id: parentId,
		name: id,
		note: null,
		priority: 100,
		data:
		{
			layoutMode: null,
		},
		createdAt: null,
		modifiedAt: null,
		completedAt: null,
		hasChildren: true,
	};
}

let root: Root | undefined;
let unsubscribe: (() => void) | undefined;

beforeEach(() =>
{
	globalThis.IS_REACT_ACT_ENVIRONMENT = true;
	calls.length = 0;
	useOutlineStore.setState(useOutlineStore.getInitialState(), true);
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(callback, 0));
	vi.stubGlobal(
		"fetch",
		vi.fn(async () =>
			Promise.resolve(
				Response.json(
					{
						rootId: null,
						items: [],
						lists: [],
					},
				),
			),
		),
	);
});

afterEach(() =>
{
	vi.restoreAllMocks();
	unsubscribe?.();
	act(() =>
	{
		root?.unmount();
	});
	root = undefined;
	vi.unstubAllGlobals();
});

function seededClient(): QueryClient
{
	const queryClient = new QueryClient();
	queryClient.setQueryData(nodeKeys.children(null), [row(ALICE, null)]);
	queryClient.setQueryData(nodeKeys.children(ALICE), [row(BOB, ALICE)]);
	queryClient.setQueryData(nodeKeys.children(BOB), [row(CAROL, BOB)]);
	queryClient.setQueryData(nodeKeys.detail(ALICE), row(ALICE, null));
	queryClient.setQueryData(nodeKeys.detail(BOB), row(BOB, ALICE));
	return queryClient;
}

function renderZoomTo(queryClient: QueryClient): ReturnType<typeof useZoomTo>
{
	const probe:
	{
		zoomTo?: ReturnType<typeof useZoomTo>;
	} = {};
	function Probe()
	{
		probe.zoomTo = useZoomTo();
		return null;
	}
	root = createRoot(document.createElement("div"));
	act(() =>
	{
		root?.render(
			createElement(
				QueryClientProvider,
				{
					client: queryClient,
				},
				createElement(MemoryRouter, null, createElement(StableNavigateProvider, null, createElement(Probe))),
			),
		);
	});
	const {zoomTo} = probe;
	if (zoomTo === undefined)
	{
		throw new Error("Probe did not render");
	}
	return zoomTo;
}

describe("zoom out caret", () =>
{
	it("edits the zoomed-out-of row only after the zoom-out animation", async () =>
	{
		const queryClient = seededClient();
		useOutlineStore.setState(
			{
				zoomedNodeId: BOB,
				editingId: CAROL,
				editingCaretOffset: 0,
			},
		);
		unsubscribe = useOutlineStore.subscribe((state, previous) =>
		{
			if (state.editingId !== null && state.editingId !== previous.editingId)
			{
				calls.push(["edit", state.editingId]);
			}
		});
		const zoomTo = renderZoomTo(queryClient);

		await act(async () =>
		{
			await zoomTo(null, "last_selected");
		});

		expect(
			{
				calls,
				editingId: useOutlineStore.getState().editingId,
				offset: useOutlineStore.getState().editingCaretOffset,
			},
		).toStrictEqual(
			{
				calls: [
					["animate", null],
					["edit", BOB],
				],
				editingId: BOB,
				offset: 0,
			},
		);
	});

	it("drops the zooming class before zoom-in navigates, so no frame shows the new view with the class on", async () =>
	{
		const queryClient = seededClient();
		const timeline: [string | null, boolean][] = [];
		// Each distinct [view, class] state, as consecutive frames would show it.
		const record = () =>
		{
			const entry: [string | null, boolean] = [
				useOutlineStore.getState().zoomedNodeId,
				document.body.classList.contains(ZOOMING),
			];
			const last = timeline.at(-1);
			if (last?.[0] !== entry[0] || last[1] !== entry[1])
			{
				timeline.push(entry);
			}
		};
		const {classList} = document.body;
		const add = classList.add.bind(classList);
		const remove = classList.remove.bind(classList);
		vi.spyOn(classList, "add").mockImplementation((...tokens) =>
		{
			add(...tokens);
			record();
		});
		vi.spyOn(classList, "remove").mockImplementation((...tokens) =>
		{
			remove(...tokens);
			record();
		});
		unsubscribe = useOutlineStore.subscribe((state, previous) =>
		{
			if (state.zoomedNodeId !== previous.zoomedNodeId)
			{
				record();
			}
		});
		const zoomTo = renderZoomTo(queryClient);

		await act(async () =>
		{
			await zoomTo(ALICE, "first_child");
		});

		expect(
			{
				timeline,
				editingId: useOutlineStore.getState().editingId,
			},
		).toStrictEqual(
			{
				timeline: [
					[null, true],
					[null, false],
					[ALICE, false],
				],
				editingId: BOB,
			},
		);
	});
});
