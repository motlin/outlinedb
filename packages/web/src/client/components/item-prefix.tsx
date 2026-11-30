import {FaIcon} from "./fa-icons.js";

/** Upstream's to-do checkbox: a label around a hidden input; focus never leaves the current editor. */
export function ItemCheckbox({
	isCompleted,
	isZoomRoot = false,
	onComplete,
}: {
	isCompleted: boolean;
	isZoomRoot?: boolean;
	onComplete: () => void;
})
{
	return (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- mouse-only guards: the hidden input is the keyboard-reachable control and the label must not start row editing or take focus
		<label
			className={`item-checkbox${isCompleted ? " checked" : ""}${isZoomRoot ? " zoomed" : ""}`}
			onMouseDown={(event) =>
			{
				event.preventDefault();
				event.stopPropagation();
			}}
			onClick={(event) =>
			{
				event.stopPropagation();
			}}
		>
			<div className="checkbox-bg" />
			<FaIcon
				icon={isCompleted ? "fal:square-check" : "fal:square"}
				className="checkbox-icon"
				style={
				{
					fontSize: isZoomRoot ? "24px" : "16px",
				}}
			/>
			<input type="checkbox" name="complete" checked={isCompleted} onChange={onComplete} tabIndex={-1} />
		</label>
	);
}

/** Upstream's numbered piece: `N.`, struck through and dimmed on a completed row. */
export function NumberPiece({number}: {number: number})
{
	return <span className="[.done_&]:line-through [.done_&]:opacity-[.37]">{number}.</span>;
}
