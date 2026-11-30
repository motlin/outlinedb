import {createPortal} from "react-dom";
import {Flyout} from "./flyout/flyout.js";
import {FlyoutAlign} from "./flyout/flyout-style.js";
import {MenuScroller} from "./flyout/menu.js";
import {MenuItem} from "./flyout/menu-item.js";
import {popperTransform} from "./flyout/place-popper.js";

interface TagAutocompletePopupProps
{
	tags: readonly string[];
	active: number;
	/** Viewport point just after the `#`: its left and bottom. */
	left: number;
	top: number;
	onAccept: (index: number) => void;
}

/**
 * Upstream's tag autocomplete popup (`dumps/tags-autocomplete-upstream-popup.html`): a fixed popper
 * wrapper at the anchor holding a DomKit flyout menu. Hover never moves the active row; mousedown on
 * a row accepts it while keeping the editor focused.
 */
export function TagAutocompletePopup({tags, active, left, top, onAccept}: TagAutocompletePopupProps)
{
	return createPortal(
		<div
			className="z-[100]"
			style={
			{
				position: "fixed",
				inset: "0px auto auto 0px",
				transform: popperTransform(left, top, globalThis.devicePixelRatio || 1),
			}}
			data-popper-reference-hidden="false"
			data-popper-escaped="false"
			data-popper-placement="bottom-start"
		>
			<Flyout align={FlyoutAlign.None} className="menu " minWidth="100%" removeFromDom={false}>
				<MenuScroller>
					{tags.map((tag, index) => (
						<MenuItem
							key={tag}
							label={tag}
							isSelected={index === active}
							isInKeyboardMode
							onMouseDown={() =>
							{
								onAccept(index);
							}}
						/>
					))}
				</MenuScroller>
			</Flyout>
		</div>,
		document.body,
	);
}
