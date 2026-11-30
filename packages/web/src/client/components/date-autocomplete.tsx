import {FaIcon} from "./fa-icons.js";
import {popoverBox} from "./flyout/popover-box.js";
import {IconButton} from "./icon-button.js";

/** Upstream places the flyout 20px below the phrase's top edge. */
export const FLYOUT_DROP = 20;

export interface Position
{
	left: number;
	top: number;
}

export interface DateAutocompleteFlyoutProps
{
	label: string;
	/** Page position of the phrase's top-left corner. */
	position: Position;
	onApply: () => void;
	onOpenPicker: () => void;
	onOpenSettings: () => void;
}

/** Upstream's `xi1` flyout: the parsed date's label, the full-picker and Settings > Dates buttons, and the Tab hint. */
export function DateAutocompleteFlyout({
	label,
	position,
	onApply,
	onOpenPicker,
	onOpenSettings,
}: DateAutocompleteFlyoutProps)
{
	const box = popoverBox(
		{
			maxWidth: 240,
			offset: [0, 0],
		},
	);
	return (
		// oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- keeps the editor focused while the flyout is clicked
		<div
			className={`${box.className} absolute flyout !pt-s !pb-m !px-m text-center gap-m`}
			style={
			{
				...box.style,
				left: position.left,
				top: position.top + FLYOUT_DROP,
			}}
			onMouseDown={(event) =>
			{
				event.preventDefault();
			}}
		>
			<div className="flex items-center gap-m justify-between text-xs">
				<span>{label}</span>
				<div className="flex flex-row">
					<IconButton icon="calendar-alt" size="md" shape="square" onClick={onOpenPicker}>
						<FaIcon icon="fal:calendar-days" />
					</IconButton>
					<IconButton icon="gear" size="md" shape="square" onClick={onOpenSettings}>
						<FaIcon icon="fal:gear" />
					</IconButton>
				</div>
			</div>
			{/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- upstream's click target; Tab is the keyboard path */}
			<p className="text-xs" onClick={onApply}>
				Press <span className="tooltip-key">Tab</span> or click here
			</p>
		</div>
	);
}
