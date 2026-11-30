// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {act, createElement, useEffect} from "react";
import {createRoot} from "react-dom/client";
import type {Root} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {MemoryRouter, useLocation, useNavigate} from "react-router-dom";
import {RESOLVED_ID_STALE_TIME, nodeKeys} from "../src/client/node-cache.js";
import {useHashLocationZoom} from "../src/client/hooks/use-hash-location-zoom.js";
import {usePaneUrlSync} from "../src/client/hooks/use-pane-url-sync.js";
import {encodeWorkspace} from "../src/client/pane-url.js";
import {useOutlineStore} from "../src/client/stores/outline.js";

declare global
{
	var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const CCC = "4823cefa-5fc0-478c-88ac-cccccccccccc";
const UNKNOWN_FULL = "00000000-0000-4000-8000-000000000000";

let root: Root | undefined;
let requests: string[] = [];

/** Lets React commit between polls until the condition holds, instead of guessing how long the lookups take. */
async function settle(done: () => boolean): Promise<void>
{
	await vi.waitFor(async () =>
	{
		await act(async () =>
		{
			await new Promise<void>((resolve) =>
			{
				setTimeout(resolve, 0);
			});
		});
		if (!done())
		{
			throw new Error("not settled");
		}
	});
}

function nodeBody(id: string): string
{
	return JSON.stringify(
		{
			node:
			{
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
			},
		},
	);
}

beforeEach(() =>
{
	globalThis.IS_REACT_ACT_ENVIRONMENT = true;
	useOutlineStore.setState(useOutlineStore.getInitialState(), true);
	requests = [];
	let lookups = 0;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) =>
		{
			requests.push(url);
			if (url === "/api/v1/expansion")
			{
				return Promise.resolve(
					new Response(
						null,
						{
							status: 204,
						},
					),
				);
			}
			if (url === "/api/v1/nodes/cccccccccccc")
			{
				lookups += 1;
				return Promise.resolve(
					lookups === 1
						? new Response(
								"{}",
								{
									status: 404,
								},
							)
						: new Response(
								nodeBody(CCC),
								{
									status: 200,
								},
							),
				);
			}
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

describe("RESOLVED_ID_STALE_TIME", () =>
{
	it("refetches a null resolution and keeps a string one", async () =>
	{
		const queryClient = new QueryClient();
		const queryFn = vi.fn<() => Promise<string>>(async () => Promise.resolve(CCC));
		queryClient.setQueryData(nodeKeys.resolvedId("cccccccccccc"), null);
		const refetched = await queryClient.query(
			{
				queryKey: nodeKeys.resolvedId("cccccccccccc"),
				queryFn,
				staleTime: RESOLVED_ID_STALE_TIME,
			},
		);
		const kept = await queryClient.query(
			{
				queryKey: nodeKeys.resolvedId("cccccccccccc"),
				queryFn,
				staleTime: RESOLVED_ID_STALE_TIME,
			},
		);
		expect(
			{
				refetched,
				kept,
				calls: queryFn.mock.calls.length,
			},
		).toStrictEqual(
			{
				refetched: CCC,
				kept: CCC,
				calls: 1,
			},
		);
	});
});

interface Probed
{
	seen: string[];
	go: (url: string) => void;
}

/** Mounts `hook` at `url`, recording each location the router commits; `go` navigates in-app. */
function mountProbe(url: string, hook: () => void, queryClient = new QueryClient()): Probed
{
	const probed: Probed =
	{
		seen: [],
		go: () =>
		{
		},
	};
	function Probe()
	{
		hook();
		const location = useLocation();
		const navigate = useNavigate();
		useEffect(() =>
		{
			probed.go = (to) => void navigate(to);
		}, [navigate]);
		useEffect(() =>
		{
			probed.seen.push(location.pathname + location.hash);
		}, [location]);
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
	return probed;
}

describe("useHashLocationZoom with a 404 that later resolves", () =>
{
	it("re-resolves on the next navigation without bouncing to Home", async () =>
	{
		const probed = mountProbe("/#/cccccccccccc", useHashLocationZoom);
		await settle(() => probed.seen.length >= 2);
		const first =
		{
			zoomed: useOutlineStore.getState().zoomedNodeId,
			seen: [...probed.seen],
		};
		act(() =>
		{
			probed.go("/#/cccccccccccc");
		});
		await settle(() => probed.seen.length >= 3 && useOutlineStore.getState().zoomedNodeId === CCC);
		expect(
			{
				first,
				zoomed: useOutlineStore.getState().zoomedNodeId,
				seen: probed.seen,
				lookups: requests.filter((url) => url === "/api/v1/nodes/cccccccccccc").length,
			},
		).toStrictEqual(
			{
				first:
				{
					zoomed: null,
					seen: ["/#/cccccccccccc", "/"],
				},
				zoomed: CCC,
				seen: ["/#/cccccccccccc", "/", "/#/cccccccccccc"],
				lookups: 2,
			},
		);
	});

	it("pushes / straight from an unknown full uuid, like upstream WF.Id.resolve", async () =>
	{
		// The store never zooms to the missing node on the way to Home.
		const zooms: (string | null)[] = [];
		const unsubscribe = useOutlineStore.subscribe((state, previous) =>
		{
			if (state.zoomedNodeId !== previous.zoomedNodeId)
			{
				zooms.push(state.zoomedNodeId);
			}
		});
		const probed = mountProbe(`/#/${UNKNOWN_FULL}`, useHashLocationZoom);
		await settle(() => probed.seen.length >= 2);
		unsubscribe();
		expect(
			{
				seen: probed.seen,
				zooms,
				requests,
			},
		).toStrictEqual(
			{
				seen: [`/#/${UNKNOWN_FULL}`, "/"],
				zooms: [],
				requests: [`/api/v1/nodes/${UNKNOWN_FULL}`],
			},
		);
	});
});

describe("usePaneUrlSync with a stale null pane resolution", () =>
{
	it("keeps the panes while the refetch is pending, then opens the pane on the resolved id", async () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(nodeKeys.resolvedId("cccccccccccc"), null);
		const lookup:
		{
			resolve: (id: string | null) => void;
		} =
		{
			resolve: () =>
			{
			},
		};
		const resolveId = async () =>
			new Promise<string | null>((resolve) =>
			{
				lookup.resolve = resolve;
			});
		const fragment = encodeWorkspace(
			{
				mainPaneId: "AAAAAAAAAAA",
				panes: [
					{
						paneId: "BBBBBBBBBBB",
						location: "cccccccccccc",
					},
				],
			},
		);
		const url = `/#?panes=${encodeURIComponent(fragment ?? "")}`;
		const probed = mountProbe(
			url,
			() =>
			{
				usePaneUrlSync(resolveId);
			},
			queryClient,
		);
		await settle(() => true);
		const pending =
		{
			seen: [...probed.seen],
			panes: useOutlineStore.getState().panes.length,
		};
		await act(async () =>
		{
			lookup.resolve(CCC);
			await Promise.resolve();
		});
		await settle(() => useOutlineStore.getState().panes.length === 1);
		expect(
			{
				pending,
				zoomed: useOutlineStore.getState().panes.map((pane) => pane.zoomedId),
			},
		).toStrictEqual(
			{
				pending:
				{
					seen: [url],
					panes: 0,
				},
				zoomed: [CCC],
			},
		);
	});
});
