import type {CSSProperties, ReactNode} from "react";

/**
 * Upstream `WF.DomKit.Toggle` (`ta4`), byte-for-byte class templates. With no children and no secondary text it is a
 * bare `shrink-0` switch; with either it becomes a full-width row whose secondary text swallows its own clicks.
 */
export function Toggle({
	on,
	onClick,
	children,
	secondaryText,
	className = "",
	style,
	disabled = false,
}: {
	on: boolean;
	onClick?: () => void;
	children?: ReactNode;
	secondaryText?: ReactNode;
	className?: string;
	style?: CSSProperties;
	disabled?: boolean;
})
{
	const labelled = Boolean(children) || Boolean(secondaryText);
	return (
		// oxlint-disable-next-line jsx-a11y/label-has-associated-control, jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- verbatim upstream Toggle markup; the host row carries keyboard access
		<label
			onClick={disabled ? undefined : onClick}
			style={style}
			className={`toggle ${on ? "on" : "off"} inline-flex items-center gap-l
        ${labelled ? "w-full justify-between" : "shrink-0"}
        ${className}
        ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
		>
			{labelled && (
				<div className="min-w-0 flex-1 flex flex-col gap-xs whitespace-normal text-left">
					{Boolean(children) && <div className="text-primary break-words">{children}</div>}
					{Boolean(secondaryText) && (
						// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- upstream stops secondary-text clicks so they never flip the toggle
						<div
							className="leading-xs text-xs text-tertiary cursor-text"
							onClick={(event) =>
							{
								event.stopPropagation();
							}}
						>
							{secondaryText}
						</div>
					)}
				</div>
			)}
			<div
				className={`inline-flex shrink-0 box-border w-[36px] h-[21px] p-[3px] rounded-pill
        ${on ? "bg-tint" : "bg-tertiary"}`}
			>
				<div
					className={`w-[15px] h-[15px] rounded-circle bg-white transition-transform duration-300
          ${on ? "translate-x-[15px]" : ""}`}
				/>
			</div>
		</label>
	);
}
