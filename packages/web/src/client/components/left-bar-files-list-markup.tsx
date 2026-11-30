import {useState} from "react";
import type {CSSProperties, ReactNode} from "react";
import type {NodeResponse} from "../../node-types.js";
import {dayPageDateId, friendlyDayPrefix} from "../calendar-page-date.js";
import {renderDatePills} from "../date-pills.js";
import type {DateSettings} from "../date-settings.js";
import {useDayPrefix} from "../hooks/use-calendar-settings.js";
import {useDateSettings} from "../hooks/use-preferences.js";
import {addMonolithGuards} from "../monolith-guards.js";
import {triangleSvg} from "./triangle-svg.js";

type ArrowStyle = CSSProperties & Record<"--opacity" | "--hover-opacity", number>;

/**
 * Upstream's FilesList arrow opacities (`kx4` k1/y1): a row with no potentially visible
 * children is dimmer, and the current row is brighter than its siblings.
 */
function filesListArrowStyle(noChildren: boolean, current: boolean): ArrowStyle
{
	if (noChildren)
	{
		return {
			"--opacity": current ? 0.2 : 0.15,
			"--hover-opacity": current ? 0.65 : 0.45,
		};
	}
	return {
		"--opacity": current ? 0.65 : 0.45,
		"--hover-opacity": 1,
	};
}

/**
 * A name fragment: stored HTML keeps its colors and formatting; plain text (a custom star name) is escaped. A plain
 * element, not a component, so a row mounts no fiber for it.
 */
export function rowName({
	html,
	text,
	dates,
	prefix,
}: {
	/** Stored name HTML; `""` renders the label span empty, as upstream's tj4 does beside an `item:icon`. */
	html?: string;
	text?: string;
	/** Render stored `<time>` markup as date pills with these settings, as outline rows do. */
	dates?: DateSettings;
	/** Upstream's `item:icon` before the label: the friendly day prefix (`Today, `) or a divider's ruler. */
	prefix?: ReactNode;
})
{
	const shown = html !== undefined && dates !== undefined ? addMonolithGuards(renderDatePills(html, dates)) : html;
	return (
		<>
			{prefix}
			<span
				style={
				{
					pointerEvents: "none",
					whiteSpace: "nowrap",
				}}
			>
				{shown === undefined ? (
					<span className="innerContentContainer">{text}</span>
				) : shown === "" ? null : (
					<span
						className="innerContentContainer"
						// oxlint-disable-next-line react/no-danger -- node names are stored HTML; colors and formatting must survive
						dangerouslySetInnerHTML={
						{
							__html: shown,
						}}
					/>
				)}
			</span>
		</>
	);
}

/**
 * A node's left-bar label: its rich name with date pills, after upstream's `item:icon` (a divider's ruler, or `Today, `
 * on a calendar day node). An empty name reads "Untitled" only without an icon, as upstream's tj4.
 */
export function useNodeRowName(node: Pick<NodeResponse, "name" | "calendar" | "data"> | undefined)
{
	const dates = useDateSettings();
	const dayPrefix = useDayPrefix(undefined);
	const [now] = useState(() => new Date());
	const dateId = node === undefined ? null : dayPageDateId(node);
	const friendly = dateId !== null && dayPrefix ? friendlyDayPrefix(dateId, now) : null;
	const icon =
		node?.data.layoutMode === "divider" ? (
			<hr className="min-w-l w-full h-px border-0 border-t border-solid border-color text-center m-0 mt-xs" />
		) : friendly === null ? null : (
			`${friendly}, `
		);
	const name = node?.name ?? "";
	return rowName(
		{
			html: name === "" && icon === null ? "Untitled" : name,
			dates,
			prefix: icon,
		},
	);
}

/** The expand triangle; clicks toggle without following the row's link. A plain element, not a component. */
export function filesListArrow({
	expanded,
	noChildren,
	current,
	onToggle,
}: {
	expanded: boolean;
	noChildren: boolean;
	current: boolean;
	onToggle: () => void;
})
{
	return (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- verbatim upstream markup: a plain clickable div arrow
		<div
			className={`flex shrink-0 items-center justify-center opacity-[var(--opacity)] hover:opacity-[var(--hover-opacity)] arrow ${expanded ? "expanded" : ""}`}
			data-left-bar-controls
			onClick={(event) =>
			{
				event.stopPropagation();
				event.preventDefault();
				onToggle();
			}}
			style={filesListArrowStyle(noChildren, current)}
		>
			<div>{triangleSvg("block transition-transform duration-200 ease-base [.expanded_&]:rotate-90")}</div>
		</div>
	);
}
