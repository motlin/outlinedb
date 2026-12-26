import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import type {DeleteEffects, NodeResponse} from "../src/node-types.js";
import {deleteAllLocations} from "../src/client/components/mirrors-dialog-model.js";
import {nodeKeys, patchCachedNode} from "../src/client/node-cache.js";
import {recordOp, runInUndoBatch} from "../src/client/undo-batch.js";
import {previewUndoOps} from "../src/client/undo-cache.js";
import {undoHistory} from "../src/client/undo-history.js";
import type {ViewState} from "../src/client/undo-history.js";
import {queryClientIdle} from "./helpers/query-client-idle.js";
import {answeringBatches} from "./helpers/answer-batch.js";

const outlineState =
{
	zoomedNodeId: null,
	editingId: null,
	editingCaretOffset: null,
	editingNoteId: null,
	itemSelection:
	{
		entries: [],
		pivotId: null,
		retractableIds: [],
		counter: 0,
	},
	addErrorNotification: () => "id",
	startEditing()
	{
	},
	markCreatedForSearch(id: string)
	{
		createdForSearch.push(id);
	},
};
const createdForSearch: string[] = [];

vi.mock("../src/client/hooks/use-saving.js", () => (
{
	trackReplay: async <T>(promise: Promise<T>) => promise,
}));
vi.mock("../src/client/stores/outline.js", () => (
{
	useOutlineStore: Object.assign(
		(selector?: (state: typeof outlineState) => unknown) => (selector ? selector(outlineState) : outlineState),
		{
			getState: () => outlineState,
		},
	),
}));

const
{
	sendBlockMoves,
	sendMirrors,
	useCreateNode,
	useDeleteNode,
	useMirrorNodes,
	useMoveNode,
	useMoveNodes,
	useToggleComplete,
	useUpdateNode,
} = await import("../src/client/hooks/use-nodes.js");

function node(
	partial: Partial<NodeResponse> &
	{
		id: string;
	},
): NodeResponse
{
	return {
		parent_id: "p",
		name: null,
		note: null,
		priority: 0,
		data:
		{
			layoutMode: null,
		},
		createdAt: null,
		modifiedAt: null,
		completedAt: null,
		...partial,
	};
}

function useAllHooks()
{
	return {
		create: useCreateNode(),
		remove: useDeleteNode(),
		mirror: useMirrorNodes(),
		move: useMoveNode(),
		moveMany: useMoveNodes(),
		toggle: useToggleComplete(),
		update: useUpdateNode(),
	};
}

/** Renders once to capture the hooks, which then mutate outside React like an event handler would. */
function captureHooks(queryClient: QueryClient): ReturnType<typeof useAllHooks>
{
	const captured: ReturnType<typeof useAllHooks>[] = [];
	function Probe()
	{
		captured.push(useAllHooks());
		return null;
	}
	renderToStaticMarkup(
		createElement(
			QueryClientProvider,
			{
				client: queryClient,
			},
			createElement(Probe),
		),
	);
	const hooks = captured.at(0);
	if (hooks === undefined)
	{
		throw new Error("hooks not captured");
	}
	return hooks;
}

let responses: Response[];
/** The id the create route answers with; undefined echoes the client id. */
let createdId: string | undefined;
/** The originals the delete route answers it kept, in place of the row it was asked to delete. */
let promotions: DeleteEffects["promotions"];

function seeded(): QueryClient
{
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				mutations:
				{
					retry: false,
				},
			},
		},
	);
	queryClient.setQueryData(nodeKeys.children("p"), [
		node(
			{
				id: "a",
				priority: 100,
				name: "alpha",
			},
		),
		node(
			{
				id: "b",
				priority: 200,
				name: "beta",
				completedAt: 1,
			},
		),
		node(
			{
				id: "c",
				priority: 300,
				name: "gamma",
			},
		),
	]);
	return queryClient;
}

const view: ViewState =
{
	zoomedNodeId: null,
	editing: null,
	selectedIds: [],
};

beforeEach(() =>
{
	undoHistory.clear();
	responses = [];
	createdId = undefined;
	promotions = [];
	createdForSearch.length = 0;
	vi.stubGlobal(
		"fetch",
		answeringBatches(async (url: string, init?: RequestInit) =>
		{
			if (url === "/api/v1/nodes" && init?.method === "POST")
			{
				const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as
				{
					id: string;
				};
				return Promise.resolve(
					Response.json(
						{
							node: node(
								{
									id: createdId ?? body.id,
								},
							),
						},
					),
				);
			}
			if (init?.method === "DELETE")
			{
				return Promise.resolve(
					Response.json(
						{
							deleted:
								promotions.length === 0
									?
										{
											id: url.split("/").at(-1),
											from:
											{
												parentId: "elsewhere",
												index: 4,
											},
										}
									: null,
							promotions,
						},
					),
				);
			}
			return Promise.resolve(
				responses.shift() ??
					Response.json(
						{
							node: node(
								{
									id: "any",
								},
							),
							effects:
							{
								backlinkTargets: [],
								dates: false,
							},
						},
					),
			);
		}),
	);
});

afterEach(() =>
{
	vi.unstubAllGlobals();
});

describe("mutation hooks record undo ops", () =>
{
	it("records a delete with the slot it had before the optimistic write", async () =>
	{
		const queryClient = seeded();
		captureHooks(queryClient).remove.mutate("b");
		await queryClientIdle(queryClient);
		expect(undoHistory.popUndo()?.ops).toStrictEqual([
			{
				kind: "undelete",
				nodeId: "b",
				parentId: "p",
				index: 1,
			},
		]);
	});

	it("deletes every location in one undo step, taking the slot of a row the cache does not hold from the reply", async () =>
	{
		const queryClient = seeded();
		const location = (id: string, isOriginal: boolean) => (
		{
			id,
			isOriginal,
			path: [],
		});
		await deleteAllLocations(
			{
				originalId: "b",
				nodeName: "beta",
				mirrors: [location("b", true), location("m", false)],
			},
			captureHooks(queryClient).remove.mutateAsync,
			() => view,
		);
		await queryClientIdle(queryClient);
		expect([undoHistory.popUndo()?.ops, undoHistory.canUndo]).toStrictEqual([
			[
				{
					kind: "undelete",
					nodeId: "b",
					parentId: "p",
					index: 1,
				},
				{
					kind: "undelete",
					nodeId: "m",
					parentId: "elsewhere",
					index: 4,
				},
			],
			false,
		]);
	});

	it("records a deleted original that took its mirror's slot as the mirror's delete and its own move", async () =>
	{
		const queryClient = seeded();
		promotions = [
			{
				originalId: "b",
				mirrorId: "m",
				from:
				{
					parentId: "p",
					index: 1,
				},
				to:
				{
					parentId: "q",
					index: 2,
				},
			},
		];
		captureHooks(queryClient).remove.mutate("b");
		await queryClientIdle(queryClient);
		expect(undoHistory.popUndo()?.ops).toStrictEqual([
			{
				kind: "move",
				nodeId: "b",
				from:
				{
					parentId: "q",
					index: 2,
				},
				to:
				{
					parentId: "p",
					index: 1,
				},
			},
			{
				kind: "undelete",
				nodeId: "m",
				parentId: "q",
				index: 2,
			},
		]);
	});

	it("removes a deleted row from the cache at once and previews its undo back into the same slot", async () =>
	{
		const queryClient = seeded();
		captureHooks(queryClient).remove.mutate("b");
		await queryClientIdle(queryClient);
		const afterDelete = queryClient.getQueryData<NodeResponse[]>(nodeKeys.children("p"))?.map((child) => child.id);
		previewUndoOps(queryClient, undoHistory.popUndo()?.ops ?? []);
		expect(
			{
				afterDelete,
				afterUndo: queryClient
					.getQueryData<NodeResponse[]>(nodeKeys.children("p"))
					?.map((child) => [child.id, child.name, child.parent_id]),
			},
		).toStrictEqual(
			{
				afterDelete: ["a", "c"],
				afterUndo: [
					["a", "alpha", "p"],
					["b", "beta", "p"],
					["c", "gamma", "p"],
				],
			},
		);
	});

	it("records nothing when the mutation fails", async () =>
	{
		const queryClient = seeded();
		responses.push(
			new Response(
				null,
				{
					status: 500,
					statusText: "Boom",
				},
			),
		);
		captureHooks(queryClient).toggle.mutate(
			{
				nodeId: "a",
				isCurrentlyCompleted: false,
			},
		);
		await queryClientIdle(queryClient);
		expect(undoHistory.canUndo).toBe(false);
	});

	it("records a create under the id the server answered, at the slot asked for", async () =>
	{
		const queryClient = seeded();
		createdId = "server-id";
		captureHooks(queryClient).create.mutate(
			{
				id: "client-id",
				parent_id: "p",
				name: "",
				index: 1,
			},
		);
		await queryClientIdle(queryClient);
		expect(undoHistory.popUndo()?.ops).toStrictEqual([
			{
				kind: "delete",
				nodeId: "server-id",
				parentId: "p",
				index: 1,
			},
		]);
	});

	it("records a bottom create's slot before its optimistic row is inserted", async () =>
	{
		const queryClient = seeded();
		captureHooks(queryClient).create.mutate(
			{
				id: "n",
				parent_id: "p",
				name: "",
			},
		);
		await queryClientIdle(queryClient);
		expect(undoHistory.popUndo()?.ops).toStrictEqual([
			{
				kind: "delete",
				nodeId: "n",
				parentId: "p",
				index: 3,
			},
		]);
	});

	it("sends text typed just before a move in one request with the move, and still undoes them one at a time", async () =>
	{
		const queryClient = seeded();
		const row = node(
			{
				id: "a",
				name: "typed",
			},
		);
		responses.push(
			Response.json(
				{
					node: row,
					effects:
					{
						backlinkTargets: [],
						dates: false,
					},
				},
			),
			Response.json(
				{
					nodes: [row],
				},
			),
		);
		const requests: [url: string, body: unknown][] = [];
		const answer = globalThis.fetch;
		vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
		{
			if (init?.method === "POST")
			{
				requests.push([url, JSON.parse(typeof init.body === "string" ? init.body : "null")]);
			}
			return answer(url, init);
		});
		const {update, move} = captureHooks(queryClient);

		update.mutate(
			{
				nodeId: "a",
				name: "typed",
			},
		);
		move.mutate(
			{
				nodeId: "a",
				parent_id: "p",
				index: 3,
			},
		);
		await queryClientIdle(queryClient);

		expect(
			{
				requests: requests.filter(([url]) => url !== "/api/v1/nodes/children"),
				undone: [undoHistory.popUndo(), undoHistory.popUndo()].map((batch) => batch?.ops.map(({kind}) => kind)),
			},
		).toStrictEqual(
			{
				requests: [
					[
						"/api/v1/nodes/batch",
						{
							writes: [
								{
									op: "nodes.update",
									input:
									{
										id: "a",
										name: "typed",
									},
								},
								{
									op: "nodes.moveOne",
									input:
									{
										id: "a",
										parent_id: "p",
										index: 3,
									},
								},
							],
						},
					],
				],
				undone: [["move"], ["edit"]],
			},
		);
	});

	it("records a move with its from-slot", async () =>
	{
		const queryClient = seeded();
		responses.push(
			Response.json(
				{
					nodes: [
						node(
							{
								id: "a",
							},
						),
					],
				},
			),
		);
		captureHooks(queryClient).move.mutate(
			{
				nodeId: "a",
				parent_id: "p",
				index: 3,
			},
		);
		await queryClientIdle(queryClient);
		expect(undoHistory.popUndo()?.ops).toStrictEqual([
			{
				kind: "move",
				nodeId: "a",
				from:
				{
					parentId: "p",
					index: 3,
				},
				to:
				{
					parentId: "p",
					index: 0,
				},
			},
		]);
	});

	describe("from a menu row that has unmounted", () =>
	{
		const moved = node(
			{
				id: "a",
			},
		);
		const mirrorRequest =
		{
			item_ids: ["a"],
			parent_id: "p",
			index: 0,
		};
		type Hooks = ReturnType<typeof useAllHooks>;

		it.each([
			[
				"a mirror",
				Response.json(
					{
						nodes: [
							node(
								{
									id: "m",
								},
							),
						],
					},
				),
				async ({mirror}: Hooks) => sendMirrors(mirrorRequest, mirror.mutateAsync),
				1,
				[
					{
						kind: "delete",
						nodeId: "m",
						parentId: "p",
						index: 0,
					},
				],
			],
			[
				"a failed mirror",
				Response.json(
					{
						error: "refused",
					},
					{
						status: 400,
					},
				),
				async ({mirror}: Hooks) => sendMirrors(mirrorRequest, mirror.mutateAsync),
				0,
				undefined,
			],
			[
				"a block move",
				Response.json(
					{
						nodes: [moved],
					},
				),
				async ({moveMany}: Hooks) =>
					sendBlockMoves(
						[
							{
								ids: ["a"],
								parentId: "p",
								index: 3,
							},
						],
						moveMany.mutateAsync,
					),
				undefined,
				[
					{
						kind: "move",
						nodeId: "a",
						from:
						{
							parentId: "p",
							index: 3,
						},
						to:
						{
							parentId: "p",
							index: 0,
						},
					},
				],
			],
		])("closes the undo step of %s, so the next edit gets its own", async (_label, response, write, answer, ops) =>
		{
			const queryClient = seeded();
			const hooks = captureHooks(queryClient);
			responses.push(response);

			const answered = await runInUndoBatch(
				() => view,
				async () => write(hooks),
			);
			await queryClientIdle(queryClient);
			await runInUndoBatch(
				() => view,
				() =>
				{
					recordOp(
						{
							kind: "complete",
							nodeId: "c",
						},
					);
				},
			);

			expect(
				{
					answered,
					edit: undoHistory.popUndo()?.ops,
					write: undoHistory.popUndo()?.ops,
				},
			).toStrictEqual(
				{
					answered: answer,
					edit: [
						{
							kind: "uncomplete",
							nodeId: "c",
						},
					],
					write: ops,
				},
			);
		});
	});

	it("joins Enter's rename and create into ONE undo step", async () =>
	{
		const queryClient = seeded();
		const hooks = captureHooks(queryClient);
		await runInUndoBatch(
			() => view,
			() =>
			{
				hooks.update.mutate(
					{
						nodeId: "a",
						name: "al",
					},
				);
				hooks.create.mutate(
					{
						id: "n",
						parent_id: "p",
						name: "pha",
						index: 1,
					},
				);
			},
		);
		await queryClientIdle(queryClient);
		expect(undoHistory.popUndo()?.ops).toStrictEqual([
			{
				kind: "delete",
				nodeId: "n",
				parentId: "p",
				index: 1,
			},
			{
				kind: "edit",
				nodeId: "a",
				field: "name",
				before: "al",
				after: "alpha",
			},
		]);
		expect(undoHistory.canUndo).toBe(false);
	});

	it("joins a block prefix's rename, layout and completion into ONE undo step", async () =>
	{
		const queryClient = seeded();
		patchCachedNode(queryClient, "a", (cached) => (
		{
			...cached,
			name: "[x] task",
		}));
		const hooks = captureHooks(queryClient);
		await runInUndoBatch(
			() => view,
			() =>
			{
				hooks.update.mutate(
					{
						nodeId: "a",
						name: "task",
						layoutMode: "todo",
					},
				);
				hooks.toggle.mutate(
					{
						nodeId: "a",
						isCurrentlyCompleted: false,
					},
				);
			},
		);
		await queryClientIdle(queryClient);
		const step = undoHistory.popUndo();
		previewUndoOps(queryClient, step?.ops ?? []);
		const restored = queryClient.getQueryData<NodeResponse[]>(nodeKeys.children("p"))?.find((c) => c.id === "a");
		expect(
			{
				restored:
				{
					name: restored?.name,
					data: restored?.data,
					completedAt: restored?.completedAt,
				},
				more: undoHistory.canUndo,
			},
		).toStrictEqual(
			{
				restored:
				{
					name: "[x] task",
					data:
					{
						layoutMode: null,
					},
					completedAt: null,
				},
				more: false,
			},
		);
	});

	it("joins a divider prefix's rename and divider create into ONE undo step", async () =>
	{
		const queryClient = seeded();
		patchCachedNode(queryClient, "a", (cached) => (
		{
			...cached,
			name: "- - - abc",
		}));
		const hooks = captureHooks(queryClient);
		await runInUndoBatch(
			() => view,
			() =>
			{
				hooks.update.mutate(
					{
						nodeId: "a",
						name: "abc",
					},
				);
				hooks.create.mutate(
					{
						id: "n",
						parent_id: "p",
						name: "",
						layoutMode: "divider",
						index: 0,
					},
				);
			},
		);
		await queryClientIdle(queryClient);
		const step = undoHistory.popUndo();
		previewUndoOps(queryClient, step?.ops ?? []);
		expect(
			{
				children: queryClient
					.getQueryData<NodeResponse[]>(nodeKeys.children("p"))
					?.map((child) => [child.id, child.name]),
				more: undoHistory.canUndo,
			},
		).toStrictEqual(
			{
				children: [
					["a", "- - - abc"],
					["b", "beta"],
					["c", "gamma"],
				],
				more: false,
			},
		);
	});
});

describe("creates during a search", () =>
{
	it("marks the optimistic row and then the id the server answered as created-for-search", async () =>
	{
		const queryClient = seeded();
		createdId = "server-id";
		captureHooks(queryClient).create.mutate(
			{
				id: "client-id",
				parent_id: "p",
				name: "",
				index: 1,
			},
		);
		await queryClientIdle(queryClient);
		expect(createdForSearch).toStrictEqual(["client-id", "server-id"]);
	});
});

describe("failed updates roll back", () =>
{
	it("restores the pre-edit name even when the caller previews the edit right after mutate", async () =>
	{
		const queryClient = seeded();
		responses.push(
			new Response(
				null,
				{
					status: 500,
					statusText: "Boom",
				},
			),
		);
		captureHooks(queryClient).update.mutate(
			{
				nodeId: "a",
				name: "edited",
			},
		);
		patchCachedNode(queryClient, "a", (cached) => (
		{
			...cached,
			name: "edited",
		}));
		await queryClientIdle(queryClient);
		expect(
			queryClient.getQueryData<NodeResponse[]>(nodeKeys.children("p"))?.map((child) => child.name),
		).toStrictEqual(["alpha", "beta", "gamma"]);
	});
});
