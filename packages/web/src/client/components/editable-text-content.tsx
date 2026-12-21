import {NameContent} from "./editable-text.js";
import type {ContentProps} from "./editable-text.js";

/**
 * A row's `.content` with its name: upstream's contenteditable host at rest and while editing. Called as a plain function by the row, so the row keeps one element expression for it.
 */
export function editableText(props: ContentProps)
{
	return <NameContent {...props} />;
}
