import {createContext, useEffect, useRef, useState} from "react";
import {flushSync} from "react-dom";
import {useQueryClient} from "@tanstack/react-query";
import type {NodeResponse} from "../../node-types.js";
import {nodeKeys} from "../node-cache.js";
import type {SearchFilter} from "../search-filter.js";
import type {RowLimits} from "../render-window.js";
import
{
	minimalDocumentHeight,
	printRowBudget,
	renderedRowBudget,
	rowBudgetToShow,
	rowLimits,
	rowLimitsKey,
	scrollRowBudget,
	scrollStepTop,
} from "../render-window.js";
import {poppedScrollY} from "../scroll-restoration.js";
import {useOutlineStore} from "../stores/outline.js";
import {usePrinting} from "./use-printing.js";
import {MAIN_PANE_ID} from "../pane-ids.js";
import {paneScroller, paneScrollTop, usePaneExpandedIds, usePaneId} from "../components/pane-context.js";

/** The outline's per-parent row limits; null outside an `OutlineTree`, where `.children` render every row. */
export const RowLimitsContext = createContext<RowLimits | null>(null);

/** Every children query's hash starts so (TanStack hashes a key as its JSON). */
const CHILDREN_HASH_PREFIX = JSON.stringify(nodeKeys.children(null)).replace(/null\]$/u, "");

/** With no window (SSR, node tests) there is no viewport to fill: one 24-row step. Local adaptation. */
const NO_WINDOW_ROWS = 24;

/** The rows upstream's `$N4` budgets for pane `paneId` scrolled to `stepTop`: its scroller's height, or the window's. */
function scrollBudget(paneId: string, stepTop: number): number
{
	if (typeof window === "undefined")
	{
		return NO_WINDOW_ROWS;
	}
	const scrollerHeight = paneScroller(paneId)?.clientHeight ?? 0;
	const height = scrollerHeight > 0 ? scrollerHeight : window.innerHeight;
	return renderedRowBudget(scrollRowBudget(height, stepTop, minimalDocumentHeight()));
}

/** The 48px step of pane `paneId`'s current scroll. */
function currentStepTop(paneId: string): number
{
	return typeof window === "undefined" ? 0 : scrollStepTop(paneScrollTop(paneId));
}

/** An update moving the budget's view to the 48px step `stepTop`, keeping its identity when the step is unchanged. */
function withStepTop<
	T extends
	{
		stepTop: number;
	},
>(stepTop: number): (current: T) => T
{
	return (current) =>
		current.stepTop === stepTop
			? current
			:
				{
					...current,
					stepTop,
				};
}

/**
 * The row limits for the outline under `rootId`, recomputed as children load or change, plus the current budget.
 * Like upstream's `$N4`, the budget follows the scroll of the window (or the pane's scroller) both ways: a viewport of
 * minimal rows plus 24 rows per 576px scrolled, so scrolling back up unmounts rows again. While an item selection is
 * active it does not shrink (upstream `e52`). Editing a row past the budget (an arrow key off the last rendered row)
 * raises a floor to that row in the same render, until the next zoom or search result.
 * The limits keep their identity until some limit changes, so a cache write that moves no limit re-renders nothing.
 */
export function useRowLimits(
	rootId: string | null,
	search: SearchFilter | null,
):
{
	rowLimits: RowLimits;
	budgetRows: number;
}
{
	const queryClient = useQueryClient();
	const paneId = usePaneId();
	const expandedIds = usePaneExpandedIds();
	const showCompleted = useOutlineStore((state) => state.showCompleted);
	const animatingCompletionIds = useOutlineStore((state) => state.animatingCompletionIds);
	const selectionActive = useOutlineStore((state) => state.itemSelection.entries.length > 0);
	// Opening a pane moves the main outline's scroll from the window to its own scroller.
	const panesOpen = useOutlineStore((state) => state.panes.length > 0);
	const result = search?.result;
	const printing = usePrinting();

	// A view Back/Forward restores scrolled down mounts rows down to that scroll, so it lands on rows.
	const [view, setView] = useState(() => (
	{
		rootId,
		result,
		stepTop: scrollStepTop(poppedScrollY(rootId)),
		floor: 0,
	}));
	if (view.rootId !== rootId || view.result !== result)
	{
		setView(
			{
				rootId,
				result,
				stepTop: scrollStepTop(poppedScrollY(rootId)),
				floor: 0,
			},
		);
	}
	// Upstream re-reads the scroll after each render, then follows it from scroll events, flushed synchronously. Here
	// the re-read runs whenever the view state changes (a zoom, a search result, a step); skipping an unchanged step keeps this sync
	// update from replaying a zoom's transition render.
	useEffect(() =>
	{
		const stepTop = currentStepTop(paneId);
		if (stepTop !== view.stepTop)
		{
			// oxlint-disable-next-line react/set-state-in-effect -- the scroll Back/Forward or a zoom restores lands in the commit's layout effects
			setView(withStepTop(stepTop));
		}
	}, [paneId, view]);
	useEffect(() =>
	{
		const scroller = panesOpen || paneId !== MAIN_PANE_ID ? paneScroller(paneId) : null;
		const target: EventTarget = scroller ?? window;
		const onScroll = () =>
		{
			flushSync(() =>
			{
				setView(withStepTop(currentStepTop(paneId)));
			});
		};
		target.addEventListener("scroll", onScroll);
		return () =>
		{
			target.removeEventListener("scroll", onScroll);
		};
	}, [paneId, panesOpen]);

	const scrolled = scrollBudget(paneId, view.stepTop);
	const [held, setHeld] = useState(
		{
			selectionActive,
			rows: scrolled,
		},
	);
	const heldRows = selectionActive && held.selectionActive ? Math.max(held.rows, scrolled) : scrolled;
	if (held.selectionActive !== selectionActive || held.rows !== heldRows)
	{
		setHeld(
			{
				selectionActive,
				rows: heldRows,
			},
		);
	}
	const budgetRows = Math.max(heldRows, view.floor);

	const getChildren = (parentId: string | null) =>
		queryClient.getQueryData<NodeResponse[]>(nodeKeys.children(parentId));
	const rowView =
	{
		expandedIds,
		showCompleted,
		animatingCompletionIds,
		search,
	};
	const compute = (): RowLimits => rowLimits(getChildren, rootId, printRowBudget(budgetRows, printing), rowView);
	const budgetToShow = (targetId: string): number =>
		rowBudgetToShow(getChildren, rootId, budgetRows, rowView, targetId);
	const computed = compute();
	const [stable, setStable] = useState(computed);
	if (rowLimitsKey(stable) !== rowLimitsKey(computed))
	{
		setStable(computed);
	}

	const latestCompute = useRef(compute);
	const latestBudgetToShow = useRef(budgetToShow);
	useEffect(() =>
	{
		latestCompute.current = compute;
		latestBudgetToShow.current = budgetToShow;
	});
	useEffect(
		() =>
			useOutlineStore.subscribe(({editingId}, previous) =>
			{
				if (editingId === null || editingId === previous.editingId)
				{
					return;
				}
				const rows = latestBudgetToShow.current(editingId);
				setView((current) =>
					rows > current.floor
						?
							{
								...current,
								floor: rows,
							}
						: current,
				);
			}),
		[],
	);
	useEffect(
		() =>
			queryClient.getQueryCache().subscribe((event) =>
			{
				if (event.type !== "updated" || !event.query.queryHash.startsWith(CHILDREN_HASH_PREFIX))
				{
					return;
				}
				const next = latestCompute.current();
				setStable((current) => (rowLimitsKey(current) === rowLimitsKey(next) ? current : next));
			}),
		[queryClient],
	);

	return {
		rowLimits: stable,
		budgetRows,
	};
}
