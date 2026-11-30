import type {QueryClient} from "@tanstack/react-query";
import {currentSelectionView} from "./hooks/use-selection-keymap.js";
import type {FocusMaintainEnv} from "./focus-maintain.js";
import {MAIN_PANE_ID} from "./pane-ids.js";
import {useOutlineStore} from "./stores/outline.js";

/** Upstream `bq2`: the first rendered row (not the Home root) whose top is below the 50px header. */
function firstVisibleId(): string | null
{
	for (const project of document.querySelectorAll<HTMLElement>(".project[projectid]"))
	{
		if (project.getBoundingClientRect().top > 50)
		{
			return project.getAttribute("projectid");
		}
	}
	return null;
}

/** `maintainFocus` over the live outline store and query cache. */
export function liveFocusEnv(queryClient: QueryClient): FocusMaintainEnv
{
	return {
		firstId: () =>
		{
			const {editingId, itemSelection} = useOutlineStore.getState();
			return editingId ?? itemSelection.entries[0]?.id ?? null;
		},
		position: (id) =>
		{
			const rows = currentSelectionView(queryClient).rows;
			const parentId = rows.find((row) => row.id === id)?.parentId ?? null;
			return {
				parentId,
				index: rows.filter((row) => row.parentId === parentId).findIndex((row) => row.id === id),
			};
		},
		rows: () => currentSelectionView(queryClient).rows,
		firstVisibleId,
		paneActive: () =>
		{
			const {panes, activePaneId} = useOutlineStore.getState();
			return panes.length > 0 && activePaneId !== MAIN_PANE_ID;
		},
		selectionActive: () => useOutlineStore.getState().itemSelection.entries.length > 0,
		editorFocused: () => useOutlineStore.getState().editingId !== null,
		resume: (id) =>
		{
			useOutlineStore.getState().resumeEditing(id, Number.MAX_SAFE_INTEGER);
		},
		defer: (callback) =>
		{
			setTimeout(callback, 0);
		},
	};
}
