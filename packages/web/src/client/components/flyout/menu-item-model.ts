interface MenuItemClassOptions
{
	checked: boolean | null;
	disabled: boolean;
	isSelected: boolean | undefined;
	canHover: boolean;
	className: string;
}

/** Upstream MenuItem's className template, literal newlines and 8-space indents included. */
export function menuItemClassName({checked, disabled, isSelected, canHover, className}: MenuItemClassOptions): string
{
	return `${checked === null ? "pl-l" : "pl-xl"} py-xs pr-l
        block !no-underline cursor-pointer whitespace-nowrap leading-base
        border-solid border-primary
        ${disabled ? "text-tertiary" : "text-primary"}
        ${isSelected ? "bg-secondary" : ""} ${canHover ? "hover:bg-secondary" : ""}
        mobile:border-t mobile:last:border-b
        mobile:py-ml mobile:landscape:pl-safe-left mobile:landscape:pr-safe-right
        menuItem ${className} ${isSelected ? "active" : ""} ${canHover ? "canHover" : ""}`;
}

interface ClickLike
{
	altKey: boolean;
	ctrlKey: boolean;
	metaKey: boolean;
	shiftKey: boolean;
	button: number;
	preventDefault: () => void;
	stopPropagation: () => void;
	pageX?: number;
	pageY?: number;
}

/** What a row's `onSelect` receives: the click's page point, for rows that open a submenu there. */
export type MenuSelectEvent = Pick<ClickLike, "pageX" | "pageY">;

/** Upstream MenuItem onClick: ignore modifier/middle clicks; disabled rows swallow the click. */
export function menuItemClick(
	event: ClickLike,
	{
		href,
		disabled,
		onSelect,
	}:
	{
		href: string | undefined;
		disabled: boolean;
		onSelect: ((event?: MenuSelectEvent) => unknown) | undefined;
	},
): void
{
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1)
	{
		return;
	}
	if (onSelect && !href)
	{
		event.preventDefault();
	}
	if (disabled)
	{
		event.stopPropagation();
		return;
	}
	onSelect?.(event);
}

/** Upstream MenuItem onMouseDown: always preventDefault so focus stays on the menu trigger. */
export function menuItemMouseDown(
	event:
	{
		preventDefault: () => void;
	},
	onMouseDown: (() => void) | undefined,
): void
{
	onMouseDown?.();
	event.preventDefault();
}
