import {afterAll, beforeAll, describe, expect, it, vi} from "vite-plus/test";
import {connectClient, openHarness, seed} from "./harness.js";
import type {Harness} from "./harness.js";
import {stubPublicApi, stubRejectedSession} from "./fake-upstream.js";

let harness: Harness;

beforeAll(() =>
{
	harness = openHarness("outlinedb-mcp-read-only-test-");
	seed(harness.cache, "work", "Work");
	seed(harness.cache, "plan", "Plan the trip", "work");
	seed(harness.cache, "tags", "Tags #beta");
	seed(harness.cache, "t1", "Call <b>#alpha</b> and #beta about #Alpha", "tags");
	seed(harness.cache, "t2", "#beta again, not a&#35;x or x#y or #1st", "tags", "#note-tag stays out");
	seed(harness.cache, "t3", "Was #gone", "tags");
	seed(harness.cache, "t3", "Now #alpha", "tags");
});

afterAll(() =>
{
	harness.restoreEnv();
});

async function readOnlyCall(
	name: string,
	args: Record<string, unknown>,
	store = harness.store,
): Promise<
{
	isError: unknown;
	content: unknown;
}>
{
	const client = await connectClient(
		store,
		{
			readOnly: true,
		},
	);
	try
	{
		const result = await client.callTool(
			{
				name,
				arguments: args,
			},
		);
		return {
			isError: result.isError,
			content: result.content,
		};
	}
	finally
	{
		await client.close();
	}
}

describe("read-only tool access", () =>
{
	it("lists only the tools that read the outline", async () =>
	{
		const client = await connectClient(
			harness.store,
			{
				readOnly: true,
			},
		);
		try
		{
			const {tools} = await client.listTools();
			expect(tools.map((tool) => tool.name).toSorted()).toStrictEqual([
				"outlinedb_cache_status",
				"outlinedb_calendar_day",
				"outlinedb_node_changes",
				"outlinedb_node_get",
				"outlinedb_node_list",
				"outlinedb_search",
				"outlinedb_tag_counts",
			]);
		}
		finally
		{
			await client.close();
		}
	});

	it("still reads the outline", async () =>
	{
		stubPublicApi([]);

		const result = await readOnlyCall(
			"outlinedb_search",
			{
				query: "trip",
			},
		);

		expect(result.isError).toBeUndefined();
		expect(
			JSON.parse(
				(
					result.content as
					{
						text: string;
					}[]
				)[0]?.text ?? "",
			),
		).toStrictEqual([
			{
				id: "plan",
				name: "Plan the trip",
				note: null,
				parentPath: "Work",
				completedAt: null,
				url: "https://workflowy.com/#/plan",
			},
		]);
	});

	it("counts tags in every current name, most used first", async () =>
	{
		const result = await readOnlyCall("outlinedb_tag_counts", {});

		expect(
			{
				isError: result.isError,
				value: JSON.parse(
					(
						result.content as
						{
							text: string;
						}[]
					)[0]?.text ?? "",
				),
			},
		).toStrictEqual(
			{
				isError: undefined,
				value:
				{
					distinctTags: 3,
					taggedRowsScanned: 4,
					tags:
					{
						"#beta": 3,
						"#alpha": 2,
						"#Alpha": 1,
					},
				},
			},
		);
	});

	it("answers a write tool with an error instead of running it", async () =>
	{
		await expect(
			readOnlyCall(
				"outlinedb_node_create",
				{
					parentId: "work",
					name: "Sneaky",
				},
			),
		).resolves.toStrictEqual(
			{
				isError: true,
				content: [
					{
						type: "text",
						text: "MCP error -32602: Tool outlinedb_node_create not found",
					},
				],
			},
		);
		expect(harness.cache.getChildren("work").map((node) => node.name)).toStrictEqual(["Plan the trip"]);
	});

	it("refuses to create a missing calendar day even with internal-API credentials", async () =>
	{
		// The fake upstream rejects the session, so the day lookup logs that it goes on without the entropy key.
		const requested = stubRejectedSession();
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		const result = await readOnlyCall(
			"outlinedb_calendar_day",
			{
				date: "2026-10-22",
				ensure: true,
			},
			harness.authStore,
		);

		expect(
			{
				result,
				requested,
				errors: errors.mock.calls.map(([message, error]: unknown[]) => [
					message,
					error instanceof Error ? error.message : error,
				]),
			},
		).toStrictEqual(
			{
				result:
				{
					isError: true,
					content: [
						{
							type: "text",
							text: "Read-only access: calendar.ensure needs the mcp:write scope",
						},
					],
				},
				requested: [
					"https://workflowy.com/get_initialization_data?client_version=21&client_version_v2=28&no_root_children=1",
				],
				errors: [
					[
						"Failed to read the account entropy key",
						"Workflowy session rejected (404 page); run './bin/run.js internal login'",
					],
				],
			},
		);
	});
});
