/** Upstream's `focus.request(paneId)`: where a pane focus request wants the caret, and whether to scroll the pane into view. */
export interface PaneFocusRequest
{
	paneId: string;
	/** The zoom the pane is about to show, null for Home: the request waits for that zoom root row to render. */
	zoomedId: string | null;
	/** Scroll the pane into view horizontally; upstream skips it after a close (`panes.closed`). */
	reveal: boolean;
}

/**
 * Upstream's `rj4` target: the zoom title when the root has an editable one, else the first row's content under the zoom
 * root row (Home, a read-only references root). Null when there is no row at all.
 */
export function paneFocusNodeId(rootRow: ParentNode, titleId: string | null): string | null
{
	return (
		titleId ??
		rootRow
			.querySelector(":scope .project[projectid] > .name > .content")
			?.closest(".project")
			?.getAttribute("projectid") ??
		null
	);
}
