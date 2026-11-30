/** Upstream's hamburger hover peek: the drawer closes this long after the pointer leaves the hamburger. */
const PEEK_CLOSE_DELAY_MS = 200;

export interface PeekControllerOptions
{
	open: () => void;
	close: () => void;
	/** True while the pointer is over the left bar itself, which keeps the drawer open. */
	isHovered: () => boolean;
}

/**
 * Hamburger hover peek: enter cancels any pending close and opens the drawer; leave closes it
 * 200ms later unless the pointer has moved onto the left bar by then.
 */
export function createPeekController({open, close, isHovered}: PeekControllerOptions)
{
	let closeTimer: ReturnType<typeof setTimeout> | undefined;
	const cancel = () =>
	{
		clearTimeout(closeTimer);
		closeTimer = undefined;
	};
	return {
		enter: () =>
		{
			cancel();
			open();
		},
		leave: () =>
		{
			cancel();
			closeTimer = setTimeout(() =>
			{
				closeTimer = undefined;
				if (!isHovered())
				{
					close();
				}
			}, PEEK_CLOSE_DELAY_MS);
		},
		dispose: cancel,
	};
}
