import {useEffect, useRef} from "react";
import {createPortal} from "react-dom";
import type {ItemType} from "../layout-types.js";
import {ButtonMenu} from "./flyout/button-menu.js";
import type {ButtonMenuHandle} from "./flyout/button-menu.js";
import {nodeTypeMenuItems} from "./layout-menu-markup.js";

interface ItemTypePickerProps
{
	position:
	{
		top: number;
		left: number;
	};
	types: readonly ItemType[];
	onSelect: (type: ItemType) => void;
	onClose: () => void;
}

/**
 * Upstream "item-types.picker" UiRoot: an absolutely positioned host around a
 * ButtonMenu with no button, focused on mount so it opens; blur closes it. The
 * rows sit in a Fragment so the menu gives them no arrow-key navigation.
 */
export function ItemTypePicker({position, types, onSelect, onClose}: ItemTypePickerProps)
{
	const menuRef = useRef<ButtonMenuHandle>(null);

	useEffect(() =>
	{
		menuRef.current?.focus();
	}, []);

	return createPortal(
		<div
			style={
			{
				position: "absolute",
				top: position.top,
				left: position.left,
			}}
		>
			<ButtonMenu ref={menuRef} button={null} minWidth={200} onHide={onClose}>
				<>{nodeTypeMenuItems(types, onSelect)}</>
			</ButtonMenu>
		</div>,
		document.body,
	);
}
