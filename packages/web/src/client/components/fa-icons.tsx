import {memo} from "react";
import type {CSSProperties, MouseEvent} from "react";
import {FA_ICONS} from "./fa-icon-defs.js";
import type {FaIconDefinition, FaIconKey} from "./fa-icon-defs.js";

type FaIconSize = "1x" | "lg" | "xs" | "sm";

interface FaIconProps
{
	icon: FaIconKey;
	size?: FaIconSize;
	fixedWidth?: boolean;
	className?: string;
	style?: CSSProperties;
	onClick?: (event: MouseEvent<SVGSVGElement>) => void;
}

/** Renders the same svg markup as upstream's @fortawesome/react-fontawesome. */
export const FaIcon = memo(function FaIcon({
	icon,
	size = "1x",
	fixedWidth = false,
	className = "",
	style,
	onClick,
}: FaIconProps)
{
	const definition: FaIconDefinition = FA_ICONS[icon];
	return (
		<svg
			aria-hidden="true"
			focusable="false"
			data-prefix={definition.prefix}
			data-icon={definition.name}
			className={`svg-inline--fa fa-${definition.name}${fixedWidth ? " fa-fw" : ""} fa-${size} ${className}`}
			// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- verbatim upstream FontAwesome markup
			role="img"
			xmlns="http://www.w3.org/2000/svg"
			viewBox={`0 0 ${definition.width} ${definition.height}`}
			style={style}
			onClick={onClick}
		>
			{definition.secondary === undefined ? (
				<path fill="currentColor" d={definition.d} />
			) : (
				<g className="fa-duotone-group">
					<path className="fa-secondary" fill="currentColor" d={definition.secondary} />
					<path className="fa-primary" fill="currentColor" d={definition.d} />
				</g>
			)}
		</svg>
	);
});
