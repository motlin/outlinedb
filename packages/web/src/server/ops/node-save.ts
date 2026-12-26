import {z} from "zod";
import type {LocalUpdateInput} from "@outlinedb/shared/cache";
import type {SaveEffects, UpdateNodeResponse} from "../../node-types.js";
import {backlinksNeedSync} from "../backlinks.js";
import type {ServerContext} from "../context.js";
import {readNodeDto, resolveNodeId, saveEffects} from "./nodes-shared.js";
import type {NodeWriter} from "./nodes-shared.js";

/** Text typed just before a command, which the command's request carries so both land in one unit of work. */
export const CarriedSaveSchema = z
	.object(
		{
			id: z.string(),
			name: z.string().optional(),
			note: z.string().optional(),
		},
	)
	.optional();

type CarriedSave = z.output<typeof CarriedSaveSchema>;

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

/** The answer to a written save, read back once its unit of work has committed; undefined when the row is gone. */
export async function savedResponse(ctx: ServerContext, saved: WrittenSave): Promise<UpdateNodeResponse | undefined>
{
	const node = await readNodeDto(ctx, saved.rowId);
	return node === undefined
		? undefined
		:
			{
				node,
				effects: saved.effects,
			};
}

/**
 * Run a command and the save its request carries, the save first, in one unit of work, so a row both change gets one
 * new version. Answers the command's result and the `saved` field of its response, absent when the request carries no
 * save or the saved node no longer exists. A command that refuses by its result leaves the save in place.
 */
export async function withCarriedSave<T>(
	ctx: ServerContext,
	writer: NodeWriter,
	save: CarriedSave,
	command: () => T,
): Promise<
{
	result: T;
	carried:
	{
		saved?: UpdateNodeResponse;
	};
}>
{
	const {written, result} = writer.local.inOneUnit(() =>
	{
		const id = save === undefined ? null : resolveNodeId(ctx, save.id);
		return {
			written:
				save === undefined || id === null || !ctx.cacheService.getNode(id)
					? undefined
					: saveNode(
							ctx,
							writer,
							id,
							{
								...(save.name === undefined
									? {}
									:
										{
											name: save.name,
										}),
								...(save.note === undefined
									? {}
									:
										{
											note: save.note,
										}),
							},
						),
			result: command(),
		};
	});
	const saved = written === undefined ? undefined : await savedResponse(ctx, written);
	return {
		result,
		carried:
			saved === undefined
				? {}
				:
					{
						saved,
					},
	};
}
