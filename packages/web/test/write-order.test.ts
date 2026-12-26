import {describe, expect, it} from "vite-plus/test";
import type {UpdateNodeResponse} from "../src/node-types.js";
import {carrySave, sendSave, serializeCommand, serializeWrite, trackUnsentSave} from "../src/client/write-order.js";

/** A save's answer whose row is named after how it was sent. */
function answered(name: string): UpdateNodeResponse
{
	return {
		node:
		{
			id: "a",
			parent_id: null,
			name,
			note: null,
			priority: 0,
			data:
			{
				layoutMode: null,
			},
			createdAt: null,
			modifiedAt: null,
			completedAt: null,
		},
		effects:
		{
			backlinkTargets: [],
			dates: false,
		},
	};
}

/** Issues a save of "typed" as a mutation does: tracked in the call, sent in a later microtask. */
function issueSave(sent: unknown[])
{
	const request =
	{
		id: "a",
		name: "typed",
	};
	const send = async () =>
	{
		sent.push("alone");
		return Promise.resolve(answered("alone"));
	};
	trackUnsentSave(request, request, send);
	return {
		request,
		answer: async () => sendSave(request, send),
	};
}

describe("carrySave", () =>
{
	it("hands an unsent save to the command issued right after it, which answers both in one write", async () =>
	{
		const sent: unknown[] = [];
		const save = issueSave(sent);
		const command = {};
		carrySave(command);
		const saved = save.answer();
		const moved = serializeCommand(command, async (carried) =>
		{
			sent.push(carried);
			return Promise.resolve(
				{
					saved: answered("carried"),
				},
			);
		});

		await expect(Promise.all([saved, moved])).resolves.toStrictEqual([
			answered("carried"),
			{
				saved: answered("carried"),
			},
		]);
		expect(sent).toStrictEqual([save.request]);
	});

	it("sends the save by itself, ahead of later writes, when the command carrying it fails", async () =>
	{
		const sent: unknown[] = [];
		const save = issueSave(sent);
		const command = {};
		carrySave(command);
		const saved = save.answer();
		const moved = serializeCommand(command, async () => Promise.reject(new Error("refused")));
		const later = serializeWrite(async () => Promise.resolve(sent.push("later")));

		await expect(moved).rejects.toThrow("refused");
		await expect(saved).resolves.toStrictEqual(answered("alone"));
		await later;
		expect(sent).toStrictEqual(["alone", "later"]);
	});

	it("does not carry a save that was already sent", async () =>
	{
		const sent: unknown[] = [];
		await issueSave(sent).answer();
		const command = {};
		carrySave(command);
		await serializeCommand(command, async (carried) =>
		{
			sent.push(carried);
			return Promise.resolve({});
		});

		expect(sent).toStrictEqual(["alone", undefined]);
	});
});

describe("serializeWrite", () =>
{
	it("starts each write only after the one issued before it settles", async () =>
	{
		const events: string[] = [];
		let release = (): void =>
		{
		};
		const first = serializeWrite(async () =>
		{
			events.push("start 1");
			await new Promise<void>((resolve) =>
			{
				release = resolve;
			});
			events.push("end 1");
			return 1;
		});
		const second = serializeWrite(async () =>
		{
			events.push("start 2");
			return Promise.resolve(2);
		});
		await new Promise<void>((resolve) =>
		{
			setTimeout(resolve, 0);
		});
		expect(events).toStrictEqual(["start 1"]);
		release();
		await expect(Promise.all([first, second])).resolves.toStrictEqual([1, 2]);
		expect(events).toStrictEqual(["start 1", "end 1", "start 2"]);
	});

	it("runs the next write after a failed one", async () =>
	{
		const failed = serializeWrite(async () => Promise.reject(new Error("offline")));
		const next = serializeWrite(async () => Promise.resolve("ok"));
		await expect(failed).rejects.toThrow("offline");
		await expect(next).resolves.toBe("ok");
	});
});
