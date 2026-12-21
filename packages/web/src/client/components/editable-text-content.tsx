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
		<div
			className={CONTENT_CLASS}
			onMouseDown={(event) =>
			{
				selectNameOnTripleClickBeside(event);
				onContentMouseDown?.(event);
			}}
		>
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

/**
 * Upstream makes the whole full-width `.content` editable, so a triple-click past the end of a name selects the line;
 * here only the inner span is, and a press on `.content` beside it would leave a caret. Select the name instead.
 */
function selectNameOnTripleClickBeside(event: React.MouseEvent<HTMLDivElement>): void
{
	const span = event.currentTarget.querySelector(".innerContentContainer");
	if (event.detail < 3 || event.target !== event.currentTarget || span === null)
	{
		return;
	}
	event.preventDefault();
	const range = document.createRange();
	range.selectNodeContents(span);
	const selection = getSelection();
	selection?.removeAllRanges();
	selection?.addRange(range);
}
