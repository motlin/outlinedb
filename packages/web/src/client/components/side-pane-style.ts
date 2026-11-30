import type {CSSProperties} from "react";

/** A style object with CSS custom properties, which `CSSProperties` does not name. */
export function cssVars(style: Record<string, string | number>): CSSProperties
{
	return style;
}

/** Upstream's pane body scroller: padding 16px 32px 16px 56px, a centred project column and the Home indent. */
export const PANE_SCROLLER_CLASS =
	"flex-1 min-h-0 py-l pr-2xl overflow-auto overscroll-contain relative vertical-scrollable-container print:!overflow-visible pl-[calc(var(--wf-space-xl)+var(--side-pane-menu-gutter))] [--name-left-overhang:60px] [&>.project.root]:w-full [&>.project.root]:max-w-[700px] [&>.project.root]:mx-auto [&>.project.root]:data-[full-width-active=true]:!max-w-none [&>.project.root]:!max-w-none";
export const PANE_SCROLLER_STYLE: CSSProperties = cssVars(
	{
		"--side-pane-menu-gutter": "32px",
	},
);
