import {z} from "zod";
import type {BatchResponse} from "../../node-types.js";
import type {ServerContext} from "../context.js";
import {fail, defineOp, ok} from "./define.js";
import type {Json, OpResult} from "./define.js";
import {withNodeWriter} from "./node-write-op.js";
import type {NodeWriter} from "./nodes-shared.js";
import {nodesMove, nodesMoveOne} from "./nodes-tree.js";
import {nodesComplete, nodesCreate, nodesDelete, nodesRestore, nodesUncomplete, nodesUpdate} from "./nodes-write.js";
import {BatchResponseSchema} from "./schemas.js";

const MAX_BATCH_WRITES = 500;

const batchedWrite = z.discriminatedUnion("op", [
	z.object(
		{
			op: z.literal("nodes.create"),
			input: nodesCreate.input,
		},
	),
	z.object(
		{
			op: z.literal("nodes.update"),
			input: nodesUpdate.input,
		},
	),
	z.object(
		{
			op: z.literal("nodes.complete"),
			input: nodesComplete.input,
		},
	),
	z.object(
		{
			op: z.literal("nodes.uncomplete"),
			input: nodesUncomplete.input,
		},
	),
	z.object(
		{
			op: z.literal("nodes.moveOne"),
			input: nodesMoveOne.input,
		},
	),
	z.object(
		{
			op: z.literal("nodes.move"),
			input: nodesMove.input,
		},
	),
	z.object(
		{
			op: z.literal("nodes.delete"),
			input: nodesDelete.input,
		},
	),
	z.object(
		{
			op: z.literal("nodes.restore"),
			input: nodesRestore.input,
		},
	),
]);

type BatchedWrite = z.output<typeof batchedWrite>;

function runWrite(ctx: ServerContext, writer: NodeWriter, write: BatchedWrite): OpResult<Json>
{
	switch (write.op)
	{
		case "nodes.create":
			return nodesCreate.write(ctx, writer, write.input);
		case "nodes.update":
			return nodesUpdate.write(ctx, writer, write.input);
		case "nodes.complete":
			return nodesComplete.write(ctx, writer, write.input);
		case "nodes.uncomplete":
			return nodesUncomplete.write(ctx, writer, write.input);
		case "nodes.moveOne":
			return nodesMoveOne.write(ctx, writer, write.input);
		case "nodes.move":
			return nodesMove.write(ctx, writer, write.input);
		case "nodes.delete":
			return nodesDelete.write(ctx, writer, write.input);
		case "nodes.restore":
		default:
			return nodesRestore.write(ctx, writer, write.input);
	}
}

/**
 * A delete keeps the row as its last version, which a later restore brings back. An edit made in the same transaction
 * never becomes a version once the row ends there, so a restore would lose it.
 */
function deletesComeFirst(writes: readonly BatchedWrite[]): boolean
{
	const firstOther = writes.findIndex(({op}) => op !== "nodes.delete");
	return firstOther === -1 || !writes.slice(firstOther).some(({op}) => op === "nodes.delete");
}

// POST /api/v1/nodes/batch - Run unrelated writes in order in one transaction, answering each. A write that fails
// changes nothing and leaves the others in place, as if each had been sent by itself.
export const nodesBatch = defineOp(
	{
		input: z.object(
			{
				writes: z.array(batchedWrite).min(1).max(MAX_BATCH_WRITES),
			},
		),
		output: BatchResponseSchema,
		run(ctx, {writes})
		{
			if (!deletesComeFirst(writes))
			{
				return fail(
					400,
					{
						error: "A batch's deletes must come before its other writes",
					},
				);
			}
			return withNodeWriter(ctx, (writer) =>
				ok(
					{
						results: writes.map((write): BatchResponse["results"][number] =>
						{
							let result: OpResult<Json>;
							try
							{
								result = writer.local.attempt(() => runWrite(ctx, writer, write));
							}
							catch (error)
							{
								console.error(`Op ${write.op} failed in a batch`, error);
								result = fail(
									500,
									{
										error: "Internal Server Error",
									},
								);
							}
							return result.ok
								?
									{
										ok: true,
										value: result.value,
									}
								:
									{
										ok: false,
										status: result.status,
										body: result.body,
									};
						}),
					},
				),
			);
		},
	},
);
