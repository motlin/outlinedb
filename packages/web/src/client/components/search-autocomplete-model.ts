const AUTOCOMPLETE_BASE_CLASS =
	"menu [&.menu.flyout]:m-0 [&.menu.flyout]:-mt-px [&.menu.flyout]:box-border [&.menu.flyout]:border-solid [&.menu.flyout]:border-t-0 [&.menu.flyout]:rounded-[16px] [&.menu.flyout]:rounded-tl-none [&.menu.flyout]:rounded-tr-none [&.menu.flyout]:shadow-none ";

/** Upstream's flyout class: the tint border once a query is committed, else a class with no shipped rule. */
export function autocompleteClassName(committed: boolean): string
{
	return `${AUTOCOMPLETE_BASE_CLASS}${committed ? "[&.menu.flyout]:border-[var(--wf-border-tint)]" : "[&.menu.flyout]:border-primary-x"}`;
}
