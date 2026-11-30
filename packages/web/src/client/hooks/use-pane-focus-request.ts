import {useLayoutEffect} from "react";
import type {RefObject} from "react";
import {usePaneId} from "../components/pane-context.js";
import {paneFocusNodeId} from "../pane-focus.js";
import {useOutlineStore} from "../stores/outline.js";

/**
 * Act on the store's pane focus request (upstream's `focus.request`) from the pane's zoom root row: in the commit that
 * renders the requested zoom with its title, put the caret at offset 0 of the title (the first row at Home) and scroll the
 * pane into view. A pointer or focus activation makes no request, so it never steals the caret. A request whose zoom never
 * renders stays pending until a newer one replaces it.
 */
export function usePaneFocusRequest(
	rootRow: RefObject<HTMLElement | null>,
	/** The zoom the row shows; null at Home. */
	shownId: string | null,
	/** The editable title: null when there is none (Home, a references root), undefined while the root's node loads. */
	titleId: string | null | undefined,
): void
{
	const paneId = usePaneId();
	const request = useOutlineStore((state) =>
		state.paneFocusRequest?.paneId === paneId ? state.paneFocusRequest : null,
	);
	useLayoutEffect(() =>
	{
		const element = rootRow.current;
		// The pane is already this request's (the selector); wait for its zoom to show and, when zoomed, its title to load.
		if (request === null || element === null || request.zoomedId !== shownId || titleId === undefined)
		{
			return;
		}
		const store = useOutlineStore.getState();
		if (!store.takePaneFocusRequest(request))
		{
			return;
		}
		const nodeId = paneFocusNodeId(element, titleId ?? null);
		if (nodeId !== null)
		{
			store.resumeEditing(nodeId, 0);
		}
		if (request.reveal)
		{
			element.closest("[data-pane-id]")?.scrollIntoView(
				{
					block: "nearest",
					inline: "nearest",
				},
			);
		}
	}, [request, rootRow, shownId, titleId]);
}
