import {memo} from "react";
import {useAccountSync, useUnconfirmedWritesAction} from "../hooks/use-account-sync.js";
import {locationUrl} from "../location.js";

/**
 * The main page's banner while workflowy.com's reply to a push left some of its writes out: how many, which items and what part of each, and a choice to send them again or dismiss them, leaving workflowy.com as it is. A sync that shows them on workflowy.com also clears it.
 */
export const UnconfirmedWritesNotice = memo(function UnconfirmedWritesNotice()
{
	const writes = useAccountSync()?.unconfirmedWrites ?? [];
	const count = writes.length;
	const action = useUnconfirmedWritesAction();
	if (count === 0)
	{
		return null;
	}
	const them = count === 1 ? "it" : "them";
	return (
		<section
			className="unconfirmed-writes-notice import-notice notice-warning mb-m px-m py-s rounded text-s leading-base text-primary print:hidden"
			aria-live="polite"
		>
			<div className="import-notice-row">
				<div className="import-notice-text">
					<p>
						<strong>
							{count.toLocaleString()} {count === 1 ? "change" : "changes"} not confirmed by
							workflowy.com.
						</strong>{" "}
						Its reply to the push left {them} out.
					</p>
					<ul>
						{writes.map(({nodeId, name, aspect}) => (
							<li key={`${nodeId}/${aspect}`}>
								{name === null ? (
									"A deleted item"
								) : (
									<a
										href={locationUrl(
											{
												id: nodeId,
											},
										)}
									>
										{name === "" ? "Untitled" : name}
									</a>
								)}{" "}
								({aspect})
							</li>
						))}
					</ul>
					{action.error === null ? (
						<p>Send {them} again, or dismiss to leave workflowy.com as it is.</p>
					) : (
						<p>{action.error.message}</p>
					)}
				</div>
				<button
					className="import-notice-action"
					disabled={action.isPending}
					onClick={() =>
					{
						action.mutate("resend");
					}}
					type="button"
				>
					Send again
				</button>
				<button
					className="import-notice-action"
					disabled={action.isPending}
					onClick={() =>
					{
						action.mutate("dismiss");
					}}
					type="button"
				>
					Dismiss
				</button>
			</div>
		</section>
	);
});
