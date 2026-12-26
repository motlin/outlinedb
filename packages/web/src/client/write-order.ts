import type {UpdateNodeResponse} from "../node-types.js";

/** The last write in line; the next one starts once it settles, whether it succeeded or failed. */
let tail: Promise<unknown> = Promise.resolve();

/**
 * Sends node writes one at a time in issue order, so an undo replay and a text save racing on a slow
 * network reach the server in the order the user made them rather than whichever answers first.
 */
export async function serializeWrite<T>(write: () => Promise<T>): Promise<T>
{
	const run = tail.then(write);
	tail = run.catch(() => {});
	return run;
}

/** Text a command's request can carry, as the server's `save` field takes it. */
export interface CarriedSave
{
	id: string;
	name?: string | undefined;
	note?: string | undefined;
}

/** A text save, identified by its mutation's variables. */
interface TextSave
{
	key: object;
	request: CarriedSave;
	/** Sends it in a request of its own. */
	send: () => Promise<UpdateNodeResponse>;
}

/** The latest text save while it waits in line, which the next command may carry. */
let unsent: TextSave | undefined;
/** Each command's carried save, by the command's variables, and how to answer it. */
const carriedBy = new WeakMap<
	object,
	{
		save: TextSave;
		answer: (saved: Promise<UpdateNodeResponse>) => void;
	}
>();
/** The answers of the saves some command carries, by the save's variables. */
const carriedAnswers = new WeakMap<object, Promise<UpdateNodeResponse>>();

/** Note a text save in the call that issues it, so a command issued before it is sent can carry it. */
export function trackUnsentSave(key: object, request: CarriedSave, send: () => Promise<UpdateNodeResponse>): void
{
	unsent =
	{
		key,
		request,
		send,
	};
}

/**
 * Let `command` (its mutation's variables) carry the text save still waiting to be sent, if any: the server writes both
 * in one transaction, where two requests could land in one millisecond and be refused.
 */
export function carrySave(command: object): void
{
	if (unsent === undefined)
	{
		return;
	}
	const save = unsent;
	unsent = undefined;
	carriedAnswers.set(
		save.key,
		new Promise((resolve) =>
		{
			carriedBy.set(
				command,
				{
					save,
					answer: resolve,
				},
			);
		}),
	);
}

/** Send a tracked save in its turn, or answer it from the command that carries it. */
export async function sendSave(key: object, send: () => Promise<UpdateNodeResponse>): Promise<UpdateNodeResponse>
{
	const {answer} = await serializeWrite(async () =>
	{
		const carried = carriedAnswers.get(key);
		if (carried !== undefined)
		{
			// The command carrying it is behind this in line, so give up the turn rather than wait for it here.
			return {
				answer: carried,
			};
		}
		if (unsent?.key === key)
		{
			unsent = undefined;
		}
		const own = send();
		await own;
		return {
			answer: own,
		};
	});
	return answer;
}

/**
 * {@link serializeWrite} for a command that may carry a save. When the command fails, or its answer lacks the save, the
 * save goes by itself before the next write in line, so the typed text is kept and never lands over a later save.
 */
export async function serializeCommand<
	T extends
	{
		saved?: UpdateNodeResponse | undefined;
	},
>(command: object, write: (save: CarriedSave | undefined) => Promise<T>): Promise<T>
{
	return serializeWrite(async () =>
	{
		const carried = carriedBy.get(command);
		if (carried === undefined)
		{
			return write(undefined);
		}
		carriedBy.delete(command);
		let saved: UpdateNodeResponse | undefined;
		try
		{
			const result = await write(carried.save.request);
			({saved} = result);
			return result;
		}
		finally
		{
			const answer = saved === undefined ? carried.save.send() : Promise.resolve(saved);
			carried.answer(answer);
			await answer.catch(() => {});
		}
	});
}
