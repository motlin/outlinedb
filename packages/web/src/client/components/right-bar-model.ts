export interface HotkeyRow
{
	name: string;
	command: string;
	modifier?: (text: string) => string;
}

const paneRange = (text: string): string => `${text}–8`;

/** Upstream's hotkeys panel rows, in upstream order. */
export const HOTKEY_ROWS: readonly HotkeyRow[] = [
	{
		name: "Zoom in",
		command: "zoom_in",
	},
	{
		name: "Zoom out",
		command: "zoom_out",
	},
	{
		name: "Zoom to Today",
		command: "navigate_to_today",
	},
	{
		name: "Expand",
		command: "expand",
	},
	{
		name: "Collapse",
		command: "collapse",
	},
	{
		name: "Indent",
		command: "indent",
	},
	{
		name: "Outdent",
		command: "outdent",
	},
	{
		name: "Move up",
		command: "move_up",
	},
	{
		name: "Move down",
		command: "move_down",
	},
	{
		name: "Focus next sibling",
		command: "focus_next_sibling",
	},
	{
		name: "Focus previous sibling",
		command: "focus_prev_sibling",
	},
	{
		name: "Complete",
		command: "complete",
	},
	{
		name: "Duplicate",
		command: "duplicate",
	},
	{
		name: "Export",
		command: "show_export",
	},
	{
		name: "Delete",
		command: "delete",
	},
	{
		name: "Search",
		command: "focus_or_unfocus_search",
	},
	{
		name: "Show/hide completed",
		command: "show_or_hide_completed",
	},
	{
		name: "Star page",
		command: "star_current_item",
	},
	{
		name: "Navigate home",
		command: "navigate_home",
	},
	{
		name: "Jump menu",
		command: "show_switcher",
	},
	{
		name: "Bold",
		command: "toggle_bold",
	},
	{
		name: "Italic",
		command: "toggle_italic",
	},
	{
		name: "Underline",
		command: "toggle_underline",
	},
	{
		name: "Strikethrough",
		command: "toggle_strikethrough",
	},
	{
		name: "Code",
		command: "toggle_code",
	},
	{
		name: "Toggle left sidebar",
		command: "toggle_leftbar",
	},
	{
		name: "Toggle this sidebar",
		command: "toggle_rightbar",
	},
	{
		name: "Open or focus pane 1–8",
		command: "focus_or_open_pane_1",
		modifier: paneRange,
	},
	{
		name: "Open in pane 1–8",
		command: "open_in_pane_1",
		modifier: paneRange,
	},
	{
		name: "New pane",
		command: "new_pane",
	},
	{
		name: "Close pane",
		command: "close_pane",
	},
	{
		name: "Copy mirror(s) to paste",
		command: "mirror",
	},
	{
		name: "Jump to previous sibling",
		command: "navigate_to_prev_item",
	},
	{
		name: "Jump to next sibling",
		command: "navigate_to_next_item",
	},
	{
		name: "Heading 1",
		command: "toggle_h1",
	},
	{
		name: "Heading 2",
		command: "toggle_h2",
	},
	{
		name: "Heading 3",
		command: "toggle_h3",
	},
	{
		name: "Paragraph",
		command: "toggle_paragraph",
	},
	{
		name: "Code Block",
		command: "toggle_code_block",
	},
	{
		name: "Quote",
		command: "toggle_quote_block",
	},
	{
		name: "Bullet",
		command: "toggle_bullet",
	},
	{
		name: "To do",
		command: "toggle_todo",
	},
	{
		name: "Number",
		command: "toggle_numbered",
	},
	{
		name: "Mark read",
		command: "mark_read",
	},
	{
		name: "Open/close AI Chat",
		command: "toggle_ai_chat",
	},
	{
		name: "Create AI Node",
		command: "toggle_ai_item",
	},
	{
		name: "Jump to previous unread",
		command: "previous_unread",
	},
	{
		name: "Jump to next unread",
		command: "next_unread",
	},
];

/** Upstream pads the body so page content clears the bar: 0 hidden, the 16px strip collapsed, the full width expanded. */
export function bodyPaddingRight({show, collapsed, width}: {show: boolean; collapsed: boolean; width: number}): number
{
	if (!show)
	{
		return 0;
	}
	return collapsed ? 16 : width;
}
