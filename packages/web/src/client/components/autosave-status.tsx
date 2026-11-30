import {useState} from "react";
import {useSaving} from "../hooks/use-saving.js";
import {useOutlineStore} from "../stores/outline.js";
import {autosaveText} from "../time-ago.js";
import {LoadingSpinner} from "./loading-spinner.js";

/** Upstream's `status.autosave` footer (KY): the only save-state UI, so writes never block the outline. */
export function AutosaveStatus()
{
	const saving = useSaving();
	const lastSavedAt = useOutlineStore((state) => state.lastSavedAt);
	// The footer mounts with the open menu, so its age is measured from when the menu opened.
	const [openedAt] = useState(() => Date.now());
	return (
		<div className="flex items-center justify-center text-center leading-none text-tertiary text-xs py-xs">
			{saving && <LoadingSpinner size="small" />}
			{autosaveText(
				{
					saving,
					lastSavedAt,
					now: Math.max(openedAt, lastSavedAt),
				},
			)}
		</div>
	);
}
