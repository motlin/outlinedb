import type {LocalUpdateInput} from "@outlinedb/shared/cache";
import type {SaveEffects, UpdateNodeResponse} from "../../node-types.js";
import {backlinksNeedSync} from "../backlinks.js";
import type {ServerContext} from "../context.js";
import {readNodeDto, saveEffects} from "./nodes-shared.js";
import type {NodeWriter} from "./nodes-shared.js";

/** A save that has been written: the row to answer with, and what else it changed. */
interface WrittenSave
{
	rowId: string;
	effects: SaveEffects;
}

/** Write one node's edit and bring its backlinks in step. The node must exist. */
export function saveNode(ctx: ServerContext, writer: NodeWriter, id: string, input: LocalUpdateInput): WrittenSave
{
	const {cacheService} = ctx;
	const {name, note} = input;
	// Text lives on a mirror's original, which is the backlink source.
	const sourceId = cacheService.getMirrorOriginal(id) ?? id;
	const before = cacheService.getNode(sourceId);
	const effects = saveEffects(ctx, before, name, note ?? undefined);
	writer.local.updateNode(id, input);
	const beforeText = `${before?.name ?? ""} ${before?.note ?? ""}`;
	const afterText = `${name ?? before?.name ?? ""} ${note ?? before?.note ?? ""}`;
	const synced =
		(name !== undefined || note !== undefined) && backlinksNeedSync(ctx, sourceId, beforeText, afterText)
			? writer.local.syncBacklinks([sourceId])
			: undefined;
	// Dropping a backlink row's own link removes that row: its source holds the saved text.
	const rowRemoved = synced?.deleted.some((item) => item.id === id) === true;
	return {
		rowId: rowRemoved ? sourceId : id,
		effects:
		{
			...effects,
			backlinkTargets: [
				...new Set([
					...effects.backlinkTargets,
					...(synced?.created ?? []).map((item) => item.targetId),
					...(synced?.deleted ?? []).map((item) => item.targetId),
				]),
			],
		},
	};
}

/** The answer to a written save; undefined when the row is gone. */
export function savedResponse(ctx: ServerContext, saved: WrittenSave): UpdateNodeResponse | undefined
{
	const node = readNodeDto(ctx, saved.rowId);
	return node === undefined
		? undefined
		:
			{
				node,
				effects: saved.effects,
			};
}
