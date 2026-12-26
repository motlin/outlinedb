import type {z} from "zod";
import type {ServerContext} from "../context.js";
import {defineOp, fail} from "./define.js";
import type {Json, OpResult, TypedOpDefinition} from "./define.js";
import {getNodeWriter} from "./nodes-shared.js";
import type {NodeWriter} from "./nodes-shared.js";

const WRITE_CLIENT_REQUIRED = "WORKFLOWY_API_KEY environment variable is required";

/**
 * An op that writes nodes. Its `write` is synchronous, so it runs inside a transaction: its own when the op is called
 * by itself, or one shared with the other writes of a `nodes.batch`. It refuses by its result before writing anything.
 */
export interface NodeWriteDefinition<S extends z.ZodType, O extends z.ZodType<Json>>
{
	input: S;
	output: O & z.ZodType<z.output<O>>;
	write: (ctx: ServerContext, writer: NodeWriter, input: z.output<S>) => OpResult<z.output<O>>;
}

export type NodeWriteOp<S extends z.ZodType, O extends z.ZodType<Json>> = TypedOpDefinition<S, O> &
	NodeWriteDefinition<S, O>;

/** Run `work` with the context's writer in one unit of work, or answer 500 when the context cannot write. */
export function withNodeWriter<T extends Json>(
	ctx: ServerContext,
	work: (writer: NodeWriter) => OpResult<T>,
): OpResult<T>
{
	const writer = getNodeWriter(ctx);
	return writer === undefined
		? fail(
				500,
				{
					error: WRITE_CLIENT_REQUIRED,
				},
			)
		: writer.local.inOneUnit(() => work(writer));
}

export function defineNodeWrite<S extends z.ZodType, O extends z.ZodType<Json>>(
	definition: NodeWriteDefinition<S, O>,
): NodeWriteOp<S, O>
{
	return {
		...defineOp(
			{
				input: definition.input,
				output: definition.output,
				run: (ctx, input) => withNodeWriter(ctx, (writer) => definition.write(ctx, writer, input)),
			},
		),
		write: definition.write,
	};
}
