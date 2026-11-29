/**
 * Upstream's pane workspace width maths (`ch2`: `available`, `minimum`, `normalize`, `resolve`, `beginResize`,
 * `resizeDivider`, `finishResize`). Widths are pixels, listed in workspace order with the main pane first. Each pane
 * renders at `width: <px>; min-width: 400px`, and the workspace scrolls sideways once the widths outgrow it.
 */

/** Upstream `ch2.min`: no pane gets narrower than this. */
export const MIN_PANE_WIDTH = 400;

/** Upstream's `t.width < 530`: a pane narrower than this moves every header action with a menu row into its kebab. */
export const NARROW_PANE_WIDTH = 530;
/** Upstream `ch2.gutter`: the margin to the right of the workspace. */
export const PANE_GUTTER = 8;
/** Upstream `ch2.defaultWidth`: the width a new pane starts at. */
export const NEW_PANE_WIDTH = 600;

/** Upstream's pane `width` and `manuallyResized`: a pane the user resized keeps its width when the others refit. */
export interface PaneWidth
{
	width: number;
	manual: boolean;
}

/** Upstream `ch2.normalize`: a finite width floored at the minimum, else the minimum. */
export function paneWidth(width: unknown): number
{
	return typeof width === "number" && Number.isFinite(width) ? Math.max(MIN_PANE_WIDTH, width) : MIN_PANE_WIDTH;
}

/** Upstream `ch2.available`: the measured workspace width, else the window beside the left bar and the gutter. */
export function availablePaneWidth(workspaceWidth: number | null, innerWidth: number, leftOffset: number): number
{
	return workspaceWidth ?? Math.max(0, innerWidth - leftOffset - PANE_GUTTER);
}

/** Upstream `ch2.minimum`: 400 with two or more panes, else the whole workspace. */
export function minimumPaneWidth(paneCount: number, available: number): number
{
	return paneCount > 1 ? MIN_PANE_WIDTH : Math.max(MIN_PANE_WIDTH, available);
}

function totalWidth(widths: readonly PaneWidth[]): number
{
	return widths.reduce((total, pane) => total + pane.width, 0);
}

/**
 * Upstream `ch2.resolve`: the panes in `newIndexes` start at 600. When panes were added and the old ones already
 * overflow, or the manual widths plus 400 per resizable pane do, nothing else changes and the row scrolls. Otherwise,
 * when panes were added, `fitWorkspace` asks for a refit or the row leaves the workspace unfilled, the resizable panes
 * (the ones not resized by hand, or every pane in proportion when all were) split what the manual ones leave of
 * `available`, smallest first, each at or above the minimum.
 */
export function resolveWidths(
	panes: readonly PaneWidth[],
	newIndexes: readonly number[],
	available: number,
	fitWorkspace: boolean,
): PaneWidth[]
{
	const fresh = new Set(newIndexes);
	const next = panes.map((pane, index) =>
		fresh.has(index)
			?
				{
					width: paneWidth(NEW_PANE_WIDTH),
					manual: false,
				}
			:
				{
					...pane,
				},
	);
	if (next.length === 0)
	{
		return next;
	}
	const existingSum = totalWidth(next.filter((_pane, index) => !fresh.has(index)));
	const automatic = next.filter((pane) => !pane.manual);
	const proportional = automatic.length === 0;
	const resizable = proportional ? [...next] : automatic;
	const manualSum = totalWidth(next.filter((pane) => pane.manual));
	const added = fresh.size > 0;
	const overflows =
		Math.round(existingSum) > available ||
		manualSum + (proportional ? 0 : resizable.length * MIN_PANE_WIDTH) > available;
	if (added && overflows)
	{
		return next;
	}
	if (!(added || fitWorkspace || Math.round(totalWidth(next)) < available))
	{
		return next;
	}
	let remaining = proportional ? available : available - manualSum;
	let total = totalWidth(resizable);
	let count = resizable.length;
	for (const pane of resizable.toSorted((a, b) => a.width - b.width))
	{
		const width = paneWidth(proportional ? (remaining * pane.width) / total : remaining / count);
		remaining -= width;
		total -= pane.width;
		count--;
		pane.width = width;
	}
	return next;
}

/** A pane a divider resize refits, and its width when the resize began. */
export interface DividerNeighbour
{
	index: number;
	width: number;
}

/** What a divider resize remembers from its start (upstream `state.resize`). */
export interface DividerResize
{
	index: number;
	width: number;
	minWidth: number;
	/** The resizable panes to the right (for the last pane, to its left), narrowest first. */
	neighbours: DividerNeighbour[];
	neighboursWidth: number;
	/** `available` less every pane's width at the start; negative when the row overflows. */
	freeWidth: number;
	/** The neighbours may shrink (not just grow): the pane has a right neighbour and the row fit the workspace. */
	shrinkNeighbours: boolean;
	/** Every neighbour was resized by hand, so they share the free width in proportion to their widths. */
	proportional: boolean;
}

/**
 * Upstream `ch2.beginResize`; null for a pane that is not in the workspace. The neighbours are the panes after `index`,
 * or before it for the last pane, narrowed to the ones not resized by hand unless every one was.
 */
export function beginDividerResize(panes: readonly PaneWidth[], index: number, available: number): DividerResize | null
{
	const pane = panes[index];
	if (pane === undefined)
	{
		return null;
	}
	const indexes = panes.map((_pane, at) => at);
	const right = indexes.slice(index + 1);
	const candidates = right.length > 0 ? right : indexes.slice(0, index);
	const automatic = candidates.filter((at) => panes[at]?.manual !== true);
	const proportional = automatic.length === 0;
	const neighbours = (proportional ? candidates : automatic)
		.map((at) => (
		{
			index: at,
			width: panes[at]?.width ?? 0,
		}))
		.toSorted((a, b) => a.width - b.width);
	const total = totalWidth(panes);
	return {
		index,
		width: pane.width,
		minWidth: minimumPaneWidth(panes.length, available),
		neighbours,
		neighboursWidth: neighbours.reduce((sum, neighbour) => sum + neighbour.width, 0),
		freeWidth: available - total,
		shrinkNeighbours: right.length > 0 && !proportional && Math.round(total) <= available,
		proportional,
	};
}

/**
 * Upstream `ch2.resizeDivider`: the pane's width is its start width plus `delta`, at least its minimum. The free width
 * left over (floored at 0 unless the neighbours may shrink) is spread over the neighbours, narrowest first, equally or
 * in proportion when all were resized by hand, each at or above the minimum.
 */
export function resizedDivider(panes: readonly PaneWidth[], resize: DividerResize, delta: number): PaneWidth[]
{
	const next = panes.map((pane) => (
	{
		...pane,
	}));
	const pane = next[resize.index];
	if (!Number.isFinite(delta) || pane === undefined)
	{
		return next;
	}
	const width = Math.max(resize.minWidth, resize.width + delta);
	let total = resize.neighboursWidth;
	let count = resize.neighbours.length;
	let free = resize.freeWidth - (width - resize.width);
	if (!resize.shrinkNeighbours)
	{
		free = Math.max(0, free);
	}
	pane.width = width;
	for (const neighbour of resize.neighbours)
	{
		const target = next[neighbour.index];
		const share = resize.proportional ? (free * neighbour.width) / total : free / count;
		const resized = paneWidth(neighbour.width + share);
		if (target !== undefined)
		{
			target.width = resized;
		}
		free -= resized - neighbour.width;
		total -= neighbour.width;
		count--;
	}
	return next;
}

/**
 * Upstream `ch2.finishResize`: a commit marks the pane resized by hand when its width changed; a cancel restores the
 * start width of the pane and every neighbour.
 */
export function finishedDivider(panes: readonly PaneWidth[], resize: DividerResize, commit: boolean): PaneWidth[]
{
	const next = panes.map((pane) => (
	{
		...pane,
	}));
	const pane = next[resize.index];
	if (pane === undefined)
	{
		return next;
	}
	if (commit)
	{
		pane.manual ||= pane.width !== resize.width;
		return next;
	}
	pane.width = resize.width;
	for (const neighbour of resize.neighbours)
	{
		const target = next[neighbour.index];
		if (target !== undefined)
		{
			target.width = neighbour.width;
		}
	}
	return next;
}
