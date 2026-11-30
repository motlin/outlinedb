import {MutationObserver, QueryClient, focusManager} from "@tanstack/react-query";
import {afterEach, describe, expect, it} from "vite-plus/test";
import {queryClientDefaults} from "../src/client/query-defaults.js";
import {RequestStatusError} from "../src/client/request-error.js";

afterEach(() =>
{
	focusManager.setFocused(undefined);
});

describe("query defaults", () =>
{
	it("settles a failed read on its first error, whether the server failed or the network did", async () =>
	{
		const client = new QueryClient(
			{
				defaultOptions: queryClientDefaults,
			},
		);
		const calls: string[] = [];
		async function failedRead(error: Error): Promise<unknown>
		{
			try
			{
				return await client.query(
					{
						queryKey: ["read", error.message],
						queryFn: async () =>
						{
							calls.push(error.message);
							return Promise.reject(error);
						},
					},
				);
			}
			catch (caught: unknown)
			{
				return caught;
			}
		}
		const outcomes = [
			await failedRead(new RequestStatusError(503, "x: Service Unavailable")),
			await failedRead(new TypeError("fetch failed")),
		];
		expect(
			{
				calls,
				outcomes,
			},
		).toStrictEqual(
			{
				calls: ["x: Service Unavailable", "fetch failed"],
				outcomes: [new RequestStatusError(503, "x: Service Unavailable"), new TypeError("fetch failed")],
			},
		);
	});
});

describe("mutation defaults", () =>
{
	it("settles a failed mutation once, even in a hidden tab", async () =>
	{
		focusManager.setFocused(false);
		const client = new QueryClient(
			{
				defaultOptions: queryClientDefaults,
			},
		);
		let calls = 0;
		const observer = new MutationObserver(
			client,
			{
				mutationFn: async () =>
				{
					calls += 1;
					return Promise.reject(new RequestStatusError(400, "x"));
				},
			},
		);
		await observer.mutate().catch(() => {});
		expect(
			{
				calls,
				isMutating: client.isMutating(),
			},
		).toStrictEqual(
			{
				calls: 1,
				isMutating: 0,
			},
		);
	});
});
