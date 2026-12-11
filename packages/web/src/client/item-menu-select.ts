import type {ItemMenuActions} from "./components/node-context-menu.js";
import type {ItemMenuKey} from "./item-menu-model.js";

/**
 * The item menu's row handlers. Every row closes the menu, like upstream's, returning false so
 * MenuItem does not keep it open; submenu rows open through `openSubmenu` instead.
 */
export function itemMenuSelectHandlers(
	actions: ItemMenuActions,
	onClose: () => void,
): Partial<Record<ItemMenuKey, () => boolean>>
{
	/** Runs the action, then closes the menu (returning false so MenuItem does not keep it open). */
	const thenClose = (run: () => void) => (): boolean =>
	{
		run();
		onClose();
		return false;
	};
	/** Closes the menu first, for actions that move focus or open another surface. */
	const closeThen = (run: () => void) => (): boolean =>
	{
		onClose();
		run();
		return false;
	};
	return {
		open_in_pane: closeThen(actions.onOpenInPane),
		complete: thenClose(actions.onComplete),
		add_note: closeThen(actions.onAddNote),
		add_date: closeThen(actions.onAddDate),
		present_it: closeThen(actions.onPresent),
		move_to: closeThen(actions.onMoveTo),
		mirror_to: closeThen(actions.onMirrorTo),
		mirror: closeThen(actions.onMirror),
		detach_mirror: thenClose(actions.onDetachMirror),
		duplicate: thenClose(actions.onDuplicate),
		duplicate_table_column: thenClose(() =>
		{
			actions.onDuplicateColumn?.();
		}),
		delete_table_column: thenClose(() =>
		{
			actions.onDeleteColumn?.();
		}),
		show_export: closeThen(actions.onExport),
		copy_link: thenClose(actions.onCopyLink),
		make_template: thenClose(actions.onMakeTemplate),
		delete: thenClose(actions.onDelete),
		expand_all: thenClose(actions.onExpandAll),
		collapse_all: thenClose(actions.onCollapseAll),
		sort_children_asc: thenClose(() =>
		{
			actions.onSort("asc");
		}),
		sort_children_desc: thenClose(() =>
		{
			actions.onSort("desc");
		}),
	};
}
