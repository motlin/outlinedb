import type {FlatRow} from "./item-selection.js";

/** Where `maintainFocus` found the remembered row: its parent and index among that parent's rendered children. */
export interface FocusPosition
{
	parentId: string | null;
	index: number;
}

/**
 * Upstream `WF.Focus.maintain` (`sw0`): once a command leaves nothing focused and no selection, the caret goes to the
 * end of the remembered row if it is still rendered, else the row now at its old index under the same parent, else the
 * previous sibling; with none of those, it stops when a pane is active, else falls back to the first row below the
 * header (upstream `bq2`: the zoom title when zoomed).
 */
export function caretAfterMaintain({
	rememberedId,
	before,
	rows,
	firstVisibleId,
	selectionActive,
	editorFocused,
	paneActive,
}: {
	rememberedId: string;
	before: FocusPosition;
	rows: readonly FlatRow[];
	firstVisibleId: string | null;
	selectionActive: boolean;
	editorFocused: boolean;
	paneActive: boolean;
}):
{
	id: string;
	offset: "end";
} | null
{
	if (selectionActive || editorFocused)
	{
		return null;
	}
	const siblings = rows.filter((row) => row.parentId === before.parentId);
	const id =
		rows.find((row) => row.id === rememberedId)?.id ??
		siblings[before.index]?.id ??
		siblings[before.index - 1]?.id ??
		(paneActive ? null : firstVisibleId);
	return id === null
		? null
		:
			{
				id,
				offset: "end",
			};
}

export interface FocusMaintainEnv
{
	/** The row whose caret is kept: the edited row, else the first selection entry in insertion order. */
	firstId: () => string | null;
	position: (id: string) => FocusPosition;
	rows: () => readonly FlatRow[];
	/** Upstream `bq2`: the first row whose top is below the header, which is the zoom title when zoomed. */
	firstVisibleId: () => string | null;
	/** Whether a side pane holds focus, where upstream gives up instead of using `firstVisibleId`. */
	paneActive: () => boolean;
	selectionActive: () => boolean;
	editorFocused: () => boolean;
	resume: (id: string) => void;
	/** Runs after the command's writes have settled into the cache and the store. */
	defer: (callback: () => void) => void;
}

/**
 * The first half of upstream `WF.Focus.maintain`: remember the focused row (else the first selected one) and its place
 * among its siblings now, and return the second half, which restores the caret once the command's writes settle.
 */
export function rememberFocus(env: FocusMaintainEnv): () => void
{
	const rememberedId = env.firstId();
	const before = rememberedId === null ? null : env.position(rememberedId);
	return () =>
	{
		if (rememberedId === null || before === null)
		{
			return;
		}
		env.defer(() =>
		{
			const caret = caretAfterMaintain(
				{
					rememberedId,
					before,
					rows: env.rows(),
					firstVisibleId: env.firstVisibleId(),
					selectionActive: env.selectionActive(),
					editorFocused: env.editorFocused(),
					paneActive: env.paneActive(),
				},
			);
			if (caret !== null)
			{
				env.resume(caret.id);
			}
		});
	};
}

/** Upstream `WF.Focus.maintain(fn)`: run `fn`, then restore the caret if it left nothing focused. */
export function maintainFocus(fn: () => void, env: FocusMaintainEnv): void
{
	const restore = rememberFocus(env);
	fn();
	restore();
}
