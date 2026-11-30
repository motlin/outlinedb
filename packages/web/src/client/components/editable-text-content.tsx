import {CONTENT_CLASS, EditingText, RestingText} from "./editable-text.js";
import type {ContentProps} from "./editable-text.js";

/**
 * A row's `.content` with its name: the full contenteditable `EditingText` while editing, else the light
 * `RestingText`, which puts its pointer handlers on `.content` like upstream. Called as a plain function, so a row
 * mounts no fiber of its own for the choice.
 */
export function editableText({onContentMouseDown, ...props}: ContentProps)
{
	return props.isEditing ? (
		// oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- mouse-only item selection (⌘/⌥/⇧-press, drag); keyboard users select with ⇧↑/⇧↓
		<div className={CONTENT_CLASS} onMouseDown={onContentMouseDown}>
			<EditingText {...props} />
		</div>
	) : (
		<RestingText
			initialValue={props.initialValue}
			layoutMode={props.layoutMode}
			nodeId={props.nodeId}
			onContentMouseDown={onContentMouseDown}
		/>
	);
}
