import type {FaIconKey} from "./fa-icon-defs.js";
import type {SelectionToolbarAction} from "./selection-toolbar-model.js";

export interface MobileControl
{
	/** Upstream's command id. */
	id: string;
	icon: FaIconKey;
	label: string;
	/** A formatting action the editor holding the caret runs itself; any other button runs its command. */
	editorAction?: SelectionToolbarAction;
	/** Also offered while editing a code block. */
	inCodeBlock?: true;
}

/** Upstream's phone editing buttons in order, without the ones that have no local command: comment, take_photo and upload_file. */
export const MOBILE_CONTROLS: readonly MobileControl[] = [
	{
		id: "outdent",
		icon: "fal:arrow-left-to-line",
		label: "Outdent",
		inCodeBlock: true,
	},
	{
		id: "indent",
		icon: "fal:arrow-right-to-line",
		label: "Indent",
		inCodeBlock: true,
	},
	{
		id: "undo",
		icon: "fal:arrow-rotate-left",
		label: "Undo",
		inCodeBlock: true,
	},
	{
		id: "redo",
		icon: "fal:arrow-rotate-right",
		label: "Redo",
		inCodeBlock: true,
	},
	{
		id: "complete",
		icon: "fal:check",
		label: "Complete",
		inCodeBlock: true,
	},
	{
		id: "add_note",
		icon: "fal:pencil",
		label: "Add note",
		inCodeBlock: true,
	},
	{
		id: "insert_at_tag",
		icon: "fal:at",
		label: "Mention",
	},
	{
		id: "insert_hash_tag",
		icon: "fal:hashtag",
		label: "Tag",
	},
	{
		id: "toggle_bold",
		icon: "fal:bold",
		label: "Bold",
		editorAction: "bold",
	},
	{
		id: "toggle_italic",
		icon: "fal:italic",
		label: "Italic",
		editorAction: "italic",
	},
	{
		id: "toggle_underline",
		icon: "fal:underline",
		label: "Underline",
		editorAction: "underline",
	},
	{
		id: "toggle_strikethrough",
		icon: "fal:strikethrough",
		label: "Strikethrough",
		editorAction: "strikethrough",
	},
	{
		id: "toggle_code",
		icon: "fal:code",
		label: "Code",
		editorAction: "code-format",
	},
	{
		id: "show_color_popup",
		icon: "fal:font",
		label: "Color",
		editorAction: "show-palette",
	},
	{
		id: "add_date",
		icon: "fal:calendar-days",
		label: "Add date",
	},
	{
		id: "insert_inline_link",
		icon: "fal:brackets-square",
		label: "Link to a bullet",
	},
	{
		id: "insert_inline_mirror",
		icon: "fal:brackets-round",
		label: "Mirror a bullet",
	},
];

/** Pixels at the bottom of the layout viewport that the visual viewport does not show: the on-screen keyboard. */
export function keyboardInsetOf(
	innerHeight: number,
	viewport: Pick<VisualViewport, "height" | "offsetTop"> | null,
): number
{
	return viewport === null ? 0 : Math.max(0, Math.round(innerHeight - viewport.height - viewport.offsetTop));
}
