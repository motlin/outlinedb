import type {NodeResponse} from "../node-types.js";
import {isPotentiallyVisible} from "./tree-ops.js";
import {sortByPriority} from "./tree-position.js";
import type {SearchFilter} from "./search-filter.js";
import type {MirrorInstance} from "../mirror-path.js";
import {childInstance, expansionId, instanceKey, isCyclical} from "../mirror-path.js";
import {isSearchExpanded, searchShowsCompleted, searchShowsNode} from "./search-filter.js";

/**
 * Row windowing, after upstream `WF.VirtualScrolling.useMaxToRender` / `useScrollableItem`: one row budget for the
 * whole outline, spent depth-first in document order, so a tree with thousands of visible rows (a broad search, a
 * deeply expanded page) mounts, and on Back unmounts, a bounded number of them. Upstream's budget is a viewport of
 * minimal-height rows plus 24 rows per 576px scrolled, read from the scroll position both ways.
 */
const MINIMAL_ROW_HEIGHT = 24;
const ROW_STEP = 24;
/** Upstream rounds the scroll position up to a 48px step before deriving the budget from it. */
const SCROLL_STEP = 48;

/**
 * Upstream `WF.VirtualScrolling.minimalDocumentHeight()`: the body's `--font-minimal-document-height`, or 24px.
 */
export function minimalDocumentHeight(): number
{
	if (typeof document === "undefined")
	{
		return MINIMAL_ROW_HEIGHT;
	}
	// oxlint-disable-next-line unicorn/prefer-number-coercion -- like upstream, a "24px" value reads as 24, where Number() gives NaN
	const value = Number.parseInt(
		getComputedStyle(document.body).getPropertyValue("--font-minimal-document-height"),
		10,
	);
	return value || MINIMAL_ROW_HEIGHT;
}

/** The scroll position rounded up to upstream's 48px step; the budget changes only when this does. */
export function scrollStepTop(scrollTop: number): number
{
	return Math.ceil(scrollTop / SCROLL_STEP) * SCROLL_STEP;
}

/**
 * Upstream's unrounded budget `w`: a viewport of minimal-height rows plus a 24-row step for each screenful of
 * minimal rows (576px at 24px) the stepped scroll position has reached.
 */
export function scrollRowBudget(viewportHeight: number, scrollTop: number, minimal = MINIMAL_ROW_HEIGHT): number
{
	return viewportHeight / minimal + ROW_STEP * Math.ceil(scrollStepTop(scrollTop) / (minimal * ROW_STEP));
}

/** Upstream `e52`'s `Math.round`: 37.5 renders 38 rows, 34.17 renders 34. */
export function renderedRowBudget(budget: number): number
{
	return Math.round(budget);
}

/** Upstream's `appState.printing ? Infinity : maxToRender`: a print renders every row. */
export function printRowBudget(rows: number, printing: boolean): number
{
	return printing ? Number.POSITIVE_INFINITY : rows;
}

/** What decides which rows the outline shows: expansion and completion, or the search while one is applied. */
export interface RowView
{
	expandedIds: ReadonlySet<string>;
	showCompleted: boolean;
	animatingCompletionIds: ReadonlySet<string>;
	search: SearchFilter | null;
}

/** Whether `node` renders as a row: completion visibility, then the search filter when one is applied. */
function rendersRow(
	node: NodeResponse,
	showCompleted: boolean,
	animatingCompletionIds: ReadonlySet<string>,
	search: SearchFilter | null,
): boolean
{
	return (
		isPotentiallyVisible(node, searchShowsCompleted(showCompleted, search), animatingCompletionIds) &&
		(search === null || searchShowsNode(node, search))
	);
}

/**
 * The ids of `nodes` a sibling-focus command can reach, in priority order: the rows that render, so a search that hides
 * a sibling (or completion that hides one) never gets the caret.
 */
export function focusableSiblingIds(
	nodes: readonly NodeResponse[] | undefined,
	view:
	{
		showCompleted: boolean;
		animatingCompletionIds: ReadonlySet<string>;
		search: SearchFilter | null;
	},
): string[]
{
	return sortByPriority([...(nodes ?? [])])
		.filter((node) => rendersRow(node, view.showCompleted, view.animatingCompletionIds, view.search))
		.map((node) => node.id);
}

/**
 * Whether `node` renders as a row in `instance`: as `rendersRow`, but a cyclical mirror instance is never a search
 * match (upstream `isSearchable` is false for it), so a search leaves it out.
 */
export function rendersInstanceRow(
	node: NodeResponse,
	instance: MirrorInstance | null,
	showCompleted: boolean,
	animatingCompletionIds: ReadonlySet<string>,
	search: SearchFilter | null,
): boolean
{
	return (
		rendersRow(node, showCompleted, animatingCompletionIds, search) &&
		(search === null || !isCyclical(node, instance))
	);
}

/**
 * Whether `node`'s children render in `instance`: the search's expansion during a search, else the row's own expansion,
 * which is per mirror instance (a row inside a mirror is collapsed until that instance is expanded).
 */
export function rendersInstanceChildren(
	node: NodeResponse,
	instance: MirrorInstance | null,
	expandedIds: ReadonlySet<string>,
	search: SearchFilter | null,
): boolean
{
	return search === null ? expandedIds.has(expansionId(node.id, instance)) : isSearchExpanded(node.id, search);
}

export interface RowLimits
{
	/** How many of each loaded, rendered parent's visible children render. */
	limits: ReadonlyMap<string | null, number>;
	/** The budget left after every loaded row, for a parent whose children have not loaded yet. */
	remaining: number;
	/**
	 * The loaded visible rows past the budget, which do not render (upstream `yp1`/`BC4` count every visible row); 0
	 * for the print budget.
	 */
	hiddenRows: number;
}

/**
 * Spends `budget` rows depth-first over the loaded tree under `rootId`, filtering rows as `OutlineChildren` does. The
 * walk goes on past the budget to count every visible row, but only rows within the budget raise a parent's limit.
 */
export function rowLimits(
	getChildren: (parentId: string | null) => NodeResponse[] | undefined,
	rootId: string | null,
	budget: number,
	{expandedIds, showCompleted, animatingCompletionIds, search}: RowView,
): RowLimits
{
	const limits = new Map<string | null, number>();
	let visible = 0;
	const visit = (parentId: string | null, instance: MirrorInstance | null, inBudget: boolean) =>
	{
		const children = getChildren(parentId);
		if (children === undefined)
		{
			return;
		}
		let count = 0;
		for (const node of children)
		{
			if (!rendersInstanceRow(node, instance, showCompleted, animatingCompletionIds, search))
			{
				continue;
			}
			const rowInBudget = visible < budget;
			visible += 1;
			if (rowInBudget)
			{
				count += 1;
			}
			if (rendersInstanceChildren(node, instance, expandedIds, search))
			{
				visit(node.id, childInstance(node, instance), rowInBudget);
			}
		}
		if (inBudget)
		{
			limits.set(instanceKey(parentId, instance), count);
		}
	};
	visit(rootId, null, true);
	const used = Math.min(visible, budget);
	return {
		limits,
		remaining: budget - used,
		hiddenRows: Math.max(0, visible - budget),
	};
}

/**
 * The parents whose children the view under `rootId` renders within `budget` rows, in document order (the root first),
 * filtering rows as `rowLimits` does; undefined when one of them has not loaded its children yet.
 */
export function viewParentIds(
	getChildren: (parentId: string | null) => NodeResponse[] | undefined,
	rootId: string | null,
	budget: number,
	{expandedIds, showCompleted, animatingCompletionIds, search}: RowView,
): (string | null)[] | undefined
{
	const parentIds: (string | null)[] = [];
	let used = 0;
	const visit = (parentId: string | null, instance: MirrorInstance | null): boolean =>
	{
		parentIds.push(parentId);
		const children = getChildren(parentId);
		if (children === undefined)
		{
			return false;
		}
		for (const node of children)
		{
			if (used >= budget)
			{
				return true;
			}
			if (!rendersInstanceRow(node, instance, showCompleted, animatingCompletionIds, search))
			{
				continue;
			}
			used += 1;
			if (
				rendersInstanceChildren(node, instance, expandedIds, search) &&
				!visit(node.id, childInstance(node, instance))
			)
			{
				return false;
			}
		}
		return true;
	};
	return visit(rootId, null) ? parentIds : undefined;
}

/**
 * The budget that renders `targetId`'s row: `budget` grown a step at a time until it reaches the row's place in
 * document order, or `budget` itself when the row already renders or does not show at all. Arrow keys move the caret
 * through cached rows, not mounted ones, so a move past the last mounted row grows the budget instead of waiting for
 * a scroll to reach it.
 */
export function rowBudgetToShow(
	getChildren: (parentId: string | null) => NodeResponse[] | undefined,
	rootId: string | null,
	budget: number,
	{expandedIds, showCompleted, animatingCompletionIds, search}: RowView,
	targetId: string,
): number
{
	let position = 0;
	const find = (parentId: string | null, instance: MirrorInstance | null): boolean =>
	{
		for (const node of getChildren(parentId) ?? [])
		{
			if (!rendersInstanceRow(node, instance, showCompleted, animatingCompletionIds, search))
			{
				continue;
			}
			position += 1;
			if (
				node.id === targetId ||
				(rendersInstanceChildren(node, instance, expandedIds, search) &&
					find(node.id, childInstance(node, instance)))
			)
			{
				return true;
			}
		}
		return false;
	};
	if (!find(rootId, null) || position <= budget)
	{
		return budget;
	}
	return budget + Math.ceil((position - budget) / ROW_STEP) * ROW_STEP;
}

/**
 * The rows the parent may render: its share when loaded, else whatever budget is left. `key` is `instanceKey`, so a
 * parent shown at several places inside mirrors has a share for each.
 */
export function rowLimit(limits: RowLimits, key: string | null): number
{
	return limits.limits.get(key) ?? limits.remaining;
}

/** A value that changes exactly when some parent's limit, the remaining budget or the hidden row count does. */
export function rowLimitsKey({limits, remaining, hiddenRows}: RowLimits): string
{
	return `${remaining}|${hiddenRows}|${[...limits].map(([id, limit]) => `${id}:${limit}`).join(",")}`;
}
