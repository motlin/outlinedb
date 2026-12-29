import {useEffect, useRef} from "react";
import type {SelectionToolbarAction} from "./components/selection-toolbar-model.js";

type EditorAction = (action: SelectionToolbarAction) => void;

let current: EditorAction | undefined;

/** Run a formatting action in the name or note editor that has the caret; does nothing when none does. */
export function runEditorAction(action: SelectionToolbarAction): void
{
	current?.(action);
}

/** While `active`, this editor is the one {@link runEditorAction} reaches. */
export function useActiveEditor(active: boolean, action: EditorAction): void
{
	const latest = useRef(action);
	useEffect(() =>
	{
		latest.current = action;
	});
	useEffect(() =>
	{
		if (!active)
		{
			// oxlint-disable-next-line unicorn/no-useless-undefined -- consistent-return needs a value beside the cleanup return
			return undefined;
		}
		const run: EditorAction = (name) =>
		{
			latest.current(name);
		};
		current = run;
		return () =>
		{
			if (current === run)
			{
				current = undefined;
			}
		};
	}, [active]);
}
