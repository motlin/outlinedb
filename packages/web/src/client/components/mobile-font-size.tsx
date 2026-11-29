import {getFontSize, setFontSize, stepFontSize} from "../mobile-font-size.js";

function cellClass(textSize: string): string
{
	return `shrink-0 grow basis-0 h-3xl flex items-center justify-center ${textSize} border-y border-solid border-primary active:bg-quaternary`;
}

/**
 * Upstream's `font-size.touch` sheet (`cU4`): a title and a row of two plain `Aa` div cells around a divider, each
 * stepping the row font size by 1 within 12..28. The cells are touch-only, so they take no role or tab stop.
 */
export function FontSizeSheet()
{
	return (
		<>
			<div className="flex-auto py-l px-xl text-xl text-center">Text size</div>
			<div className="m-auto max-w-lg pb-l flex items-stretch justify-center">
				{/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- a touch-only cell, like upstream */}
				<div
					className={cellClass("text-s")}
					onClick={() =>
					{
						setFontSize(stepFontSize(getFontSize(), -1));
					}}
				>
					Aa
				</div>
				<div className="flex-none basis-0 border-r border-solid border-primary" />
				{/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- a touch-only cell, like upstream */}
				<div
					className={cellClass("text-l")}
					onClick={() =>
					{
						setFontSize(stepFontSize(getFontSize(), 1));
					}}
				>
					Aa
				</div>
			</div>
		</>
	);
}
