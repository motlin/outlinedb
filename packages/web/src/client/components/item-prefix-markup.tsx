import type {ReactNode} from "react";

/**
 * Upstream's `ui("item:prefix")` slot: pieces (numbered, then to-do) between the bullet and the
 * content, wrapped in `.prefix` only when at least one exists. Hook-free, so called as a plain
 * function rather than mounted: most rows have no pieces and need no fiber.
 */
export function itemPrefix(pieces: ReactNode[])
{
	if (pieces.length === 0)
	{
		return null;
	}
	return (
		<div
			className="prefix relative top-0 inline-flex items-center justify-center whitespace-nowrap"
			style={
			{
				["--prefix-count" as string]: pieces.length,
			}}
		>
			<div
				style={
				{
					height: 12,
				}}
			/>
			<div className="inline-flex space-x-2 items-center justify-center">{pieces}</div>
		</div>
	);
}
