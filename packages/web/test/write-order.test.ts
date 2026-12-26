import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {queueWrite, serializeWrite} from "../src/client/write-order.js";
import type {QueuedWrite} from "../src/client/write-order.js";

/** A request the fake server holds until the test answers it. */
interface Held
{
	path: string;
	writes: string[];
	answer(respond?: (id: string) => object): void;
}

let held: Held[] = [];

/** A write named after its row; `alone` stands for its own REST request. */
function write(op: QueuedWrite<string>["op"], id: string): QueuedWrite<string>
{
	return {
		op,
		input:
		{
			id,
		},
		failure: "Failed to write",
		alone: async () =>
			new Promise((resolve) =>
			{
				held.push(
					{
						path: "alone",
						writes: [`${op} ${id}`],
						answer: () =>
						{
							resolve(id);
						},
					},
				);
			}),
	};
}

const ok = (id: string) => (
{
	ok: true,
	value: id,
});

/** Lets everything queued so far reach the wire. */
const settle = async () =>
	new Promise<void>((resolve) =>
	{
		setTimeout(resolve, 5);
	});

/** What is on the wire now, taken off it. */
function onWire(): Held[]
{
	return held.splice(0);
}

const names = (requests: Held[]) => requests.map(({path, writes}) => [path, ...writes]);

describe("queueWrite", () =>
{
	beforeEach(() =>
	{
		held = [];
		vi.stubGlobal(
			"fetch",
			async (
				path: string,
				init:
				{
					body: string;
				},
			) =>
				new Promise<Response>((resolve) =>
				{
					const {writes} = JSON.parse(init.body) as
					{
						writes:
						{
							op: string;
							input:
							{
								id: string;
							};
						}[];
					};
					held.push(
						{
							path,
							writes: writes.map(({op, input}) => `${op} ${input.id}`),
							answer: (respond = ok) =>
							{
								resolve(
									Response.json(
										{
											results: writes.map(({input}) => respond(input.id)),
										},
									),
								);
							},
						},
					);
				}),
		);
	});

	afterEach(() =>
	{
		vi.unstubAllGlobals();
	});

	it("sends one write by itself, and everything issued while it is in flight together", async () =>
	{
		const first = queueWrite(write("nodes.update", "a"));
		await settle();
		const later = ["b", "c", "d"].map(async (id) => queueWrite(write("nodes.complete", id)));
		await settle();
		const [alone, ...none] = onWire() as [Held, ...Held[]];
		alone.answer();
		await settle();
		const together = onWire();
		together[0]?.answer();

		await expect(Promise.all([first, ...later])).resolves.toStrictEqual(["a", "b", "c", "d"]);
		expect([names([alone]), none, names(together)]).toStrictEqual([
			[["alone", "nodes.update a"]],
			[],
			[["/api/v1/nodes/batch", "nodes.complete b", "nodes.complete c", "nodes.complete d"]],
		]);
	});

	it("sends a save and the command issued right after it in one request", async () =>
	{
		const save = queueWrite(write("nodes.update", "a"));
		await Promise.resolve();
		const move = queueWrite(write("nodes.moveOne", "a"));
		await settle();
		const requests = onWire();
		requests[0]?.answer();

		await Promise.all([save, move]);
		expect(names(requests)).toStrictEqual([["/api/v1/nodes/batch", "nodes.update a", "nodes.moveOne a"]]);
	});

	it("fails only the write the server refused, keeping its status", async () =>
	{
		const good = queueWrite(write("nodes.update", "a"));
		const refused = queueWrite(write("nodes.moveOne", "b"));
		await settle();
		onWire()[0]?.answer((id) =>
			id === "b"
				?
					{
						ok: false,
						status: 404,
						body:
						{
							error: "Node not found",
						},
					}
				: ok(id),
		);

		await expect(good).resolves.toBe("a");
		await expect(refused).rejects.toMatchObject(
			{
				status: 404,
				message: "Failed to write: Node not found",
			},
		);
	});

	it("starts a new request for a delete that follows another write", async () =>
	{
		const all = [
			queueWrite(write("nodes.delete", "a")),
			queueWrite(write("nodes.update", "b")),
			queueWrite(write("nodes.delete", "b")),
			queueWrite(write("nodes.delete", "c")),
		];
		await settle();
		const first = onWire();
		first[0]?.answer();
		await settle();
		const second = onWire();
		second[0]?.answer();

		await Promise.all(all);
		expect(names([...first, ...second])).toStrictEqual([
			["/api/v1/nodes/batch", "nodes.delete a", "nodes.update b"],
			["/api/v1/nodes/batch", "nodes.delete b", "nodes.delete c"],
		]);
	});

	it("puts a create ahead of a waiting write that names its row", async () =>
	{
		const save = queueWrite(
			{
				...write("nodes.update", "n"),
				needs: ["n"],
			},
		);
		const create = queueWrite(
			{
				...write("nodes.create", "n"),
				creates: "n",
			},
		);
		await settle();
		const requests = onWire();
		requests[0]?.answer();

		await Promise.all([save, create]);
		expect(names(requests)).toStrictEqual([["/api/v1/nodes/batch", "nodes.create n", "nodes.update n"]]);
	});

	it("keeps a replay in its turn between queued writes", async () =>
	{
		const before = queueWrite(write("nodes.update", "a"));
		const replay = serializeWrite(async () => write("nodes.update", "replay").alone());
		const after = queueWrite(write("nodes.update", "b"));
		const sent: string[][] = [];
		for (let turn = 0; turn < 3; turn += 1)
		{
			// oxlint-disable-next-line no-await-in-loop -- each turn starts once the one before is answered
			await settle();
			const requests = onWire();
			sent.push(...names(requests));
			requests[0]?.answer();
		}

		await Promise.all([before, replay, after]);
		expect(sent).toStrictEqual([
			["alone", "nodes.update a"],
			["alone", "nodes.update replay"],
			["alone", "nodes.update b"],
		]);
	});

	it("runs the next write after one that could not be sent", async () =>
	{
		const failed = queueWrite(
			{
				...write("nodes.update", "a"),
				alone: async () => Promise.reject(new Error("offline")),
			},
		);
		const next = serializeWrite(async () => Promise.resolve("ok"));

		await expect(failed).rejects.toThrow("offline");
		await expect(next).resolves.toBe("ok");
	});
});
