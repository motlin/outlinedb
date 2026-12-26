import {z} from "zod";
import type {NodeWriter} from "./nodes-shared.js";
import {MoveIntoOwnSubtreeError} from "@outlinedb/shared/cache";
import type {NewTree} from "@outlinedb/shared/internal";
import {MAX_COPY_DEPTH, copySubtree} from "../copy-tree.js";
import type {ServerContext} from "../context.js";
import {defineOp, fail, ok, toJson} from "./define.js";
import {CreatedIdsSchema, MoveNodeResponseSchema, NodeListSchema} from "./schemas.js";
import {CarriedSaveSchema, withCarriedSave} from "./node-save.js";
import type {OpResult} from "./define.js";
import type {BulkTree} from "../../node-types.js";
import
{
	getAdapter,
	getNodeWriter,
	openCopies,
	originalsWithMirrors,
	AfterIdSchema,
	IndexSchema,
	LegacyPositionSchema,
	NodeIdsSchema,
	ParentIdSchema,
	parseParent,
	slotIndex,
	readSiblingDtos,
	resolveMirrorToOriginal,
	resolveNodeId,
} from "./nodes-shared.js";

const MAX_BULK_NODES = 10_000;

const WRITE_CLIENT_REQUIRED = "WORKFLOWY_API_KEY environment variable is required";

const BulkTreeSchema: z.ZodType<BulkTree> = z.lazy(() =>
	z.object(
		{
			name: z.string(),
			note: z.string().optional(),
			completed: z.boolean().optional(),
			layoutMode: z.string().optional(),
			numberedStart: z.number().int().optional(),
			children: z.array(BulkTreeSchema).optional(),
		},
	),
);

/** How many nodes the trees hold, descendants included. */
function countTrees(trees: BulkTree[]): number
{
	return trees.reduce((total, tree) => total + 1 + countTrees(tree.children ?? []), 0);
}

/** The request trees as the adapter's `NewTree`s. */
function toNewTrees(trees: BulkTree[]): NewTree[]
{
	return trees.map((tree) =>
	{
		const children = toNewTrees(tree.children ?? []);
		const metadata: Record<string, unknown> =
		{
			...(tree.layoutMode === undefined
				? {}
				:
					{
						layoutMode: tree.layoutMode,
					}),
			...(tree.numberedStart === undefined
				? {}
				:
					{
						numbered_start: tree.numberedStart,
					}),
		};
		return {
			name: tree.name,
			...(tree.note === undefined
				? {}
				:
					{
						note: tree.note,
					}),
			...(tree.completed === true
				?
					{
						completed: true,
					}
				: {}),
			...(Object.keys(metadata).length === 0
				? {}
				:
					{
						metadata,
					}),
			...(children.length === 0
				? {}
				:
					{
						children,
					}),
		};
	});
}

// POST /api/v1/nodes/trees - Create many trees at one slot with a single bulk_create
export const nodesTrees = defineOp(
	{
		input: z.object(
			{
				parent_id: ParentIdSchema,
				index: IndexSchema,
				after_id: AfterIdSchema,
				trees: z.array(BulkTreeSchema),
			},
		),
		output: CreatedIdsSchema,
		run(ctx, body)
		{
			const parent = parseParent(ctx, body.parent_id);
			if (!parent.ok)
			{
				return fail(
					parent.status,
					{
						error: parent.error,
					},
				);
			}
			const total = countTrees(body.trees);
			if (total > MAX_BULK_NODES)
			{
				return fail(
					400,
					{
						error: `Too many nodes: ${total} (max ${MAX_BULK_NODES})`,
					},
				);
			}
			const slot =
			{
				...(body.index === undefined
					? {}
					:
						{
							index: body.index,
							listed: true,
						}),
				...(body.after_id === undefined
					? {}
					:
						{
							afterId: body.after_id,
						}),
				trees: toNewTrees(body.trees),
			};
			const writer = getNodeWriter(ctx);
			if (!writer)
			{
				return fail(
					500,
					{
						error: WRITE_CLIENT_REQUIRED,
					},
				);
			}
			if (parent.parentId !== null && !ctx.cacheService.getNode(parent.parentId))
			{
				return fail(
					404,
					{
						error: "Parent node not found",
					},
				);
			}
			return ok(
				writer.local.createTreesAt(
					{
						parentId: parent.parentId,
						...slot,
					},
				),
				{
					created: true,
				},
			);
		},
	},
);

// POST /api/v1/nodes/duplicate - Deep-copy items to consecutive slots of a parent, with one bulk_create
export const nodesDuplicate = defineOp(
	{
		input: z.object(
			{
				ids: NodeIdsSchema,
				parent_id: ParentIdSchema,
				index: IndexSchema,
			},
		),
		output: CreatedIdsSchema,
		async run(ctx, body)
		{
			const parent = parseParent(ctx, body.parent_id);
			if (!parent.ok)
			{
				return fail(
					parent.status,
					{
						error: parent.error,
					},
				);
			}
			const writer = getNodeWriter(ctx);
			if (!writer)
			{
				return fail(
					500,
					{
						error: WRITE_CLIENT_REQUIRED,
					},
				);
			}
			if (parent.parentId !== null && !ctx.cacheService.getNode(parent.parentId))
			{
				return fail(
					404,
					{
						error: "Parent node not found",
					},
				);
			}
			const trees: NewTree[] = [];
			const sourceToNew = new Map<string, string>();
			for (const raw of body.ids)
			{
				const resolved = resolveNodeId(ctx, raw);
				if (resolved === null)
				{
					return fail(
						404,
						{
							error: `Node not found: ${raw}`,
						},
					);
				}
				// A mirror duplicates its original's content, with the mirror's own expansion.
				const sourceId = resolveMirrorToOriginal(ctx, resolved);
				const copied = await copySubtree(
					ctx.cacheService,
					sourceId,
					{
						rootCompleted: (ctx.cacheService.getNode(sourceId)?.completedAt ?? null) !== null,
						mirrorOriginals: false,
						originalsWithMirrors: (ids) => originalsWithMirrors(ctx, ids),
						maxItems: ctx.maxCopyItems,
					},
				);
				if (copied === undefined)
				{
					return fail(
						404,
						{
							error: `Node not found: ${raw}`,
						},
					);
				}
				if (!copied.ok)
				{
					return fail(
						400,
						{
							error:
								copied.reason === "tooMany"
									? `Too many nodes: ${copied.count} (max ${copied.limit})`
									: `Too deep: more than ${MAX_COPY_DEPTH} levels`,
						},
					);
				}
				trees.push(copied.tree);
				for (const [source, copy] of copied.sourceToNew)
				{
					sourceToNew.set(source === sourceId ? resolved : source, copy);
				}
			}
			const slot =
			{
				...(body.index === undefined
					? {}
					:
						{
							index: body.index,
							listed: true,
						}),
				trees,
			};
			const created = writer.local.createTreesAt(
				{
					parentId: parent.parentId,
					...slot,
				},
			);
			// A mirror opens the copies of expanded rows, locally with account outbox rows; a standalone copy starts collapsed.
			const adapter = writer.mode === "mirror" ? getAdapter(ctx) : undefined;
			if (adapter)
			{
				openCopies(ctx, adapter, sourceToNew);
			}
			return ok(
				created,
				{
					created: true,
				},
			);
		},
	},
);

/** One block of a move: `ids` (in that order, all cached) land under `parentId` at slot `index`. */
interface MoveBlock
{
	ids: string[];
	rawParent: string | null;
	index: number | undefined;
}

/**
 * Move every block locally in one unit of work, then answer `{nodes}`: the refreshed children of every affected
 * parent.
 */
function moveNodes(
	ctx: ServerContext,
	writer: NodeWriter,
	rawBlocks: MoveBlock[],
): OpResult<z.output<typeof NodeListSchema>>
{
	const blocks:
	{
		ids: string[];
		parentId: string | null;
		index: number | undefined;
		listed: true;
	}[] = [];
	for (const {ids, rawParent, index} of rawBlocks)
	{
		const parent = parseParent(ctx, rawParent);
		if (!parent.ok)
		{
			return fail(
				parent.status,
				{
					error: parent.error,
				},
			);
		}
		if (parent.parentId !== null && !ctx.cacheService.getNode(parent.parentId))
		{
			return fail(
				404,
				{
					error: "Parent node not found",
				},
			);
		}
		blocks.push(
			{
				ids,
				parentId: parent.parentId,
				index,
				listed: true,
			},
		);
	}
	const oldParents = blocks.flatMap(({ids}) => ids.map((id) => ctx.cacheService.getNode(id)?.parentId ?? null));

	try
	{
		writer.local.moveBlocks(blocks);
	}
	catch (error)
	{
		if (error instanceof MoveIntoOwnSubtreeError)
		{
			return fail(
				400,
				{
					error: error.message,
				},
			);
		}
		throw error;
	}

	return ok(
		toJson(
			{
				nodes: readSiblingDtos(ctx, [...oldParents, ...blocks.map(({parentId}) => parentId)]),
			},
		),
	);
}

const MoveBlockSchema = z.object(
	{
		ids: NodeIdsSchema,
		parent_id: ParentIdSchema,
		index: IndexSchema,
	},
);

// POST /api/v1/nodes/move - Move a block of nodes, in the given order, to an exact `index`.
// `index` is a slot among ALL of the target parent's current children in order, the moved
// nodes included (counted before removal): the block lands right before the child now at
// `index`; omitted or >= the child count = bottom. Same contract as `MoveToInput.index`.
// `{moves: [block, ...]}` moves several blocks in order, each slot counted against the
// outline the earlier blocks leave, in one internal-API push.
export const nodesMove = defineOp(
	{
		input: z.union([
			MoveBlockSchema,
			z.object(
				{
					moves: z.array(MoveBlockSchema).min(1),
				},
			),
		]),
		output: NodeListSchema,
		run(ctx, body)
		{
			const writer = getNodeWriter(ctx);
			if (!writer)
			{
				return fail(
					500,
					{
						error: WRITE_CLIENT_REQUIRED,
					},
				);
			}
			const blocks: MoveBlock[] = [];
			for (const block of "moves" in body ? body.moves : [body])
			{
				const ids: string[] = [];
				for (const rawId of block.ids)
				{
					const id = resolveNodeId(ctx, rawId);
					if (id === null || !ctx.cacheService.getNode(id))
					{
						return fail(
							404,
							{
								error: `Node not found: ${rawId}`,
							},
						);
					}
					ids.push(id);
				}
				blocks.push(
					{
						ids,
						rawParent: block.parent_id,
						index: block.index,
					},
				);
			}
			return moveNodes(ctx, writer, blocks);
		},
	},
);

// POST /api/v1/nodes/:id/move - Move a node to an exact `index` under a parent (omitted = bottom).
// `index` counts the moved node when it stays under the same parent (slot before removal):
// among a,b,c,d, moving b below c is `index: 3`, not 2. Same contract as `MoveToInput.index`.
export const nodesMoveOne = defineOp(
	{
		input: z.object(
			{
				id: z.string(),
				parent_id: ParentIdSchema,
				index: IndexSchema,
				position: LegacyPositionSchema,
				save: CarriedSaveSchema,
			},
		),
		output: MoveNodeResponseSchema,
		async run(ctx, body)
		{
			const writer = getNodeWriter(ctx);
			if (!writer)
			{
				return fail(
					500,
					{
						error: WRITE_CLIENT_REQUIRED,
					},
				);
			}
			const id = resolveNodeId(ctx, body.id);
			const {result, carried} = await withCarriedSave(ctx, writer, body.save, () =>
				id === null || !ctx.cacheService.getNode(id)
					? fail(
							404,
							{
								error: "Node not found",
							},
						)
					: moveNodes(ctx, writer, [
							{
								ids: [id],
								rawParent: body.parent_id,
								index: slotIndex(body.index, body.position),
							},
						]),
			);
			return result.ok
				? ok(
						toJson(
							{
								...result.value,
								...carried,
							},
						),
					)
				: result;
		},
	},
);
