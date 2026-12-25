import type {MirrorsResponse} from "../../node-types.js";
import type {ViewState} from "../undo-history.js";
import {runInUndoBatch} from "../undo-batch.js";

/** Lodash `truncate(text, {length})`: longer text keeps `length - 3` characters and an ellipsis. */
export function lodashTruncate(text: string, length: number): string
{
	return text.length <= length ? text : `${text.slice(0, length - 3)}...`;
}

/** Upstream's "Delete Original and Linked copies" deletes the mirrors first so the original is never promoted. */
export function deletionOrder(data: MirrorsResponse): string[]
{
	return [
		...data.mirrors.filter((location) => !location.isOriginal),
		...data.mirrors.filter((l) => l.isOriginal),
	].map((location) => location.id);
}

/** Delete every location in {@link deletionOrder}, one at a time, as one undo step. A failed delete ends it, so the original never goes while a mirror could take it over. */
export async function deleteAllLocations(
	data: MirrorsResponse,
	deleteOne: (id: string) => Promise<unknown>,
	captureView: () => ViewState,
): Promise<void>
{
	await runInUndoBatch(captureView, async () =>
	{
		for (const id of deletionOrder(data))
		{
			// oxlint-disable-next-line no-await-in-loop -- the mirrors go before the original
			await deleteOne(id);
		}
	});
}
