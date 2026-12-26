import type {BatchResponse} from "../node-types.js";
import {readJson} from "./read-json.js";
import {RequestStatusError, toRequestStatusError} from "./request-error.js";

/** A node write the server can run in one transaction with others. */
export interface QueuedWrite<T>
{
	op:
		| "nodes.create"
		| "nodes.update"
		| "nodes.complete"
		| "nodes.uncomplete"
		| "nodes.moveOne"
		| "nodes.move"
		| "nodes.delete"
		| "nodes.restore";
	/** The op's input, as a batch sends it. */
	input: object;
	/** How a refusal's message starts. */
	failure: string;
	/** Sends it as a request of its own, when nothing else waits with it. */
	alone: () => Promise<T>;
	/** The row a create makes under a client-generated id. */
	creates?: string | undefined;
	/** The rows and parents it names, whose creates must go first. */
	needs?: readonly (string | null)[];
}

interface Turn
{
	/** Undefined for work that needs a turn to itself. */
	write: QueuedWrite<unknown> | undefined;
	run: () => Promise<unknown>;
	resolve: (value: unknown) => void;
	reject: (error: unknown) => void;
}

/** The server takes at most 500; a longer queue goes in several requests. */
const MAX_BATCH_WRITES = 200;

const queue: Turn[] = [];
let scheduled = false;

/** Take the turns to run next: one that must run alone, or every write from the front that can share a transaction. */
function takeTurns(): Turn[]
{
	let count = 0;
	let onlyDeletes = true;
	for (const {write} of queue)
	{
		// The server refuses a delete after another write in one transaction: undoing it would lose that write.
		if (write === undefined || count === MAX_BATCH_WRITES || (write.op === "nodes.delete" && !onlyDeletes))
		{
			break;
		}
		onlyDeletes &&= write.op === "nodes.delete";
		count += 1;
	}
	return queue.splice(0, Math.max(count, 1));
}

async function sendBatch(turns: readonly Turn[]): Promise<void>
{
	const writes = turns.flatMap(({write}) => (write === undefined ? [] : [write]));
	const response = await fetch(
		"/api/v1/nodes/batch",
		{
			method: "POST",
			headers:
			{
				"Content-Type": "application/json",
			},
			body: JSON.stringify(
				{
					writes: writes.map(({op, input}) => (
					{
						op,
						input,
					})),
				},
			),
		},
	);
	if (!response.ok)
	{
		throw await toRequestStatusError("Failed to save changes", response);
	}
	const {results} = await readJson<BatchResponse>(response);
	for (const [index, turn] of turns.entries())
	{
		const result = results[index];
		if (result?.ok === true)
		{
			turn.resolve(result.value);
			continue;
		}
		const body = result?.body;
		const detail =
			typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
				? body.error
				: "no answer";
		turn.reject(new RequestStatusError(result?.status ?? 500, `${turn.write?.failure ?? ""}: ${detail}`));
	}
}

async function runTurns(turns: readonly Turn[]): Promise<void>
{
	const [only, ...others] = turns;
	try
	{
		if (only !== undefined && others.length === 0)
		{
			only.resolve(await only.run());
			return;
		}
		await sendBatch(turns);
	}
	catch (error)
	{
		for (const turn of turns)
		{
			turn.reject(error);
		}
	}
}

/** Resolves in a task of its own, without the few milliseconds browsers add to a nested timer. */
async function nextTask(): Promise<void>
{
	const {port1, port2} = new MessageChannel();
	await new Promise<void>((resolve) =>
	{
		port1.addEventListener(
			"message",
			() =>
			{
				resolve();
			},
			{
				once: true,
			},
		);
		port1.start();
		port2.postMessage(null);
	});
	port1.close();
}

async function drain(): Promise<void>
{
	// A task, not a microtask: a command's mutation takes a few microtasks longer to get here than the save issued just before it.
	if (queue[0]?.write !== undefined)
	{
		await nextTask();
	}
	while (queue.length > 0)
	{
		// oxlint-disable-next-line no-await-in-loop -- one request at a time is the point
		await runTurns(takeTurns());
	}
	scheduled = false;
}

async function enqueue(write: QueuedWrite<unknown> | undefined, run: () => Promise<unknown>): Promise<unknown>
{
	return new Promise((resolve, reject) =>
	{
		const turn: Turn =
		{
			write,
			run,
			resolve,
			reject,
		};
		const created = write?.creates;
		const dependent =
			created === undefined ? -1 : queue.findIndex((waiting) => waiting.write?.needs?.includes(created) === true);
		queue.splice(dependent === -1 ? queue.length : dependent, 0, turn);
		if (!scheduled)
		{
			scheduled = true;
			void drain();
		}
	});
}

/**
 * Sends node writes in issue order, one request at a time. Writes issued while a request is in flight wait and go out
 * together in the next one, which the server runs in one transaction: fewer requests, and no two transactions close
 * enough together to land on one timestamp.
 */
export async function queueWrite<T>(write: QueuedWrite<T>): Promise<T>
{
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the batch answers each op with the value its own endpoint answers
	return (await enqueue(write, write.alone)) as T;
}

/** Runs `work` in its turn among the queued writes, by itself: undo replays, and copies the batch endpoint does not take. */
export async function serializeWrite<T>(work: () => Promise<T>): Promise<T>
{
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the turn resolves with what `work` answers
	return (await enqueue(undefined, work)) as T;
}
