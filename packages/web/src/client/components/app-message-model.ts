import {isModalOpen} from "../stores/outline.js";

export const MESSAGE_LEVEL = 500;
const MODAL_LEVEL = 600;

/** Upstream `level.of("message")`, plus `level.of("modal")` while a dialog is open so the toast paints over its backdrop. */
export function appMessageZIndex(): number
{
	return isModalOpen() ? MODAL_LEVEL + MESSAGE_LEVEL : MESSAGE_LEVEL;
}
