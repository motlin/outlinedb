import {useEffect, useRef} from "react";
import type {MouseEventHandler, ReactNode} from "react";
import {LoadingSpinner} from "./loading-spinner.js";

/** Upstream's button shortcuts and their hint labels (`mB4`): return shows ⏎, the rest show their own name. */
const SHORTCUT_KEYS =
{
	return: "Enter",
	esc: "Escape",
} as const;

const SHORTCUT_HINTS: Readonly<Record<ButtonShortcut, string>> =
{
	return: "⏎",
	esc: "esc",
};

type ButtonShortcut = keyof typeof SHORTCUT_KEYS;

interface ButtonProps
{
	variant: "primary" | "secondary";
	loading?: boolean;
	disabled?: boolean;
	/** Upstream `large`: adds the `large` class. */
	large?: boolean;
	/** Upstream `shortcut`: the key presses the button from anywhere while it is mounted, and its hint follows the label. */
	shortcut?: ButtonShortcut;
	/** Upstream's explicit `className`: used verbatim, ahead of `button` and the variant. */
	className?: string;
	onClick?: MouseEventHandler<HTMLButtonElement>;
	children: ReactNode;
}

/**
 * Upstream `uB4`: while mounted, the shortcut key (window capture phase) is swallowed and presses the button unless it
 * is loading or disabled; renders the hint.
 */
function ShortcutHint({shortcut}: {shortcut: ButtonShortcut})
{
	const hint = useRef<HTMLSpanElement>(null);
	useEffect(() =>
	{
		const onKeyDown = (event: KeyboardEvent) =>
		{
			if (
				event.key !== SHORTCUT_KEYS[shortcut] ||
				event.metaKey ||
				event.ctrlKey ||
				event.altKey ||
				event.shiftKey
			)
			{
				return;
			}
			event.preventDefault();
			event.stopImmediatePropagation();
			hint.current?.closest("button")?.click();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () =>
		{
			window.removeEventListener("keydown", onKeyDown, true);
		};
	}, [shortcut]);
	return (
		<span ref={hint} className="ml-ml text-xs">
			{" "}
			{SHORTCUT_HINTS[shortcut]}
		</span>
	);
}

/**
 * Upstream `WF.Button.Primary` / `.Secondary` (desktop): a `button.button` with the variant class, its label in a
 * span that turns invisible while loading, when a spinner covers it and the button is disabled. A `disabled` button
 * keeps its look and takes upstream's `button disabled primary` class string.
 */
export function Button({
	variant,
	loading = false,
	disabled = false,
	large = false,
	shortcut,
	className,
	onClick,
	children,
}: ButtonProps)
{
	const size = large ? " large" : "";
	return (
		<button
			// oxlint-disable-next-line react/button-has-type -- upstream renders the button without a type
			tabIndex={0}
			className={
				disabled
					? `  button${size} disabled ${variant}`
					: `${className ?? (loading ? " " : " hover:no-underline")} button${size}${loading ? " loading" : ""} ${variant}`
			}
			disabled={loading || disabled}
			onClick={onClick}
		>
			<span className={loading ? "invisible" : ""}>{children}</span>
			{loading ? (
				<span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
					<LoadingSpinner size="small" />
				</span>
			) : null}
			{shortcut !== undefined && onClick !== undefined ? <ShortcutHint shortcut={shortcut} /> : null}
		</button>
	);
}
