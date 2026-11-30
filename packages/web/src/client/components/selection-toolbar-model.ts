import {normalizeLayoutMode} from "../layout-types.js";
import type {InlineAttr} from "../rich-text.js";
import type {FaIconKey} from "./fa-icon-defs.js";

export type SelectionToolbarAction =
	| "h1"
	| "h2"
	| "h3"
	| "p"
	| "bold"
	| "underline"
	| "italic"
	| "strikethrough"
	| "code-format"
	| "link"
	| "latest-color"
	| "show-palette";

export interface SelectionToolbarButton
{
	key: SelectionToolbarAction;
	icon: FaIconKey;
	iconClassName: string;
	tooltip: string | undefined;
	/** The row layout mode that marks a type button active. */
	layoutMode?: string;
	/** The inline attribute that marks a format button active when it touches the selection. */
	attr?: InlineAttr;
}

/** Upstream's label/shortcut separator: space, four nbsp, space. */
const GAP = "      ";

/** Upstream's toolbar buttons in order; the first four (types) are hidden in a note. */
export const selectionToolbarButtons: readonly SelectionToolbarButton[] = [
	{
		key: "h1",
		icon: "far:h1",
		iconClassName: "h1",
		tooltip: `Heading 1${GAP}⌥⌘1`,
		layoutMode: "h1",
	},
	{
		key: "h2",
		icon: "far:h2",
		iconClassName: "h2",
		tooltip: `Heading 2${GAP}⌥⌘2`,
		layoutMode: "h2",
	},
	{
		key: "h3",
		icon: "far:h3",
		iconClassName: "h3",
		tooltip: `Heading 3${GAP}⌥⌘3`,
		layoutMode: "h3",
	},
	{
		key: "p",
		icon: "far:paragraph",
		iconClassName: "paragraph",
		tooltip: `Paragraph${GAP}⌥⌘4`,
		layoutMode: "p",
	},
	{
		key: "bold",
		icon: "far:bold",
		iconClassName: "",
		tooltip: `Bold${GAP}⌘B`,
		attr: "b",
	},
	{
		key: "underline",
		icon: "far:underline",
		iconClassName: "",
		tooltip: `Underline${GAP}⌘U`,
		attr: "u",
	},
	{
		key: "italic",
		icon: "far:italic",
		iconClassName: "",
		tooltip: `Italic${GAP}⌘I`,
		attr: "i",
	},
	{
		key: "strikethrough",
		icon: "far:strikethrough",
		iconClassName: "",
		tooltip: `Strikethrough${GAP}⇧⌘X`,
		attr: "s",
	},
	{
		key: "code-format",
		icon: "far:code",
		iconClassName: "code",
		tooltip: "Inline Code    ⇧⌘C",
		attr: "code",
	},
	{
		key: "link",
		icon: "far:link",
		iconClassName: "",
		tooltip: `Link${GAP}⌘K`,
	},
	{
		key: "latest-color",
		icon: "far:font",
		iconClassName: "",
		tooltip: `Text color${GAP}⇧⌘H`,
	},
	{
		key: "show-palette",
		icon: "far:chevron-down",
		iconClassName: "show-palette",
		tooltip: undefined,
	},
];

const TYPE_BUTTON_COUNT = 4;

/** Layout modes whose rows show no toolbar (upstream's `item.ui.context-menu.code-block` and `gui-divider` middlewares). */
const SUPPRESSING_LAYOUTS: ReadonlySet<string> = new Set(["code-block", "divider"]);

/** The buttons upstream shows for a selection in this row: none in code-block/divider rows, no type buttons in a note. */
export function selectionToolbarButtonsFor({
	inNote,
	layoutMode,
}: {
	inNote: boolean;
	layoutMode: string | null | undefined;
}): readonly SelectionToolbarButton[]
{
	const normalized = normalizeLayoutMode(layoutMode);
	if (normalized !== null && SUPPRESSING_LAYOUTS.has(normalized))
	{
		return [];
	}
	return inNote ? selectionToolbarButtons.slice(TYPE_BUTTON_COUNT) : selectionToolbarButtons;
}
