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

function sumExcept(widths: readonly number[], skip: number): number
{
	return widths.reduce((sum, width, index) => (index === skip ? sum : sum + width), 0);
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

/** What a divider resize remembers from its start (upstream `state.resize`): the pane and its right neighbour. */
export interface DividerResize
{
	index: number;
	width: number;
	rightWidth: number | null;
}

/** Upstream `ch2.beginResize`; null for a pane that is not in the workspace. */
export function beginDividerResize(widths: readonly number[], index: number): DividerResize | null
{
	const width = widths[index];
	if (width === undefined)
	{
		return null;
	}
	return {
		index,
		width,
		rightWidth: widths[index + 1] ?? null,
	};
}

/**
 * Upstream `ch2.resizeDivider`: the pane's width is its start width plus `delta`, at least its minimum. Growing
 * changes nothing else, so the workspace overflows; shrinking lets the right neighbour grow to keep the row filling it.
 */
export function resizedDivider(
	widths: readonly number[],
	resize: DividerResize,
	delta: number,
	available: number,
): number[]
{
	const current = widths[resize.index];
	if (!Number.isFinite(delta) || current === undefined)
	{
		return [...widths];
	}
	const width = Math.max(minimumPaneWidth(widths.length, available), resize.width + delta);
	const next = [...widths];
	next[resize.index] = width;
	const neighbour = widths[resize.index + 1];
	if (width - current > 0 || resize.rightWidth === null || neighbour === undefined)
	{
		return next;
	}
	next[resize.index + 1] = Math.max(neighbour, available - sumExcept(next, resize.index + 1));
	return next;
}

/** Upstream `finishResize(id, false)`: both start widths back. */
export function cancelledDivider(widths: readonly number[], resize: DividerResize): number[]
{
	const next = [...widths];
	next[resize.index] = resize.width;
	if (resize.rightWidth !== null)
	{
		next[resize.index + 1] = resize.rightWidth;
	}
	return next;
}
