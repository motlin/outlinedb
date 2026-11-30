export interface Crumb
{
	id: string;
	isRoot: boolean;
	name?: string | null;
	/** `YYYYMMDD` when the node is a 📆 Calendar day node; the Friendly day prefix applies only then. */
	dayDateId?: number | null;
	layoutMode?: string | null;
	/** The live attachment's MIME type, which picks the file icon. */
	fileType?: string | null;
}

interface CrumbClickEvent
{
	altKey: boolean;
	ctrlKey: boolean;
	metaKey: boolean;
	shiftKey: boolean;
	button: number;
	preventDefault: () => void;
	stopPropagation: () => void;
}

interface CrumbClickState
{
	current: boolean;
	/** A search is committed (`?q=` in the URL). */
	searchActive: boolean;
}

interface CrumbClickDeps
{
	navigateToNode: (nodeId: string | null) => void;
	cancelSearch: () => void;
	/** Leave the search without its own URL push, since the crumb navigation drops `?q=`. */
	leaveSearch: () => void;
	scrollToTop: () => void;
	focusWindow: () => void;
}

/**
 * Plain clicks focus the window, exit any committed search, navigate in-app and scroll to the top, pushing one history
 * entry so a single Back returns to the search; modified and middle clicks fall through to the anchor's href. The root
 * Home is only clickable during a search, which it exits.
 */
export function handleCrumbClick(
	event: CrumbClickEvent,
	crumb: Crumb,
	{current, searchActive}: CrumbClickState,
	{navigateToNode, cancelSearch, leaveSearch, scrollToTop, focusWindow}: CrumbClickDeps,
): void
{
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1)
	{
		return;
	}
	event.preventDefault();
	const rootDuringSearch = crumb.isRoot && current;
	if (rootDuringSearch)
	{
		event.stopPropagation();
	}
	focusWindow();
	if (!rootDuringSearch)
	{
		if (searchActive)
		{
			leaveSearch();
		}
		navigateToNode(crumb.isRoot ? null : crumb.id);
	}
	else if (searchActive)
	{
		cancelSearch();
	}
	scrollToTop();
}

/** Upstream crumbs never take focus on mousedown, so the editor keeps its caret until navigation. */
export function preventCrumbMouseDown(event: {preventDefault: () => void}): void
{
	event.preventDefault();
}
