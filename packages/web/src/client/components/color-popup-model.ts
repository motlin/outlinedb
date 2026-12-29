import {COLOR_ORDER} from "../../color-palette.js";

/** `(10 + 1) * 32 + 32`: upstream's flyout max width. */
export const MAX_WIDTH = (COLOR_ORDER.length + 1) * 32 + 32;

/** Whether `left` would push the 384px flyout past the viewport, in which case upstream centers it. */
export function popupCentered(left: number, viewportWidth: number): boolean
{
	return left + MAX_WIDTH > viewportWidth;
}

/** Where a centered flyout's middle goes: at `left`, moved in so neither edge leaves the viewport. */
export function centeredLeft(left: number, viewportWidth: number): number
{
	const half = Math.min(MAX_WIDTH, viewportWidth) / 2;
	return Math.min(Math.max(left, half), viewportWidth - half);
}
