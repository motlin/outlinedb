import type {ReactNode, Ref} from "react";

export type TooltipState = "hidden" | "visible";

interface TooltipBoxProps
{
	content: ReactNode;
	shortcut?: string;
	state: TooltipState;
	/** Horizontal arrow offset: the trigger centre minus the box x (popper's arrow modifier). */
	arrowX?: number;
	/** Popper's hide modifier: the box lies fully outside the trigger's clipping rect. */
	escaped?: boolean;
}

function tooltipText(content: ReactNode, shortcut: string | undefined): ReactNode
{
	if (shortcut === undefined || shortcut === "")
	{
		return content;
	}
	if (typeof content === "string" || typeof content === "number")
	{
		return `${content} ${shortcut}`;
	}
	return (
		<>
			{content} {shortcut}
		</>
	);
}

/** Upstream's tippy box markup (`.tippy-box.wf-helper.tooltip`), rendered without positioning. */
export function TooltipBox({content, shortcut, state, arrowX = 0, escaped = false}: TooltipBoxProps)
{
	return (
		// The literal "undefined" class is upstream's: tippy interpolates an unset theme option into the class list.
		<div
			className="tippy-box wf-helper tooltip text-xs shadow-md undefined"
			data-state={state}
			tabIndex={-1}
			data-animation="fade"
			role="tooltip"
			style={
			{
				maxWidth: 350,
				transitionDuration: "300ms",
			}}
			data-placement="bottom"
			data-escaped={escaped ? "" : undefined}
		>
			<div
				className="tippy-content"
				data-state={state}
				style={
				{
					transitionDuration: "300ms",
				}}
			>
				<div>{tooltipText(content, shortcut)}</div>
			</div>
			<div
				className="tippy-arrow"
				style={
				{
					position: "absolute",
					left: 0,
					transform: `translate3d(${arrowX}px, 0px, 0px)`,
				}}
			/>
		</div>
	);
}

interface TippyRootProps
{
	id: string;
	/** Document coordinates of the box (viewport position plus scroll). */
	x: number;
	y: number;
	visibility?: "visible" | "hidden";
	/** Tippy clears `pointer-events` on interactive tooltips. */
	interactive?: boolean;
	children?: ReactNode;
	ref?: Ref<HTMLDivElement>;
}

/** Tippy's `[data-tippy-root]` popper element with popper's absolute translate3d styles. */
export function TippyRoot({id, x, y, visibility = "visible", interactive = false, children, ref}: TippyRootProps)
{
	return (
		<div
			data-tippy-root=""
			id={id}
			ref={ref}
			style={
			{
				pointerEvents: interactive ? undefined : "none",
				zIndex: 9999,
				visibility,
				position: "absolute",
				inset: "0px auto auto 0px",
				margin: 0,
				transform: `translate3d(${x}px, ${y}px, 0px)`,
			}}
		>
			{children}
		</div>
	);
}
