interface KeyLikeEvent
{
	key: string;
	preventDefault: () => void;
	stopPropagation: () => void;
	currentTarget:
	{
		click: () => void;
	};
}

/** Upstream's IconButton key handling: Enter or Space activates the div like a native button. */
export function iconButtonKeyDown(event: KeyLikeEvent, disabled: boolean): void
{
	if (disabled || (event.key !== "Enter" && event.key !== " "))
	{
		return;
	}
	event.preventDefault();
	event.stopPropagation();
	event.currentTarget.click();
}
