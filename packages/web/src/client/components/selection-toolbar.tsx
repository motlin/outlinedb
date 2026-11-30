import type {MouseEvent} from "react";
import {createPortal} from "react-dom";
import type {InlineAttr} from "../rich-text.js";
import {FaIcon} from "./fa-icons.js";
import {Flyout} from "./flyout/flyout.js";
import {normalizeLayoutMode} from "../layout-types.js";
import {IconButton} from "./icon-button.js";
import {selectionToolbarButtonsFor} from "./selection-toolbar-model.js";
import type {SelectionToolbarAction, SelectionToolbarButton} from "./selection-toolbar-model.js";

/** Upstream places the menu center 55px right of the selection center and 52px above its top, unclamped. */
const X_SHIFT = 55;
const Y_SHIFT = -52;

/** Upstream's safe-area portal host around popup flyouts. */
const HOST_STYLE =
{
	overflow: "hidden",
	marginTop: "var(--safe-area-inset-top)",
	marginBottom: "var(--safe-area-inset-bottom)",
} as const;

export interface SelectionToolbarProps
{
	/** The selection's bounding rect in page coordinates. */
	rect:
	{
		x: number;
		y: number;
		width: number;
	};
	/** The selection is in a note: the type buttons are hidden. */
	inNote: boolean;
	/** Inline attributes touching the selection. */
	activeAttrs: ReadonlySet<InlineAttr>;
	/** The row's layout mode, or null for bullets. */
	layoutMode: string | null | undefined;
	/** The last text color class used, shown on the font button. */
	lastColorClass?: string;
	/** A text color or highlight touches the selection: the font button is active. */
	colorActive?: boolean;
	onAction: (action: SelectionToolbarAction) => void;
}

function isActive(button: SelectionToolbarButton, props: SelectionToolbarProps): boolean
{
	if (button.layoutMode !== undefined)
	{
		return normalizeLayoutMode(props.layoutMode) === button.layoutMode;
	}
	if (button.key === "latest-color")
	{
		return props.colorActive === true;
	}
	return button.attr !== undefined && props.activeAttrs.has(button.attr);
}

function iconClassName(button: SelectionToolbarButton, lastColorClass: string | undefined): string
{
	if (button.key === "latest-color" && lastColorClass !== undefined && lastColorClass !== "")
	{
		return `${lastColorClass} !p-[3px] rounded-[3px]`;
	}
	return button.iconClassName;
}

/** Upstream's floating text-formatting toolbar shown above a non-collapsed selection. */
export function SelectionToolbar(props: SelectionToolbarProps)
{
	const {rect, inNote, lastColorClass, onAction} = props;
	const buttons = selectionToolbarButtonsFor(
		{
			inNote,
			layoutMode: props.layoutMode,
		},
	);
	if (buttons.length === 0)
	{
		return null;
	}
	const position = [rect.x + rect.width / 2 + X_SHIFT, rect.y + Y_SHIFT] as const;
	return createPortal(
		<div style={HOST_STYLE}>
			<Flyout
				position={position}
				className="ctx-menu"
				style={
				{
					maxWidth: "none",
					padding: "var(--wf-space-s)",
				}}
			>
				<div className="flex">
					{buttons.map((button) => (
						<IconButton
							key={button.key}
							size="md"
							shape="square"
							className={`ctx-menu-item ${isActive(button, props) ? "active" : ""}`}
							tooltip={button.tooltip}
							onMouseDown={(event: MouseEvent<HTMLDivElement>) =>
							{
								// Keep the selection, and keep the press from reaching the row's drag-select through the portal.
								event.preventDefault();
								event.stopPropagation();
							}}
							onClick={(event) =>
							{
								event.stopPropagation();
								onAction(button.key);
							}}
						>
							<FaIcon icon={button.icon} className={iconClassName(button, lastColorClass)} />
						</IconButton>
					))}
				</div>
			</Flyout>
		</div>,
		document.body,
	);
}
