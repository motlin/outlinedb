import type {MirrorInstance} from "../../mirror-path.js";
import {useQueryClient} from "@tanstack/react-query";
import type {QueryClient} from "@tanstack/react-query";
import {useCallback} from "react";
import {useStableNavigate} from "./use-stable-navigate.js";
import {caretTextOffset, editorElement} from "../caret-dom.js";
import {goToNode, planZoomFocus, zoomSteps} from "../navigation.js";
import type {ZoomFocus, ZoomStep} from "../navigation.js";
import {nodeKeys, readNode, seedResolvedId} from "../node-cache.js";
import {MAIN_PANE_ID, findPane} from "../pane-ids.js";
import {activePaneView, activeZoomedId, useOutlineStore} from "../stores/outline.js";
import type {NavigateFn} from "../stores/outline.js";
import {sortByPriority} from "../tree-position.js";
import {isPotentiallyVisible} from "../tree-ops.js";
import {ZOOMING_CLASS, runZoomAnimation, waitForZoomRow, zoomAnimationEnabled} from "../zoom-animation.js";
import {fetchChildren, prefetchZoomView} from "./use-nodes.js";
import {outlineViewShape, queryOutlineView} from "./use-outline-view.js";
import {afterNextPaint} from "../after-paint.js";
import {showZoom} from "../show-zoom.js";
import {scrollPaneToTop} from "../components/pane-context.js";

/**
 * Upstream `zoomTo(target, focus)`: commit the edited text, navigate, then edit the row `planZoomFocus` picks and,
 * for `first_child`, scroll the outline to the top. `targetId` is the node to zoom into (null for home); it is
 * ignored by `last_selected`, which zooms out of the zoomed node. Zooming never changes expansion.
 *
 * While an open pane is active it zooms that pane instead of navigating, scrolling the pane's own scroller, without
 * the zoom animation (which finds rows document-wide).
 */
export function useZoomTo(): (
	targetId: string | null,
	focus: ZoomFocus,
	instance?: MirrorInstance | null,
) => Promise<void>
{
	const navigate = useStableNavigate();
	const queryClient = useQueryClient();
	return useCallback(
		async (targetId: string | null, focus: ZoomFocus, instance: MirrorInstance | null = null) =>
			zoomTo(queryClient, navigate, targetId, focus, instance),
		[queryClient, navigate],
	);
}

/** `useZoomTo`'s zoom, for callers outside React that already hold the query client and a router push. */
export async function zoomTo(
	queryClient: QueryClient,
	navigate: NavigateFn,
	targetId: string | null,
	focus: ZoomFocus,
	instance: MirrorInstance | null = null,
): Promise<void>
{
	const state = useOutlineStore.getState();
	const {editingId, showCompleted, animatingCompletionIds, resumeEditing, stopEditing, zoomPane} = state;
	const zoomedNodeId = activeZoomedId(state);
	const paneId = findPane(state.panes, state.activePaneId)?.id ?? null;
	const editor = editingId === null ? null : editorElement(editingId);
	const previousOffset = editor ? caretTextOffset(editor) : 0;
	const parentOfZoomed = zoomedNodeId === null ? null : (readNode(queryClient, zoomedNodeId)?.parent_id ?? null);
	const zoomingInto = focus === "first_child" && targetId !== zoomedNodeId;
	// Load the new view's title, breadcrumbs and Backlinks alongside its children and during the zoom animation, so
	// the swap renders all of it in one commit.
	const viewTarget = focus === "first_child" ? targetId : parentOfZoomed;
	const viewLoaded =
		viewTarget === null || viewTarget === zoomedNodeId ? undefined : prefetchZoomView(queryClient, viewTarget);
	// The new view's whole expanded tree loads in one request, so its rows land in the swap instead of a level at a time.
	const treeLoaded =
		viewTarget === zoomedNodeId
			? undefined
			: queryOutlineView(
					queryClient,
					viewTarget,
					outlineViewShape(activePaneView().expandedIds, showCompleted, 0, state.activePaneId),
				);
	if (zoomingInto)
	{
		await treeLoaded;
	}
	const children = zoomingInto
		? await queryClient.query(
				{
					queryKey: nodeKeys.children(targetId),
					queryFn: async () => fetchChildren(targetId),
					staleTime: "static",
				},
			)
		: undefined;
	const firstChild = sortByPriority(children ?? []).find((node) =>
		isPotentiallyVisible(node, showCompleted, animatingCompletionIds),
	);
	const plan = planZoomFocus(
		focus,
		{
			zoomedId: zoomedNodeId,
			targetId,
			firstChildId: firstChild?.id ?? null,
			parentOfZoomed,
			previousEditingId: editingId,
			previousOffset,
		},
	);
	if (plan === null)
	{
		return;
	}
	editor?.blur();
	const destination = focus === "first_child" ? targetId : parentOfZoomed;
	// Upstream `isOut`: the zoomed node is a descendant of the destination. Bullet zooms only reach rows below the
	// zoomed node, so zooming out is `last_selected` or zooming home from a node.
	const isOut = focus === "last_selected" || (destination === null && zoomedNodeId !== null);
	const movingId = isOut ? zoomedNodeId : targetId;
	const isBoard = (id: string | null) => id !== null && readNode(queryClient, id)?.data.layoutMode === "board";
	const animate =
		paneId === null && movingId !== null && zoomAnimationEnabled(isBoard(zoomedNodeId) || isBoard(destination));
	const runStep = async (step: ZoomStep): Promise<void> =>
	{
		switch (step)
		{
			case "class-on":
				document.body.classList.add(ZOOMING_CLASS);
				return;
			case "class-off":
				document.body.classList.remove(ZOOMING_CLASS);
				return;
			// `animate` already requires a moving row; the closure just loses that narrowing.
			case "animate-in":
				if (movingId !== null)
				{
					await runZoomAnimation(false, movingId);
				}
				return;
			case "animate-out":
				if (movingId !== null)
				{
					await waitForZoomRow(movingId);
					await runZoomAnimation(true, movingId);
				}
				return;
			case "navigate":
				await Promise.all([viewLoaded, treeLoaded]);
				// The new view paints first; focusing its edited row inside that frame would force a style and layout
				// pass of the whole outline before the paint. After it, style and layout are clean and the focus costs
				// next to nothing.
				stopEditing();
				showZoom(
					destination,
					plan.scrollTop,
					{
						paneId,
						zoomPane,
						goToNode: (id) =>
						{
							if (id !== null)
							{
								seedResolvedId(queryClient, id);
							}
							goToNode(
								navigate,
								id,
								null,
								false,
								focus === "first_child" && id === targetId ? instance : null,
							);
						},
						scrollToTop: (scrolledPaneId) =>
						{
							scrollPaneToTop(scrolledPaneId ?? MAIN_PANE_ID);
						},
					},
				);
				return;
			case "focus":
			{
				const {editId, offset} = plan;
				if (editId === null)
				{
					return;
				}
				await afterNextPaint();
				const after = useOutlineStore.getState();
				if (after.editingId === null && activeZoomedId(after) === destination)
				{
					resumeEditing(editId, offset);
				}
				return;
			}
		}
	};
	try
	{
		for (const step of zoomSteps(
			{
				animate,
				isOut,
				hasEdit: plan.editId !== null,
			},
		))
		{
			await runStep(step);
		}
	}
	finally
	{
		// An exception can skip "class-off"; never leave the class on.
		if (animate)
		{
			document.body.classList.remove(ZOOMING_CLASS);
		}
	}
}
