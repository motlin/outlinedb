import {memo} from "react";
import {useAccountSync} from "../hooks/use-account-sync.js";
import {useOutlineStore} from "../stores/outline.js";
import {WORKFLOWY_SECTION} from "./workflowy-connection-settings.js";

/**
 * The main page's banner while a mirror's sync is paused because workflowy.com refused its stored session: how many changes wait to be sent, and a way to Settings > Workflowy to sign in again, since nothing else says the outline stopped syncing.
 */
export const MirrorPausedNotice = memo(function MirrorPausedNotice()
{
	const paused = useAccountSync()?.mirrorPaused;
	const openSettings = useOutlineStore((state) => state.openSettings);
	if (paused === undefined)
	{
		return null;
	}
	const count = paused.pendingWrites;
	const waiting =
		count === 0
			? "changes made here are not sent"
			: `${count.toLocaleString()} ${count === 1 ? "change" : "changes"} made here wait to be sent`;
	return (
		<section
			className="mirror-paused-notice import-notice notice-warning mb-m px-m py-s rounded text-s leading-base text-primary print:hidden"
			aria-live="polite"
		>
			<div className="import-notice-row">
				<div className="import-notice-text">
					<p>
						<strong>Sync with workflowy.com is paused.</strong> workflowy.com signed this account out, so{" "}
						{waiting} and edits made there are not coming in.
					</p>
					<p>Sign in to workflowy.com again in Settings to resume syncing.</p>
				</div>
				<button
					className="import-notice-action"
					onClick={() =>
					{
						openSettings(WORKFLOWY_SECTION);
					}}
					type="button"
				>
					Sign in again
				</button>
			</div>
		</section>
	);
});
