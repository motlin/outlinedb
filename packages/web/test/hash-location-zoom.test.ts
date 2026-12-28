// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {StrictMode, act, createElement} from "react";
import {createRoot} from "react-dom/client";
import type {Root} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {BrowserRouter, MemoryRouter} from "react-router-dom";
import type {NodeResponse} from "../src/node-types.js";
import {nodeKeys} from "../src/client/node-cache.js";
import {useHashLocationZoom} from "../src/client/hooks/use-hash-location-zoom.js";
import {useOutlineStore} from "../src/client/stores/outline.js";

declare global
{
	var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const ALICE = "4823cefa-5fc0-478c-88ac-aaaaaaaaaaaa";
const BOB = "9a1f6c2e-0b7d-4e5a-8c3f-bbbbbbbbbbbb";

function treeRow(id: string): NodeResponse
{
	return {
		id,
		parent_id: null,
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
	};
}

let root: Root | undefined;
let requests: string[] = [];

beforeEach(() =>
{
	globalThis.IS_REACT_ACT_ENVIRONMENT = true;
	useOutlineStore.setState(useOutlineStore.getInitialState(), true);
	requests = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) =>
		{
			requests.push(url);
			return Promise.resolve(
				new Response(
					"{}",
					{
						status: 404,
					},
				),
			);
		}),
	);
});

afterEach(() =>
{
	act(() =>
	{
		root?.unmount();
	});
	root = undefined;
	vi.unstubAllGlobals();
});

function mountAt(url: string): QueryClient
{
	const queryClient = new QueryClient();
	queryClient.setQueryData(nodeKeys.children(null), [treeRow(ALICE), treeRow(BOB)]);
	function Probe()
	{
		useHashLocationZoom();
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
				createElement(
					MemoryRouter,
					{
						initialEntries: [url],
					},
					createElement(Probe),
				),
			),
		);
	});
	return queryClient;
}

describe("useHashLocationZoom", () =>
{
	it("zooms to a short id any cached row carries without a lookup request", () =>
	{
		mountAt("/#/aaaaaaaaaaaa");
		expect(
			{
				zoomed: useOutlineStore.getState().zoomedNodeId,
				requests,
			},
		).toStrictEqual(
			{
				zoomed: ALICE,
				requests: [],
			},
		);
	});

	it("holds the URL's id as pending, and keeps it in a search's URL, until the lookup answers", async () =>
	{
		let answer: (response: Response) => void = () =>
		{
		};
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Promise<Response>((resolve) =>
					{
						answer = resolve;
					}),
			),
		);
		mountAt("/#/cccccccccccc");
		const pushed: string[] = [];
		const pendingZoomId = useOutlineStore.getState().pendingZoomId;
		useOutlineStore.getState().commitSearch("#exercise", (url) =>
		{
			pushed.push(url);
		});
		const id = "4823cefa-5fc0-478c-88ac-cccccccccccc";
		await act(async () =>
		{
			answer(
				Response.json(
					{
						node: treeRow(id),
					},
				),
			);
			await vi.waitFor(() =>
			{
				expect(useOutlineStore.getState().zoomedNodeId).toBe(id);
			});
		});

		expect(
			{
				pendingZoomId,
				pushed,
				resolved: useOutlineStore.getState().pendingZoomId,
			},
		).toStrictEqual(
			{
				pendingZoomId: "cccccccccccc",
				pushed: ["/#/cccccccccccc?q=%23exercise"],
				resolved: null,
			},
		);
	});

	it("zooms from the popstate event itself when the cache resolves the new hash and holds its view", () =>
	{
		const queryClient = mountAt("/#/aaaaaaaaaaaa");
		queryClient.setQueryData(nodeKeys.children(BOB), []);
		queryClient.setQueryData(
			nodeKeys.backlinks(BOB),
			{
				rootId: BOB,
				items: [],
			},
		);
		globalThis.location.hash = "#/bbbbbbbbbbbb";
		const zoomed: (string | null)[] = [];
		// Read inside the event, before React renders anything for it.
		globalThis.addEventListener("popstate", () =>
		{
			zoomed.push(useOutlineStore.getState().zoomedNodeId);
		});
		act(() =>
		{
			globalThis.dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(
			{
				zoomed,
				requests,
			},
		).toStrictEqual(
			{
				zoomed: [BOB],
				requests: [],
			},
		);
	});

	it("pushes / once when the hash becomes a bare #, leaving no # in the URL", () =>
	{
		globalThis.history.replaceState(null, "", "/#/aaaaaaaaaaaa");
		const queryClient = new QueryClient();
		queryClient.setQueryData(nodeKeys.children(null), [treeRow(ALICE), treeRow(BOB)]);
		function Probe()
		{
			useHashLocationZoom();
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
					createElement(BrowserRouter, null, createElement(Probe)),
				),
			);
		});
		const pushes: string[] = [];
		const realPush = globalThis.history.pushState.bind(globalThis.history);
		const pushState = vi.spyOn(globalThis.history, "pushState").mockImplementation((data, unused, url) =>
		{
			pushes.push(String(url));
			realPush(data, unused, url);
		});
		act(() =>
		{
			globalThis.location.hash = "#";
			// happy-dom does not fire the popstate a browser fires for a hash change.
			globalThis.dispatchEvent(new PopStateEvent("popstate"));
		});
		pushState.mockRestore();
		expect(
			{
				pushes,
				href: globalThis.location.href,
				zoomed: useOutlineStore.getState().zoomedNodeId,
			},
		).toStrictEqual(
			{
				pushes: ["/"],
				href: `${globalThis.location.origin}/`,
				zoomed: null,
			},
		);
	});

	it.each([
		{
			url: `/#/${ALICE}?flag&present=1`,
			grew: 1,
			hash: "#/aaaaaaaaaaaa?flag&present=1",
		},
		{
			url: "/#/aaaaaaaaaaaa?flag",
			grew: 0,
			hash: "#/aaaaaaaaaaaa?flag",
		},
	])("keeps every fragment and pushes the canonical URL at most once under StrictMode: $url", ({url, grew, hash}) =>
	{
		globalThis.history.replaceState(null, "", url);
		const before = globalThis.history.length;
		const queryClient = new QueryClient();
		queryClient.setQueryData(nodeKeys.children(null), [treeRow(ALICE), treeRow(BOB)]);
		function Probe()
		{
			useHashLocationZoom();
			return null;
		}
		root = createRoot(document.createElement("div"));
		act(() =>
		{
			root?.render(
				createElement(
					StrictMode,
					null,
					createElement(
						QueryClientProvider,
						{
							client: queryClient,
						},
						createElement(BrowserRouter, null, createElement(Probe)),
					),
				),
			);
		});
		expect(
			{
				grew: globalThis.history.length - before,
				hash: globalThis.location.hash,
			},
		).toStrictEqual(
			{
				grew,
				hash,
			},
		);
	});
});
