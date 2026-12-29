import {useQuery, useQueryClient} from "@tanstack/react-query";
import type {QueryClient} from "@tanstack/react-query";
import {useEffect} from "react";
import {afterNextPaint} from "../after-paint.js";
import {loadNextViews, loadOutlineView, outlineViewCached, outlineViewKey} from "../outline-view.js";
import type {OutlineViewShape} from "../outline-view.js";
import {scrollRowBudget} from "../render-window.js";
import {poppedScrollY} from "../scroll-restoration.js";
import {useOutlineStore} from "../stores/outline.js";
import {usePaneExpandedIds, usePaneId} from "../components/pane-context.js";
import {MAIN_PANE_ID, paneExpandedIds} from "../pane-ids.js";
import {cachedAncestors, readNode} from "../node-cache.js";
import {adoptViewExpansion, initialExpansionPending} from "./use-expansion-sync.js";
import {fetchOutlineView, prefetchZoomView} from "./use-nodes.js";

/**
 * The view pane `paneId` with `expandedIds` shows now: the row budget at the first scroll step (one 24-row step past the
 * fold), or at `scrollY` when Back/Forward will restore the view scrolled there.
 */
export function outlineViewShape(
	expandedIds: ReadonlySet<string>,
	showCompleted: boolean,
	scrollY = 0,
	paneId = MAIN_PANE_ID,
): OutlineViewShape
{
	return {
		expandedIds,
		showCompleted,
		budget: Math.round(
			scrollRowBudget(typeof window === "undefined" ? 0 : window.innerHeight, Math.max(1, scrollY)),
		),
		...(paneId === MAIN_PANE_ID
			? {}
			:
				{
					paneId,
				}),
	};
}

/**
 * The server expands the account's stored rows. While the page load's expansion GET is in flight, the main outline's
 * view adopts the expanded rows it reached instead of waiting on that GET, so the first view renders every level it
 * loaded.
 */
function viewQuery(queryClient: QueryClient, rootId: string | null, paneId: string, shape: () => OutlineViewShape)
{
	return {
		queryKey: outlineViewKey(rootId, paneId),
		// A failed load leaves each level to its own children query.
		queryFn: async () =>
		{
			const current = shape();
			const accountExpansion =
				initialExpansionPending() && current.expandedIds === useOutlineStore.getState().expandedIds
					? adoptViewExpansion
					: undefined;
			await loadOutlineView(queryClient, rootId, current, fetchOutlineView, accountExpansion).catch(
				ignoreFailure,
			);
			return true;
		},
		// Loaded once per visit: a later expand loads its own level, and leaving the view drops the entry, so the next
		// visit loads what the cache is missing then.
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 0,
	} as const;
}

function ignoreFailure(): void
{
}

/** Load the outline view under `rootId` (see `loadOutlineView`) through the query the outline waits on. */
export async function queryOutlineView(
	queryClient: QueryClient,
	rootId: string | null,
	shape: OutlineViewShape,
): Promise<void>
{
	await queryClient.query(viewQuery(queryClient, rootId, shape.paneId ?? MAIN_PANE_ID, () => shape));
}

/**
 * Whether the outline view under `rootId` is still loading in one request, for the outline to keep the previous view
 * on screen until the new one renders whole. Already cached, it is loaded from the first render.
 */
export function useOutlineViewPending(rootId: string | null): boolean
{
	const queryClient = useQueryClient();
	const paneId = usePaneId();
	const expandedIds = usePaneExpandedIds();
	const showCompleted = useOutlineStore((state) => state.showCompleted);
	const shape = outlineViewShape(expandedIds, showCompleted, poppedScrollY(rootId), paneId);
	const currentShape = () =>
	{
		const state = useOutlineStore.getState();
		return outlineViewShape(paneExpandedIds(state, paneId), state.showCompleted, poppedScrollY(rootId), paneId);
	};
	return useQuery(
		{
			...viewQuery(queryClient, rootId, paneId, currentShape),
			initialData: () => (outlineViewCached(queryClient, rootId, shape) ? true : undefined),
		},
	).isPending;
}

/** Once the view under `rootId` is `shown` and painted, load the views one zoom away from it (see `loadNextViews`). */
export function usePreloadNextViews(rootId: string | null, shown: boolean): void
{
	const queryClient = useQueryClient();
	const paneId = usePaneId();
	useEffect(() =>
	{
		if (!shown)
		{
			// oxlint-disable-next-line unicorn/no-useless-undefined -- consistent-return needs a value beside the cleanup return
			return undefined;
		}
		let left = false;
		const preload = async () =>
		{
			await afterNextPaint();
			if (!left)
			{
				const state = useOutlineStore.getState();
				await loadNextViews(
					queryClient,
					rootId,
					outlineViewShape(paneExpandedIds(state, paneId), state.showCompleted, 0, paneId),
					fetchOutlineView,
				);
			}
		};
		// A failed preload leaves each zoom to its own load, which reports its own failure.
		preload().catch(ignoreFailure);
		return () =>
		{
			left = true;
		};
	}, [paneId, queryClient, rootId, shown]);
}

/** The main outline's view zoomed into `target`, rows down to the scroll Back/Forward will restore there. */
function mainZoomShape(target: string | null): OutlineViewShape
{
	const state = useOutlineStore.getState();
	return outlineViewShape(paneExpandedIds(state, MAIN_PANE_ID), state.showCompleted, poppedScrollY(target));
}

/** Whether the cache holds everything the main outline renders zoomed into `target`: tree, title and breadcrumbs. */
export function mainZoomViewCached(queryClient: QueryClient, target: string | null): boolean
{
	const headerCached =
		target === null ||
		(readNode(queryClient, target) !== undefined && cachedAncestors(queryClient, target) !== undefined);
	return headerCached && outlineViewCached(queryClient, target, mainZoomShape(target));
}

/** Load everything the main outline renders zoomed into `target`, as a bullet click's zoom does; never rejects. */
export async function loadMainZoomView(queryClient: QueryClient, target: string | null): Promise<void>
{
	await Promise.all([
		target === null ? undefined : prefetchZoomView(queryClient, target),
		queryOutlineView(queryClient, target, mainZoomShape(target)),
	]);
}
