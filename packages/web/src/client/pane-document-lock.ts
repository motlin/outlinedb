const LOCK_CLASSES = ["overflow-hidden", "print:overflow-visible"];

/**
 * Upstream's pane workspace (`Yp2`) locks the document while panes are open: html gets `overflow-hidden
 * print:overflow-visible` and the window scrolls home, so no page scrollbar narrows the workspace. Returns the unlock.
 */
export function lockDocumentForPanes(): () => void
{
	const html = document.documentElement;
	html.classList.add(...LOCK_CLASSES);
	window.scrollTo(
		{
			top: 0,
			left: 0,
			behavior: "instant",
		},
	);
	return () =>
	{
		html.classList.remove(...LOCK_CLASSES);
	};
}
