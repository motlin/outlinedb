import type {MirrorsResponse} from "../../node-types.js";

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
