/**
 * Expansion PATCHes whose reply has not arrived yet. The server owns expansion: an outline view load expands the rows
 * the account has stored as expanded, so it waits for the saves sent before it that can change its walk.
 */
interface PendingSave
{
	/** The expansion keys the save changes, or null when it replaces a whole stored set. */
	keys: readonly string[] | null;
}

const saves = new Map<Promise<void>, PendingSave>();

/** Track `save`, which changes the expansion `keys` (null for a whole-set replace), until it settles. */
export function trackExpansionSave(save: Promise<void>, keys: readonly string[] | null): void
{
	saves.set(
		save,
		{
			keys,
		},
	);
	void save.finally(() =>
	{
		saves.delete(save);
	});
}

/**
 * Wait until every expansion save sent so far that can change the walk of a view rooted at `rootKey` has settled,
 * failed or not. The walk lists the root's children whatever the root's own stored state, so a save that changes only
 * the root's key is skipped: expanding a row loads its subtree without first waiting a round trip for that expand's own
 * save. A null `rootKey` (Home) waits for every save.
 */
export async function expansionSaved(rootKey: string | null): Promise<void>
{
	const relevant = [...saves].filter(
		([, {keys}]) => rootKey === null || keys === null || keys.some((key) => key !== rootKey),
	);
	await Promise.allSettled(relevant.map(async ([save]) => save));
}
