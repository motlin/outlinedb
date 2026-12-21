import {useCallback} from "react";
import {useQueryClient} from "@tanstack/react-query";
import type {QueryClient} from "@tanstack/react-query";
import {isMacPlatform} from "../editable-text-keys.js";
import {contentMouseDownAction, dragRangeAt, isCovered, pivotTo, toggleClick} from "../item-selection.js";
import {flushEditing, useOutlineStore} from "../stores/outline.js";
import {currentSelectionView, freshSelection} from "./use-selection-keymap.js";
import type {SelectionView} from "./use-selection-keymap.js";

const DRAGGING_CLASS = "item-selection--dragging";

/** Each outline row's bullet (an `a` on desktop, a `div` on a phone), in display order; the zoomed title and the Backlinks header are not rows. */
export const ROW_BULLET_SELECTOR = ".project:not(.root) > .name > .bullet[data-item-id]:not(.bullet--backlink-root)";

/** Commit the edited text, stop editing, and drop the caret, so an item selection or bullet drag owns the keyboard. */
export function leaveEditor(): void
{
	flushEditing();
	const active = document.activeElement;
	useOutlineStore.getState().stopEditing();
	globalThis.getSelection()?.removeAllRanges();
	if (active instanceof HTMLElement && active.isContentEditable)
	{
		active.blur();
	}
}

/** Swallow the click that a selecting press ends with, so the row's click-to-edit does not clear the selection. */
function suppressNextClick(): void
{
	const swallow = (event: MouseEvent) =>
	{
		event.preventDefault();
		event.stopPropagation();
		cancel();
	};
	const cancel = () =>
	{
		globalThis.removeEventListener("click", swallow, true);
		globalThis.removeEventListener("mousedown", cancel, true);
	};
	globalThis.addEventListener("click", swallow, true);
	globalThis.addEventListener("mousedown", cancel, true);
}

/** Where a drag may select: the start row's board column, else the whole outline. */
function dragScope(name: Element): Element
{
	const outline = name.closest(".page, .vertical-scrollable-container[data-full-width-boundary]") ?? document.body;
	const board = name.parentElement?.parentElement?.closest(".project.board");
	if (board === null || board === undefined)
	{
		return outline;
	}
	const columns = board.querySelector(":scope > .children")?.children ?? [];
	return [...columns].find((column) => column.contains(name)) ?? board;
}

interface DragRow
{
	id: string;
	parentId: string | null;
	top: number;
	height: number;
}

/** Each row's `.project` rect in display order, with its parent from the cached tree. */
function rowsIn(scope: Element, parentOf: (id: string) => string | null): DragRow[]
{
	return [...scope.querySelectorAll(ROW_BULLET_SELECTOR)].flatMap((bullet) =>
	{
		const id = bullet.getAttribute("data-item-id");
		const project = bullet.closest(".project");
		if (id === null || project === null)
		{
			return [];
		}
		const {top, height} = project.getBoundingClientRect();
		return [
			{
				id,
				parentId: parentOf(id),
				top,
				height,
			},
		];
	});
}

/**
 * Upstream's hide rule, verbatim. It loses to `.content ::selection`, so it never hides row text: what keeps the dragged text on the start row is that the row's `.content` is the editing host the native selection stays inside (see `lendEditingHost` and `clampExtentToHost`).
 */
export const HIDE_SELECTION_CSS =
	"\n    ::selection { background: transparent }\n    ::-moz-selection { background: transparent }\n  ";

let selectionStyle: HTMLStyleElement | null = null;

/** One module-level `<style>` whose text hides the native text selection while rows are selected. */
function setNativeSelectionHidden(hidden: boolean): void
{
	if (selectionStyle === null)
	{
		selectionStyle = document.createElement("style");
		document.head.append(selectionStyle);
	}
	selectionStyle.textContent = hidden ? HIDE_SELECTION_CSS : "";
}

/**
 * Make a resting row's full-width `.content` an editing host for one press, as upstream's rows always are, so Chrome keeps the drag's native selection inside the start row: press-to-end going down, start-to-press going up. The editing row already has a host (its span), and making its `.content` editable would blur the span and remount the row, so it gets a no-op.
 */
export function lendEditingHost(content: HTMLElement): () => void
{
	if (content.hasAttribute("contenteditable") || content.querySelector("[contenteditable]") !== null)
	{
		return keepEditingHost;
	}
	content.contentEditable = "true";
	return () =>
	{
		content.removeAttribute("contenteditable");
	};
}

function keepEditingHost(): void
{
}

/** The first and last text nodes inside `host`. */
function textBounds(host: Element): [Node, Node] | null
{
	const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
	const first = walker.nextNode();
	if (first === null)
	{
		return null;
	}
	let last = first;
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode())
	{
		last = node;
	}
	return [first, last];
}

/**
 * Pull a selection whose focus left `host` back to `host`'s text end (focus after it) or start (focus before it), as Chrome does for an editing host. For the editing row pressed past its text, where the press lands outside the span that is its host. Returns whether it changed the selection.
 */
export function clampExtentToHost(host: Element, selection: Selection): boolean
{
	const {anchorNode, anchorOffset, focusNode, focusOffset} = selection;
	if (focusNode === null || host.contains(focusNode))
	{
		return false;
	}
	const bounds = textBounds(host);
	if (bounds === null)
	{
		return false;
	}
	const [first, last] = bounds;
	const lastLength = last.nodeValue?.length ?? 0;
	const range = document.createRange();
	range.selectNodeContents(host);
	const after = range.comparePoint(focusNode, focusOffset) > 0;
	const anchorIn = anchorNode !== null && host.contains(anchorNode);
	selection.setBaseAndExtent(
		anchorIn ? anchorNode : after ? first : last,
		anchorIn ? anchorOffset : after ? 0 : lastLength,
		after ? last : first,
		after ? lastLength : 0,
	);
	return true;
}

/** Arm drag-select from `nodeId`'s `.name`: once the pointer leaves it, select every row between start and pointer. */
function armDragSelect(nodeId: string, name: Element, queryClient: QueryClient, restoreHost: () => void): void
{
	const startName = name.getBoundingClientRect();
	let dragging = false;
	let rows: DragRow[] = [];
	let startIndex = -1;
	let view: SelectionView | null = null;
	// The editing row remounts as RestingText once its span blurs, so look its `.content` up again on each change.
	const clampToEditingRow = () =>
	{
		const host = name.closest(".project")?.querySelector(":scope > .name > .content");
		const selection = document.getSelection();
		if (host != null && selection !== null)
		{
			clampExtentToHost(host, selection);
		}
	};
	const clampsEditingRow = restoreHost === keepEditingHost;

	const onMove = (event: MouseEvent) =>
	{
		if ((event.buttons & 1) === 0)
		{
			finish();
			return;
		}
		if (!dragging)
		{
			dragging = true;
			useOutlineStore.getState().clearItemSelection();
			document.body.classList.add(DRAGGING_CLASS);
			view = currentSelectionView(queryClient);
			const {tree} = view;
			rows = rowsIn(dragScope(name), (id) => tree.parentOf(id));
			startIndex = rows.findIndex((row) => row.id === nodeId);
		}
		if (view === null)
		{
			return;
		}
		const ids = dragRangeAt(rows, startIndex, startName, event.clientY);
		setNativeSelectionHidden(ids !== null);
		useOutlineStore.getState().setItemSelection(freshSelection(view, ids ?? []));
	};

	const finish = () =>
	{
		// First, so a dead-zone click reaches RestingText's click-to-edit on a row that is no longer editable.
		restoreHost();
		globalThis.removeEventListener("mousemove", onMove, true);
		globalThis.removeEventListener("mouseup", finish, true);
		if (clampsEditingRow)
		{
			document.removeEventListener("selectionchange", clampToEditingRow);
		}
		if (!dragging)
		{
			return;
		}
		document.body.classList.remove(DRAGGING_CLASS);
		setNativeSelectionHidden(false);
		// A wobble inside the dead zone selects nothing and stays a click, which puts the caret in the row.
		if (useOutlineStore.getState().itemSelection.entries.length > 0)
		{
			suppressNextClick();
			leaveEditor();
		}
	};

	globalThis.addEventListener("mousemove", onMove, true);
	globalThis.addEventListener("mouseup", finish, true);
	if (clampsEditingRow)
	{
		document.addEventListener("selectionchange", clampToEditingRow);
	}
}

/**
 * Upstream's mousedown on a row's `.content`: ⌘/⌥ toggles the row in the item selection, ⇧ selects from the pivot,
 * and a plain left press arms drag-select. Tags and links keep their own modifier clicks.
 */
export function useContentMouseDown(nodeId: string): (event: React.MouseEvent<HTMLElement>) => void
{
	const queryClient = useQueryClient();
	return useCallback(
		(event: React.MouseEvent<HTMLElement>) =>
		{
			const target = event.target instanceof Element ? event.target : null;
			const state = useOutlineStore.getState();
			const action = contentMouseDownAction(
				{
					button: event.button,
					metaKey: event.metaKey,
					ctrlKey: event.ctrlKey,
					altKey: event.altKey,
					shiftKey: event.shiftKey,
					onBullet: target?.closest(".bullet") != null,
					isEditingRow: state.editingId === nodeId,
				},
				isMacPlatform(),
			);
			if (action === null)
			{
				return;
			}
			if (action === "DRAG")
			{
				const name = event.currentTarget.closest(".name");
				if (name !== null)
				{
					// Before Chrome's default mousedown handling, which starts the native selection in this host.
					armDragSelect(nodeId, name, queryClient, lendEditingHost(event.currentTarget));
				}
				return;
			}
			if (target?.closest("a, .contentTag") != null)
			{
				return;
			}
			event.preventDefault();
			const view = currentSelectionView(queryClient);
			const fallback = state.editingId ?? state.lastEditedId;
			leaveEditor();
			const selection = useOutlineStore.getState().itemSelection;
			useOutlineStore
				.getState()
				.setItemSelection(
					action === "TOGGLE"
						? toggleClick(selection, view.tree, nodeId)
						: pivotTo(selection, view.tree, nodeId, fallback),
				);
			suppressNextClick();
		},
		[nodeId, queryClient],
	);
}

/** Whether the bullet's row is covered by the item selection. */
export function bulletInSelection(queryClient: QueryClient, id: string): boolean
{
	const {itemSelection} = useOutlineStore.getState();
	return itemSelection.entries.length > 0 && isCovered(itemSelection, currentSelectionView(queryClient).tree, id);
}

/** A bullet click on a selected row clears the selection instead of zooming; returns whether it did. */
export function clearSelectionFromBullet(queryClient: QueryClient, id: string): boolean
{
	if (!bulletInSelection(queryClient, id))
	{
		return false;
	}
	useOutlineStore.getState().clearItemSelection();
	return true;
}
