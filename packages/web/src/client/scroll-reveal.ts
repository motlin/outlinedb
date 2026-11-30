/**
 * Upstream `WF.VirtualScrolling.scrollTo`: the scroll position that puts the middle of a row in the middle of the
 * viewport, clamped to the scrollable range. `rowTop` is the row's viewport-relative top.
 */
export function centeredScrollTop({
	rowTop,
	rowHeight,
	scrollY,
	viewportHeight,
	maxScroll,
}: {
	rowTop: number;
	rowHeight: number;
	scrollY: number;
	viewportHeight: number;
	maxScroll: number;
}): number
{
	const target = scrollY + rowTop + rowHeight / 2 - viewportHeight / 2;
	return Math.min(Math.max(target, 0), maxScroll);
}

interface Scrollable
{
	scrollHeight: number;
	clientHeight: number;
}

/**
 * The row's pane scroller when it actually scrolls, as upstream reveals within the nearest
 * `.vertical-scrollable-container`; null means the window scrolls instead (no panes open).
 */
export function scrollingPane<T extends Scrollable>(element: {closest: (selector: string) => T | null}): T | null
{
	const pane = element.closest(".vertical-scrollable-container");
	return pane !== null && pane.scrollHeight > pane.clientHeight ? pane : null;
}

/** Scroll the page, or the row's own pane when it scrolls, so `element` sits in the middle of the view. */
export function scrollToCenter(element: HTMLElement): void
{
	const rect = element.getBoundingClientRect();
	const scroller = scrollingPane<HTMLElement>(element);
	if (scroller !== null)
	{
		const box = scroller.getBoundingClientRect();
		scroller.scrollTop = centeredScrollTop(
			{
				rowTop: rect.top - box.top,
				rowHeight: rect.height,
				scrollY: scroller.scrollTop,
				viewportHeight: scroller.clientHeight,
				maxScroll: scroller.scrollHeight - scroller.clientHeight,
			},
		);
		return;
	}
	const viewportHeight = globalThis.innerHeight;
	globalThis.scrollTo(
		{
			top: centeredScrollTop(
				{
					rowTop: rect.top,
					rowHeight: rect.height,
					scrollY: globalThis.scrollY,
					viewportHeight,
					maxScroll: Math.max(document.documentElement.scrollHeight - viewportHeight, 0),
				},
			),
		},
	);
}
