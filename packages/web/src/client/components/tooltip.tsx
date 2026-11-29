import {useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";
import type {ReactNode, Ref, RefCallback} from "react";
import {createPortal} from "react-dom";

/** Gap between trigger bottom and tooltip top (tippy offset [0, 10]). */
const OFFSET = 10;
/** Tippy's `preventOverflow` padding `{left: 5, right: 5}`, against `documentElement.clientWidth`. */
const VIEWPORT_PADDING = 5;
/** Tippy's `arrow` modifier padding: the arrow stays this far inside the box. */
const ARROW_PADDING = 3;

type TooltipState = "hidden" | "visible";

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

interface TriggerRect
{
	left: number;
	width: number;
	bottom: number;
}

interface PositionOptions
{
	/** Tippy `offset[0]`: shifts the box along the trigger before the clamp. */
	skidding?: number;
	devicePixelRatio?: number;
	/** The box's integer `clientWidth`, which popper's arrow modifier centres against; defaults to `boxWidth`. */
	boxClientWidth?: number;
}

function roundByDpr(value: number, dpr: number): number
{
	return Math.round(value * dpr) / dpr;
}

/**
 * Popper's bottom placement with upstream's tippy modifiers: `offset [skidding, 10]`, `preventOverflow` 5px from the
 * edges, `arrow {padding: 3}`, and offsets rounded to device pixels. `x` is the box's left edge.
 */
export function tooltipPosition(
	trigger: TriggerRect,
	boxWidth: number,
	viewportWidth: number,
	{skidding = 0, devicePixelRatio = 1, boxClientWidth = boxWidth}: PositionOptions = {},
)
{
	const center = trigger.left + trigger.width / 2;
	const x = Math.max(
		VIEWPORT_PADDING,
		Math.min(center + skidding - boxWidth / 2, viewportWidth - VIEWPORT_PADDING - boxWidth),
	);
	const arrowCenter = boxClientWidth / 2 + (center - x - boxWidth / 2);
	const arrowX = Math.max(ARROW_PADDING, Math.min(arrowCenter, boxClientWidth - ARROW_PADDING));
	return {
		top: trigger.bottom + OFFSET,
		x: roundByDpr(x, devicePixelRatio),
		arrowX: roundByDpr(arrowX, devicePixelRatio),
	};
}

interface BoxRect
{
	top: number;
	left: number;
	width: number;
	height: number;
}

interface ClipRect
{
	top: number;
	left: number;
	right: number;
	bottom: number;
}

/** Popper's `hide` modifier `hasPopperEscaped`: the box is fully past one side of the trigger's clipping rect. */
// oxlint-disable-next-line react/only-export-components -- pure placement helper shared with calendar-today-control and unit tests
export function tooltipEscaped(box: BoxRect, clip: ClipRect): boolean
{
	return (
		box.top >= clip.bottom ||
		box.top + box.height <= clip.top ||
		box.left >= clip.right ||
		box.left + box.width <= clip.left
	);
}

/** Popper's reference clipping rect: the viewport intersected with every overflow-clipping ancestor. */
function clippingRect(element: HTMLElement): ClipRect
{
	const root = document.documentElement;
	const clip =
	{
		top: 0,
		left: 0,
		right: root.clientWidth,
		bottom: root.clientHeight,
	};
	for (let node = element.parentElement; node !== null && node !== document.body; node = node.parentElement)
	{
		const style = getComputedStyle(node);
		if (!/auto|scroll|overlay|hidden/u.test(style.overflow + style.overflowX + style.overflowY))
		{
			continue;
		}
		const rect = node.getBoundingClientRect();
		clip.top = Math.max(clip.top, rect.top);
		clip.left = Math.max(clip.left, rect.left);
		clip.right = Math.min(clip.right, rect.right);
		clip.bottom = Math.min(clip.bottom, rect.bottom);
	}
	return clip;
}

/** Tippy's aria content handling: the trigger's `aria-describedby` gains the tippy id while visible. */
// oxlint-disable-next-line react/only-export-components -- pure placement helper shared with calendar-today-control and unit tests
export function ariaDescribedBy(current: string | undefined, id: string, visible: boolean): string | undefined
{
	if (visible)
	{
		return current === undefined || current === "" ? id : `${current} ${id}`;
	}
	const next = current?.replace(id, "").trim();
	return next === undefined || next === "" ? undefined : next;
}

let nextTippyId = 1;

/** Tippy's per-instance root id (`tippy-<n>`), counted in creation order. */
function createTippyId(): string
{
	return `tippy-${nextTippyId++}`;
}

/** A stable tippy id for one tooltip instance. */
// oxlint-disable-next-line react/only-export-components -- hook shared with calendar-today-control
export function useTippyId(): string
{
	const [id] = useState(createTippyId);
	return id;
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

/** Measures the trigger and box and returns the root position, arrow offset and escaped flag. */
// oxlint-disable-next-line react/only-export-components -- pure placement helper shared with calendar-today-control and unit tests
export function measureTooltip(trigger: HTMLElement, root: HTMLElement, skidding = 0)
{
	// Popper's getLayoutRect: offsetWidth/Height, unless the fractional rect is within 1px of it.
	const rootRect = root.getBoundingClientRect();
	const width = Math.abs(rootRect.width - root.offsetWidth) <= 1 ? rootRect.width : root.offsetWidth;
	const height = Math.abs(rootRect.height - root.offsetHeight) <= 1 ? rootRect.height : root.offsetHeight;
	const {top, x, arrowX} = tooltipPosition(
		trigger.getBoundingClientRect(),
		width,
		document.documentElement.clientWidth,
		{
			skidding,
			devicePixelRatio: window.devicePixelRatio,
			boxClientWidth: root.clientWidth,
		},
	);
	const escaped = tooltipEscaped(
		{
			top,
			left: x,
			width,
			height,
		},
		clippingRect(trigger),
	);
	return {
		x: x + window.scrollX,
		y: top + window.scrollY,
		arrowX,
		escaped,
	};
}

function canHover(): boolean
{
	return globalThis.matchMedia("(any-hover: hover) and (pointer: fine)").matches;
}

export interface TooltipControllerOptions
{
	/** Delay before showing, in ms. Hiding is immediate. */
	delay: number;
	setTimeout: (fn: () => void, ms: number) => number;
	clearTimeout: (id: number) => void;
	onChange: (shown: boolean) => void;
}

/** Tippy's hover timing: show `delay` ms after enter, hide immediately on leave (or mousedown). */
// oxlint-disable-next-line react/only-export-components -- pure hover-timing controller exported for unit tests
export function createTooltipController({delay, setTimeout, clearTimeout, onChange}: TooltipControllerOptions)
{
	let timer: number | null = null;
	const cancel = () =>
	{
		if (timer !== null)
		{
			clearTimeout(timer);
			timer = null;
		}
	};
	return {
		/** `allowed` is false while disabled or without a fine hover pointer. */
		enter(allowed: boolean)
		{
			if (!allowed)
			{
				return;
			}
			cancel();
			timer = setTimeout(() =>
			{
				timer = null;
				onChange(true);
			}, delay);
		},
		leave()
		{
			cancel();
			onChange(false);
		},
		dispose: cancel,
	};
}

interface UseTooltipOptions
{
	content: ReactNode;
	shortcut?: string;
	/** Delay before showing, in ms. Hiding is immediate. */
	delay?: number;
	disabled?: boolean;
	/** The trigger's own `aria-describedby`, which the tippy id is appended to while shown. */
	describedBy?: string;
}

interface TooltipTriggerProps
{
	onMouseEnter: () => void;
	onMouseLeave: () => void;
	onMouseDown: () => void;
	ref: RefCallback<HTMLElement>;
	"aria-describedby": string | undefined;
}

/**
 * Tippy-style tooltip without a wrapper element: spread `triggerProps` onto the trigger
 * and render `tooltip` anywhere (it portals to document.body).
 */
export function useTooltip({content, shortcut, delay = 300, disabled = false, describedBy}: UseTooltipOptions)
{
	const tippyId = useTippyId();
	const [requested, setRequested] = useState(false);
	const shown = requested && !disabled;
	const [state, setState] = useState<TooltipState>("hidden");
	const [placement, setPlacement] = useState(
		{
			x: 0,
			y: 0,
			arrowX: 0,
			escaped: false,
		},
	);
	const triggerRef = useRef<HTMLElement | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const [controller] = useState(() =>
		createTooltipController(
			{
				delay,
				setTimeout: (fn, ms) => window.setTimeout(fn, ms),
				clearTimeout: (id) =>
				{
					window.clearTimeout(id);
				},
				onChange: (visible) =>
				{
					setRequested(visible);
					if (!visible)
					{
						setState("hidden");
					}
				},
			},
		),
	);

	const show = useCallback(() =>
	{
		controller.enter(!disabled && canHover());
	}, [controller, disabled]);
	const hide = useCallback(() =>
	{
		controller.leave();
	}, [controller]);

	const ref = useCallback((element: HTMLElement | null) =>
	{
		triggerRef.current = element;
	}, []);

	useLayoutEffect(() =>
	{
		if (!shown || triggerRef.current === null || rootRef.current === null)
		{
			return;
		}
		setPlacement(measureTooltip(triggerRef.current, rootRef.current));
		setState("visible");
	}, [shown]);

	useEffect(() => controller.dispose, [controller]);

	const tooltip = shown
		? createPortal(
				<TippyRoot id={tippyId} x={placement.x} y={placement.y} ref={rootRef}>
					<TooltipBox
						content={content}
						shortcut={shortcut}
						state={state}
						arrowX={placement.arrowX}
						escaped={placement.escaped}
					/>
				</TippyRoot>,
				document.body,
			)
		: null;

	return {
		triggerProps:
		{
			onMouseEnter: show,
			onMouseLeave: hide,
			onMouseDown: hide,
			ref,
			"aria-describedby": ariaDescribedBy(describedBy, tippyId, shown),
		} satisfies TooltipTriggerProps,
		tooltip,
	};
}
