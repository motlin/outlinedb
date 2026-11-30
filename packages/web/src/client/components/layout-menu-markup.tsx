import type {ReactElement} from "react";
import type {ItemType} from "../layout-types.js";
import {MenuItem} from "./flyout/menu-item.js";
import type {MenuItemProps} from "./flyout/menu-item.js";
import {typeIcon} from "./item-type-icon.js";

/** Upstream picker: selecting runs the type's effect, then the focus leaves the picker (to body), which closes it. */
function selectType(type: ItemType, onSelect: (type: ItemType) => void): void
{
	onSelect(type);
	const active = document.activeElement;
	if (active instanceof HTMLElement)
	{
		active.blur();
	}
}

/** The node-type menu rows (`turn_into_*` commands): one MenuItem per type, no shortcut and no checked state, like upstream. */
export function nodeTypeMenuItems(
	types: readonly ItemType[],
	onSelect: (type: ItemType) => void,
): ReactElement<MenuItemProps>[]
{
	return types.map((type) => (
		<MenuItem
			key={type.key}
			className="menuItem"
			handbook={type.command}
			icon={typeIcon(type.icon)}
			label={type.label}
			onSelect={() =>
			{
				selectType(type, onSelect);
			}}
		/>
	));
}
