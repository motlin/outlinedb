import {useEffect, useState} from "react";
import {IS_MOBILE} from "../is-mobile.js";
import {hint} from "../keys/hint.js";
import {registerRightBarPanel, rightBarPanels, setRightBarLast, shownRightBarPanel} from "../right-bar-panels.js";
import {isMacPlatform} from "../editable-text-keys.js";
import {ErrorBoundary} from "./error-boundary.js";
import {useOutlineStore} from "../stores/outline.js";
import {HOTKEY_ROWS, bodyPaddingRight} from "./right-bar-model.js";
import type {HotkeyRow} from "./right-bar-model.js";

function rightBarWidth(): number
{
	return Math.max(16, Math.min(Math.max(400, innerWidth / 4), innerWidth - 16));
}

function useRightBarWidth(): number
{
	const [width, setWidth] = useState(rightBarWidth);
	useEffect(() =>
	{
		const onResize = (): void =>
		{
			setWidth(rightBarWidth());
		};
		addEventListener("resize", onResize);
		return () =>
		{
			removeEventListener("resize", onResize);
		};
	}, []);
	return width;
}

function useBodyPaddingRight(show: boolean, collapsed: boolean, width: number): void
{
	useEffect(() =>
	{
		document.body.style.paddingRight = `${bodyPaddingRight(
			{
				show,
				collapsed,
				width,
			},
		)}px`;
		document.body.style.transition = "padding-right .35s";
	}, [show, collapsed, width]);
}

function HotkeyRowView({name, command, modifier}: HotkeyRow)
{
	const chip = hint(command, isMacPlatform());
	const text = chip === undefined || modifier === undefined ? chip : modifier(chip);
	return (
		<div title={command} className="font-system leading-base py-xs cursor-help">
			<div className="flex items-center">
				<div className="flex-grow">{name}</div>
				<div className="ml-l min-w-[96px] text-right">
					{text && (
						<span className="inline-flex items-center justify-center rounded-xs bg-quaternary px-2xs py-3xs text-[11px] font-medium tracking-[0.02em] text-secondary">
							{text}
						</span>
					)}
				</div>
			</div>
		</div>
	);
}

function HotkeyRows()
{
	return (
		<>
			{HOTKEY_ROWS.map((row) => (
				<HotkeyRowView key={row.command} {...row} />
			))}
		</>
	);
}

registerRightBarPanel(
	{
		title: "Hotkeys",
		element: () => <HotkeyRows />,
	},
);

const PILL = "cursor-pointer py-2xs px-ml rounded-[16px]";

function PanelContent()
{
	const shown = shownRightBarPanel();
	// Subscribes to the revision so a panel registered or shown later re-renders this.
	useOutlineStore((s) => s.rightBarPanelRevision);
	const rerender = useState(0)[1];
	return (
		<>
			<div className="pb-ml text-base font-bold">
				{rightBarPanels().map(({title}) => (
					// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- upstream's pill is a plain span
					<span
						key={title}
						className={`${PILL} ${title === shown?.title ? "!text-on-color !bg-tint" : "!text-on-surface !bg-transparent"}`}
						onClick={() =>
						{
							setRightBarLast(title);
							rerender((n) => n + 1);
						}}
					>
						{title}
					</span>
				))}
			</div>
			<ErrorBoundary>{shown?.element()}</ErrorBoundary>
		</>
	);
}

/** Upstream's right bar: a fixed hotkeys panel that collapses to a 16px strip. A phone has none. */
export function RightBar()
{
	const showSetting = useOutlineStore((s) => s.showKeyboardShortcuts);
	const show = showSetting && rightBarPanels().length > 0;
	const collapsed = useOutlineStore((s) => s.rightBarCollapsed);
	const toggleRightBarCollapsed = useOutlineStore((s) => s.toggleRightBarCollapsed);
	const anyPane = useOutlineStore((s) => s.panes.length > 0);
	const width = useRightBarWidth();
	useBodyPaddingRight(show && !IS_MOBILE, collapsed, width);
	if (IS_MOBILE)
	{
		return null;
	}

	return (
		<div
			className="right-bar inline-flex fixed top-3xl right-0"
			style={
			{
				zIndex: 99,
			}}
		>
			{show && (
				<div
					className={`fixed ${anyPane ? "top-0" : "top-3xl"} right-sal bottom-sal\n        text-xs bg-primary text-secondary transition-transform duration-200 ease-base print:hidden`}
					style={
					{
						width,
						transform: collapsed ? "translateX(calc(100% - var(--wf-space-l)))" : undefined,
						zIndex: 99,
					}}
				>
					<div className="h-full py-xl pl-[calc(var(--wf-space-l)+var(--wf-space-m))] pr-xl box-border overflow-auto">
						<PanelContent />
					</div>
					{/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- upstream's strip is a plain div; ⌘/ is the keyboard path */}
					<div
						onClick={toggleRightBarCollapsed}
						className="absolute inset-y-0 left-0 w-[var(--wf-space-l)] px-2xs flex items-center border-l border-solid border-primary text-tertiary bg-primary cursor-pointer hover:bg-quaternary"
					>
						{collapsed ? "←" : "→"}
					</div>
				</div>
			)}
		</div>
	);
}
