import type {FaIconKey} from "./fa-icon-defs.js";

export interface FileMenuActions
{
	/** The inline preview's menu only; the full-screen viewer is already full screen. */
	showFullScreen?: () => void;
	viewOriginal: () => void;
	download: () => void;
	openSettings: () => void;
}

export interface FileMenuRow
{
	label: string;
	icon: FaIconKey;
	onSelect: () => void;
}

/**
 * Upstream's image menu rows, in order: Show full-screen (inline preview only), View original, Download, Settings.
 * Delete is left out: removing a file needs a metadata write the public API cannot do.
 */
export function fileMenuRows(actions: FileMenuActions): FileMenuRow[]
{
	return [
		...(actions.showFullScreen === undefined
			? []
			: [
					{
						label: "Show full-screen",
						icon: "fal:arrows-maximize" as const,
						onSelect: actions.showFullScreen,
					},
				]),
		{
			label: "View original",
			icon: "fal:arrow-up-right-from-square",
			onSelect: actions.viewOriginal,
		},
		{
			label: "Download",
			icon: "fal:arrow-down-long",
			onSelect: actions.download,
		},
		{
			label: "Settings",
			icon: "fal:gear",
			onSelect: actions.openSettings,
		},
	];
}
