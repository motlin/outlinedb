import {useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";
import type {ReactNode, RefCallback} from "react";
import {createPortal} from "react-dom";
import {TippyRoot, TooltipBox} from "../components/tooltip.js";
import type {TooltipState} from "../components/tooltip.js";
import {ariaDescribedBy, createTooltipController, measureTooltip} from "../components/tooltip-model.js";
import {canHover} from "../is-mobile.js";

let nextTippyId = 1;

/** Tippy's per-instance root id (`tippy-<n>`), counted in creation order. */
function createTippyId(): string
{
	return `tippy-${nextTippyId++}`;
}

/** A stable tippy id for one tooltip instance. */
export function useTippyId(): string
{
	const [id] = useState(createTippyId);
	return id;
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
