import {useLayoutEffect} from "react";
import {px} from "../board.js";

/** Upstream's `#fullWidthBoundaryStyle` rule, injected while a zoomed board is mounted. */
const FULL_WIDTH_BOUNDARY_CSS =
	'.page[data-full-width-active="true"]{height:calc(100vh - 72px)!important;border-radius:0!important;box-sizing:border-box!important;max-width:none!important;padding-bottom:3px!important}';

/** Zoomed: the board spans the page edge to edge; `.page` gets upstream's full-width boundary while it is mounted. */
export function useZoomedFullBleed(
	ref:
	{
		current: HTMLDivElement | null;
	},
	active: boolean,
): void
{
	useLayoutEffect(() =>
	{
		const element = ref.current;
		const page = element?.closest(".page");
		if (!active || !element || !page)
		{
			return () =>
			{
			};
		}
		page.setAttribute("data-full-width-active", "true");
		let style = document.getElementById("fullWidthBoundaryStyle");
		const created = style === null;
		if (style === null)
		{
			style = document.createElement("style");
			style.id = "fullWidthBoundaryStyle";
			style.textContent = FULL_WIDTH_BOUNDARY_CSS;
			document.head.append(style);
		}
		const computed = getComputedStyle(page);
		const padLeft = px(computed.paddingLeft);
		const padRight = px(computed.paddingRight);
		element.style.marginLeft = `-${padLeft}px`;
		element.style.marginRight = `-${padRight}px`;
		element.style.paddingLeft = `${padLeft}px`;
		return () =>
		{
			page.removeAttribute("data-full-width-active");
			if (created)
			{
				style.remove();
			}
		};
	}, [ref, active]);
}
