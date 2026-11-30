import {COLOR_ORDER} from "../../color-palette.js";

/** `(10 + 1) * 32 + 32`: upstream's flyout max width. */
export const MAX_WIDTH = (COLOR_ORDER.length + 1) * 32 + 32;

/** Whether `left` would push the 384px flyout past the viewport, in which case upstream centers it. */
export function popupCentered(left: number, viewportWidth: number): boolean
{
	return left + MAX_WIDTH > viewportWidth;
}
