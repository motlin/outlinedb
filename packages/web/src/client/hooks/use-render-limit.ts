import {useEffect, useState} from "react";
import {nextLimit, renderLimit} from "../components/left-bar-files-list-model.js";

/** Tracks the render limit of the list whose ruler element `ruler` is, from its `.scroller` ancestor. */
export function useRenderLimit(ruler: {current: HTMLElement | null}): number
{
	// Upstream's lj4 starts at 0: the first paint renders no rows and the mount effect sets the real limit.
	const [limit, setLimit] = useState(0);
	useEffect(() =>
	{
		const element = ruler.current;
		const scroller = element?.closest<HTMLElement>(".scroller");
		const update = () =>
		{
			if (!element || !scroller)
			{
				return;
			}
			const computed = renderLimit(
				{
					scrollTop: scroller.scrollTop,
					offsetHeight: scroller.offsetHeight,
					rulerOffsetTop: element.offsetTop,
				},
			);
			setLimit((current) => nextLimit(current, computed));
		};
		update();
		scroller?.addEventListener("scroll", update);
		window.addEventListener("resize", update);
		return () =>
		{
			scroller?.removeEventListener("scroll", update);
			window.removeEventListener("resize", update);
		};
	}, [ruler]);
	return limit;
}
