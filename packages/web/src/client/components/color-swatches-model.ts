import type {TagColorName} from "../../tag-colors.js";

/** Clicking the already-selected color removes it (upstream sends -1); any other swatch picks its color. */
export function swatchClick(current: string | undefined, clicked: TagColorName): TagColorName | null
{
	return current === clicked ? null : clicked;
}

export function capitalize(color: string): string
{
	return color.slice(0, 1).toUpperCase() + color.slice(1);
}
