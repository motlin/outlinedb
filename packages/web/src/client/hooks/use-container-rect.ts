import {useEffect, useState} from "react";
import type {RefObject} from "react";

/** How long the container waits after mounting or resizing before it measures itself. */
export const RESIZE_DEBOUNCE_MS = 200;

function initialWindowWidth(): number
{
	return typeof window === "undefined" ? Number.POSITIVE_INFINITY : window.innerWidth;
}

/** How long after a measure upstream ignores further resize notifications. */
const MEASURE_GUARD_MS = 50;

/**
 * Upstream GuiCrumbs tracks the container's `[left, width]` through a ResizeObserver debounced by 200ms, ignoring
 * notifications for 50ms after each measure. With `useProjectClientRect` it measures the closest `.project` row
 * instead and starts from width 0, as upstream's backlink and Found Dates crumbs do.
 */
export function useContainerRect(
	ref: RefObject<HTMLDivElement | null>,
	{
		useProjectClientRect = false,
	}:
	{
		useProjectClientRect?: boolean;
	} = {},
): [number, number]
{
	const [rect, setRect] = useState<[number, number]>(() => [0, useProjectClientRect ? 0 : initialWindowWidth()]);
	useEffect(() =>
	{
		const element = ref.current;
		if (!element)
		{
			return () =>
			{
			};
		}
		const target = (useProjectClientRect ? element.closest(".project") : null) ?? element;
		let timer: number | undefined;
		let guard: number | undefined;
		const schedule = () =>
		{
			if (timer !== undefined)
			{
				return;
			}
			timer = window.setTimeout(() =>
			{
				const {left, width} = target.getBoundingClientRect();
				setRect([left, width]);
				guard = window.setTimeout(() =>
				{
					timer = undefined;
				}, MEASURE_GUARD_MS);
			}, RESIZE_DEBOUNCE_MS);
		};
		schedule();
		const observer = new ResizeObserver(schedule);
		observer.observe(target);
		return () =>
		{
			window.clearTimeout(timer);
			window.clearTimeout(guard);
			observer.disconnect();
		};
	}, [ref, useProjectClientRect]);
	return rect;
}

/** Upstream GuiCrumbs tracks `document.body.clientWidth` on window resize, starting from `innerWidth`. */
export function useWindowWidth(): number
{
	const [width, setWidth] = useState(initialWindowWidth);
	useEffect(() =>
	{
		const onResize = () =>
		{
			setWidth(document.body.clientWidth);
		};
		window.addEventListener("resize", onResize);
		return () =>
		{
			window.removeEventListener("resize", onResize);
		};
	}, []);
	return width;
}
