import fs from "node:fs";
import path from "node:path";
import {describe, expect, it, afterAll, beforeAll, beforeEach} from "vite-plus/test";
import {MCP_ROOT, importGraphFrom} from "./import-graph.js";
import {callTool, connectClient, openHarness} from "./harness.js";
import type {Harness} from "./harness.js";
import {fakeNode, stubPublicApi} from "./fake-upstream.js";
import type {FakeNode} from "./fake-upstream.js";

describe("tools worker safe imports", () =>
{
	const manifest = JSON.parse(fs.readFileSync(path.join(MCP_ROOT, "package.json"), "utf8")) as
	{
		exports?: Record<
			string,
			{
				source?: string;
			}
		>;
	};
	const TOOLS_SOURCE = manifest.exports?.["./tools"]?.source;
	const ALLOWED_BUILTIN = / -> node:(?:crypto|buffer)$/u;
	const FORBIDDEN_PACKAGE = /(?: -> )(better-sqlite3|sqlite-vec|drizzle-orm\/better-sqlite3.*)$/u;

	describe("@outlinedb/mcp/tools worker-safe import graph", () =>
	{
		it("exports ./tools from src/register.ts", () =>
		{
			expect(TOOLS_SOURCE).toBe("./src/register.ts");
		});

		const graph = importGraphFrom(path.join(MCP_ROOT, TOOLS_SOURCE ?? "src/register.ts"));

		it("reaches only node:crypto and node:buffer builtins", () =>
		{
			expect(graph.builtins.filter((label) => !ALLOWED_BUILTIN.test(label))).toStrictEqual([]);
		});

		it("reaches no better-sqlite3 package", () =>
		{
			expect(graph.packages.filter((label) => FORBIDDEN_PACKAGE.test(label))).toStrictEqual([]);
		});

		it("reaches no services.ts module", () =>
		{
			expect(graph.files.filter((file) => path.basename(file) === "services.ts")).toStrictEqual([]);
		});
	});
});

describe("tools", () =>
{
	let harness: Harness;

	const OUTLINE: FakeNode[] = [
		fakeNode("work", "Work", null),
		fakeNode("projects", "Projects", "work"),
		fakeNode("alpha", "Alpha project", "projects"),
		fakeNode("beta", "Beta project", "projects", 1),
	];

	beforeAll(() =>
	{
		harness = openHarness("outlinedb-mcp-tools-test-");
	});

	beforeEach(() =>
	{
		for (const node of OUTLINE)
		{
			harness.cache.insertNode(node, node.parent_id);
		}
	});

	afterAll(() =>
	{
		harness.restoreEnv();
	});

	function text(result: {content: unknown}): string
	{
		return (
			(
				result.content as
				{
					text: string;
				}[]
			)[0]?.text ?? ""
		);
	}

	/** A tool's JSON with each version timestamp (`systemFrom`, the wall-clock time a row was written) masked. */
	function stableJson(result: {content: unknown}): unknown
	{
		return JSON.parse(text(result), (key, value: unknown) => (key === "systemFrom" ? "<systemFrom>" : value));
	}

	describe("MCP tools over a store", () =>
	{
		it("advertises every tool with its name, description and input schema", async () =>
		{
			const client = await connectClient(harness.store);
			try
			{
				const {tools} = await client.listTools();
				expect(tools).toMatchSnapshot();
			}
			finally
			{
				await client.close();
			}
		});

		it("parses tool arguments before invoking the handler", async () =>
		{
			await expect(
				callTool(
					harness.store,
					"outlinedb_search",
					{
						query: "   ",
					},
				),
			).resolves.toStrictEqual(
				{
					isError: true,
					content: [
						{
							type: "text",
							text: "Query cannot be empty",
						},
					],
				},
			);
		});

		it("gets a node by path in the NodeTreeReader shape", async () =>
		{
			stubPublicApi(OUTLINE);

			const result = await callTool(
				harness.store,
				"outlinedb_node_get",
				{
					path: "Work,Projects",
				},
			);

			expect(
				{
					isError: result.isError,
					node: stableJson(result),
				},
			).toMatchSnapshot();
		});

		it("reports an unknown path as an error", async () =>
		{
			stubPublicApi(OUTLINE);

			await expect(
				callTool(
					harness.store,
					"outlinedb_node_get",
					{
						path: "Work,Nowhere",
					},
				),
			).resolves.toStrictEqual(
				{
					isError: true,
					content: [
						{
							type: "text",
							text: "Node not found at path: Work > Nowhere",
						},
					],
				},
			);
		});

		it("lists a parent's children to the requested depth, with each child's completion", async () =>
		{
			stubPublicApi(OUTLINE);
			// beforeEach re-inserts Beta open, so completing it here stays local to this test.
			harness.cache.insertNode(
				{
					...fakeNode("beta", "Beta project", "projects", 1),
					completedAt: 1_700_000_000,
				},
				"projects",
			);

			const result = await callTool(
				harness.store,
				"outlinedb_node_list",
				{
					parentPath: "Work",
					depth: 2,
				},
			);

			expect(
				{
					isError: result.isError,
					nodes: stableJson(result),
				},
			).toMatchSnapshot();
		});

		// Mirror-mode writes are local: the store with internal auth (which drains the outbox) answers from the local
		// tables and never calls upstream.
		it("creates a node under a path it creates", async () =>
		{
			const result = await callTool(
				harness.authStore,
				"outlinedb_node_create",
				{
					parentPath: "Work,Ideas",
					createPath: true,
					name: "Write the plan",
					note: "soon",
				},
			);
			const value = JSON.parse(text(result)) as
			{
				id: string;
			};
			const ideas = harness.cache.getChildren("work").find((node) => node.name === "Ideas");

			expect(
				{
					result:
					{
						isError: result.isError,
						value,
					},
					created: harness.cache.getChildren(ideas?.id ?? null).map(({id, name, note}) => (
					{
						id,
						name,
						note,
					})),
				},
			).toStrictEqual(
				{
					result:
					{
						isError: undefined,
						value:
						{
							id: value.id,
							name: "Write the plan",
							createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u),
							url: `https://workflowy.com/#/${value.id.replaceAll("-", "")}`,
						},
					},
					created: [
						{
							id: value.id,
							name: "Write the plan",
							note: "soon",
						},
					],
				},
			);
		});

		it("updates a node's name", async () =>
		{
			const result = await callTool(
				harness.authStore,
				"outlinedb_node_update",
				{
					id: "alpha",
					name: "Alpha 2",
				},
			);

			expect(
				{
					isError: result.isError,
					value: JSON.parse(text(result)),
					local: harness.cache.getNode("alpha")?.name,
				},
			).toStrictEqual(
				{
					isError: undefined,
					value:
					{
						id: "alpha",
						name: "Alpha 2",
						note: null,
					},
					local: "Alpha 2",
				},
			);
		});

		it("completes and uncompletes a node", async () =>
		{
			const completed = await callTool(
				harness.authStore,
				"outlinedb_node_complete",
				{
					id: "alpha",
				},
			);
			const uncompleted = await callTool(
				harness.authStore,
				"outlinedb_node_uncomplete",
				{
					id: "alpha",
				},
			);

			expect(
				{
					completed,
					uncompleted,
				},
			).toStrictEqual(
				{
					completed:
					{
						isError: undefined,
						content: [
							{
								type: "text",
								text: "Successfully completed node: Alpha project (alpha)",
							},
						],
					},
					uncompleted:
					{
						isError: undefined,
						content: [
							{
								type: "text",
								text: "Successfully uncompleted node: Alpha project (alpha)",
							},
						],
					},
				},
			);
		});

		it("moves a node to the top of a parent found by path", async () =>
		{
			const result = await callTool(
				harness.authStore,
				"outlinedb_node_move",
				{
					nodeId: "beta",
					parentPath: "Work",
					position: "top",
				},
			);

			expect(
				{
					result,
					first: harness.cache.getChildren("work")[0]?.id,
				},
			).toStrictEqual(
				{
					result:
					{
						isError: undefined,
						content: [
							{
								type: "text",
								text: "Successfully moved node: Beta project (beta)",
							},
						],
					},
					first: "beta",
				},
			);
		});

		it("creates and moves nodes to an exact index among siblings", async () =>
		{
			const created = await callTool(
				harness.authStore,
				"outlinedb_node_create",
				{
					parentId: "projects",
					name: "Gamma project",
					index: 1,
				},
			);
			const gamma = (
				JSON.parse(text(created)) as
				{
					id: string;
				}
			).id;
			const afterCreate = harness.cache.getChildren("projects").map(({id}) => id);
			const outside = await callTool(
				harness.authStore,
				"outlinedb_node_create",
				{
					parentId: "work",
					name: "Delta project",
				},
			);
			const delta = (
				JSON.parse(text(outside)) as
				{
					id: string;
				}
			).id;
			const moved = await callTool(
				harness.authStore,
				"outlinedb_node_move",
				{
					nodeId: delta,
					parentId: "projects",
					index: 1,
				},
			);
			const afterMove = harness.cache.getChildren("projects").map(({id}) => id);
			const both = await callTool(
				harness.authStore,
				"outlinedb_node_move",
				{
					nodeId: delta,
					parentId: "projects",
					position: "top",
					index: 1,
				},
			);

			expect(
				{
					afterCreate,
					moved,
					afterMove,
					both,
				},
			).toStrictEqual(
				{
					afterCreate: ["alpha", gamma, "beta"],
					moved:
					{
						isError: undefined,
						content: [
							{
								type: "text",
								text: `Successfully moved node: Delta project (${delta})`,
							},
						],
					},
					afterMove: ["alpha", delta, gamma, "beta"],
					both:
					{
						isError: true,
						content: [
							{
								type: "text",
								text: "Pass position or index, not both",
							},
						],
					},
				},
			);
		});

		it("deletes a node", async () =>
		{
			const result = await callTool(
				harness.authStore,
				"outlinedb_node_delete",
				{
					id: "beta",
				},
			);

			expect(
				{
					result,
					deleted: harness.cache.getNode("beta") === undefined,
				},
			).toStrictEqual(
				{
					result:
					{
						isError: undefined,
						content: [
							{
								type: "text",
								text: "Successfully deleted node: beta",
							},
						],
					},
					deleted: true,
				},
			);
		});

		it("searches node text", async () =>
		{
			const result = await callTool(
				harness.store,
				"outlinedb_search",
				{
					query: "Alpha project",
				},
			);

			expect(
				{
					isError: result.isError,
					value: JSON.parse(text(result)),
				},
			).toStrictEqual(
				{
					isError: undefined,
					value: [
						{
							id: "alpha",
							name: "Alpha project",
							note: null,
							parentPath: "Work > Projects",
							completedAt: null,
							url: "https://workflowy.com/#/alpha",
						},
					],
				},
			);
		});

		it("reports cache counts", async () =>
		{
			const result = await callTool(harness.store, "outlinedb_cache_status", {});

			expect(
				{
					isError: result.isError,
					value: JSON.parse(text(result)),
				},
			).toStrictEqual(
				{
					isError: undefined,
					value:
					{
						totalNodes: expect.any(Number),
						rootNodes: expect.any(Number),
						completedNodes: expect.any(Number),
						lastSync: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u),
						lastBackupImport: null,
						sync:
						{
							paused: false,
							connection: null,
							// Earlier tests' writes wait in this mirror-mode harness's outbox, which nothing drains.
							pendingWrites: expect.any(Number),
							oldestPendingAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u),
							unconfirmedWrites: 0,
						},
					},
				},
			);
		});
	});
});
