/** Gap between trigger bottom and tooltip top (tippy offset [0, 10]). */
const OFFSET = 10;
/** Tippy's `preventOverflow` padding `{left: 5, right: 5}`, against `documentElement.clientWidth`. */
const VIEWPORT_PADDING = 5;
/** Tippy's `arrow` modifier padding: the arrow stays this far inside the box. */
const ARROW_PADDING = 3;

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
export function ariaDescribedBy(current: string | undefined, id: string, visible: boolean): string | undefined
{
	if (visible)
	{
		return current === undefined || current === "" ? id : `${current} ${id}`;
	}
	const next = current?.replace(id, "").trim();
	return next === undefined || next === "" ? undefined : next;
}

/** Measures the trigger and box and returns the root position, arrow offset and escaped flag. */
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

export interface TooltipControllerOptions
{
	/** Delay before showing, in ms. Hiding is immediate. */
	delay: number;
	setTimeout: (fn: () => void, ms: number) => number;
	clearTimeout: (id: number) => void;
	onChange: (shown: boolean) => void;
}

/** Tippy's hover timing: show `delay` ms after enter, hide immediately on leave (or mousedown). */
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
