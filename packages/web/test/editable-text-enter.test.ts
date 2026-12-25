// @vitest-environment happy-dom
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";
import type {Root} from "react-dom/client";
import type {NodeResponse} from "../src/node-types.js";

declare global
{
	// React reads this to know act() wraps every update.
	var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const calls:
{
	kind: string;
	args: unknown;
}[] = [];
const record = (kind: string) => (
{
	mutate: (args: unknown): void =>
	{
		calls.push(
			{
				kind,
				args,
			},
		);
	},
});
const createMutation = record("create");
const moveMutation = record("move");
const updateMutation = record("update");
const noop =
{
	mutate: (): void =>
	{
	},
};

vi.mock("../src/client/hooks/use-nodes.js", () => (
{
	useCreateNode: () => createMutation,
	useDeleteNode: () => noop,
	useMoveNode: () => moveMutation,
	useUpdateNode: () => updateMutation,
}));
vi.mock("../src/client/hooks/use-commit-search.js", () => (
{
	usePaneTagSearch: () => () =>
	{
	},
}));
vi.mock("../src/client/hooks/use-tag-colors.js", () => (
{
	useRemoveTagColor: () => noop,
	useSetTagColor: () => noop,
	useTagColors: () => ({}),
}));

const {act, createElement} = await import("react");
const {createRoot} = await import("react-dom/client");
const {QueryClient, QueryClientProvider} = await import("@tanstack/react-query");
const {editableText} = await import("../src/client/components/editable-text-content.js");
const {isMacPlatform} = await import("../src/client/editable-text-keys.js");
const {placeCaretAtTextOffset, selectionTextOffsets} = await import("../src/client/caret-dom.js");
const {nodeKeys} = await import("../src/client/node-cache.js");
const {EMPTY_PREFERENCES, preferenceKeys} = await import("../src/client/hooks/use-preferences.js");
const {useOutlineStore} = await import("../src/client/stores/outline.js");

let root: Root | undefined;

beforeAll(() =>
{
	globalThis.IS_REACT_ACT_ENVIRONMENT = true;
	// The editors load calendar days, the account and preferences; answer them so no request reaches the network.
	vi.stubGlobal("fetch", async () =>
		Promise.resolve(
			Response.json(
				{
					days: [],
				},
			),
		),
	);
});

afterEach(() =>
{
	act(() =>
	{
		root?.unmount();
	});
	document.body.innerHTML = "";
	calls.length = 0;
});

function node(id: string, parentId: string | null, layoutMode: string | null = null): NodeResponse
{
	return {
		id,
		parent_id: parentId,
		name: id,
		note: null,
		priority: 0,
		data:
		{
			layoutMode,
		},
		createdAt: null,
		modifiedAt: null,
		completedAt: null,
		hasChildren: true,
	};
}

describe("EditableText Enter", () =>
{
	it("outdents an empty last cell like a plain row when its table cannot render (inside a board)", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(nodeKeys.children(null), [node("board", null, "board")]);
		queryClient.setQueryData(nodeKeys.children("board"), [node("column", "board")]);
		queryClient.setQueryData(nodeKeys.children("column"), [node("table", "column", "table")]);
		queryClient.setQueryData(nodeKeys.children("table"), [node("row", "table")]);
		queryClient.setQueryData(nodeKeys.children("row"), [
			{
				...node("cell", "row"),
				name: "",
				hasChildren: false,
			},
		]);
		useOutlineStore.setState(
			{
				zoomedNodeId: null,
				expandedIds: new Set(["board", "column", "table", "row"]),
			},
		);
		const container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		act(() =>
		{
			root?.render(
				createElement(
					QueryClientProvider,
					{
						client: queryClient,
					},
					createElement(
						editableText,
						{
							nodeId: "cell",
							initialValue: "",
							parentId: "row",
							priority: 0,
							isEditing: true,
						},
					),
				),
			);
		});
		const editor = container.querySelector<HTMLElement>(".content");
		act(() =>
		{
			editor?.dispatchEvent(
				new KeyboardEvent(
					"keydown",
					{
						key: "Enter",
						bubbles: true,
						cancelable: true,
					},
				),
			);
		});
		expect(calls).toStrictEqual([
			{
				kind: "move",
				args:
				{
					nodeId: "cell",
					parent_id: "table",
					index: 1,
				},
			},
		]);
	});

	it("shows the slash hint on an edited empty name through its .content's --name-placeholder, the span keeping only its class, and drops it when editing ends", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(
			preferenceKeys.all,
			{
				preferences:
				{
					...EMPTY_PREFERENCES,
					slashDiscovered: false,
				},
				available: true,
				error: null,
			},
		);
		const container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		const renderRow = (isEditing: boolean) =>
		{
			act(() =>
			{
				root?.render(
					createElement(
						QueryClientProvider,
						{
							client: queryClient,
						},
						createElement(
							editableText,
							{
								nodeId: "alice",
								initialValue: "",
								parentId: null,
								priority: 0,
								isEditing,
							},
						),
					),
				);
			});
		};
		renderRow(true);
		const content = container.querySelector<HTMLElement>(".content");
		const editing = [content?.style.getPropertyValue("--name-placeholder"), content?.innerHTML];
		renderRow(false);
		expect(
			{
				editing,
				resting: [content?.getAttribute("style"), container.querySelector(".content") === content],
			},
		).toStrictEqual(
			{
				editing: [JSON.stringify('Type "/" for commands'), '<span class="innerContentContainer"></span>'],
				resting: [null, true],
			},
		);
	});

	it("leaves every press past the end of the name to the browser, whose full-width contenteditable .content selects the whole name on a triple-click, as upstream's does", () =>
	{
		const queryClient = new QueryClient();
		const container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		act(() =>
		{
			root?.render(
				createElement(
					QueryClientProvider,
					{
						client: queryClient,
					},
					createElement(
						editableText,
						{
							nodeId: "row",
							initialValue: "Polos",
							parentId: null,
							priority: 0,
							isEditing: true,
						},
					),
				),
			);
		});
		const content = container.querySelector<HTMLElement>(".content");
		const pressBeside = (
			detail: number,
		):
		{
			prevented: boolean;
			selected: string;
		} =>
		{
			getSelection()?.removeAllRanges();
			const event = new MouseEvent(
				"mousedown",
				{
					detail,
					bubbles: true,
					cancelable: true,
				},
			);
			act(() =>
			{
				content?.dispatchEvent(event);
			});
			return {
				prevented: event.defaultPrevented,
				selected: getSelection()?.toString() ?? "",
			};
		};
		expect([1, 2, 3].map(pressBeside)).toStrictEqual([
			{
				prevented: false,
				selected: "",
			},
			{
				prevented: false,
				selected: "",
			},
			{
				prevented: false,
				selected: "",
			},
		]);
	});

	/** Renders the row "alice" from the store's editing state, with its caret at the end of the name. */
	function renderEditedAlice(): HTMLElement
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(nodeKeys.children(null), [node("alice", null), node("bob", null)]);
		useOutlineStore.setState(
			{
				zoomedNodeId: null,
				expandedIds: new Set(),
			},
		);
		useOutlineStore.getState().resumeEditing("alice", 5);
		const EditedRow = () =>
		{
			const isEditing = useOutlineStore((state) => state.editingId === "alice");
			return createElement(
				editableText,
				{
					nodeId: "alice",
					initialValue: "alice",
					parentId: null,
					priority: 0,
					isEditing,
				},
			);
		};
		const container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		act(() =>
		{
			root?.render(
				createElement(
					QueryClientProvider,
					{
						client: queryClient,
					},
					createElement(EditedRow),
				),
			);
		});
		const content = container.querySelector<HTMLElement>(".content");
		if (content === null)
		{
			throw new Error("The row rendered no .content");
		}
		return content;
	}

	it("takes focus off the row's .content when Shift+Down hands over to the item selection, so later keys reach the selection", () =>
	{
		const content = renderEditedAlice();
		const focusedBefore = document.activeElement === content;
		const event = new KeyboardEvent(
			"keydown",
			{
				key: "ArrowDown",
				shiftKey: true,
				bubbles: true,
				cancelable: true,
			},
		);
		act(() =>
		{
			content.dispatchEvent(event);
		});
		const {editingId, itemSelection} = useOutlineStore.getState();
		expect(
			{
				focusedBefore,
				prevented: event.defaultPrevented,
				editingId,
				selected: itemSelection.entries.map((entry) => entry.id),
				focusReleased: document.activeElement === document.body,
			},
		).toStrictEqual(
			{
				focusedBefore: true,
				prevented: true,
				editingId: null,
				selected: ["alice"],
				focusReleased: true,
			},
		);
	});

	it("gives the next typed character the bold that the bold shortcut made pending at the caret, and drops the pending format on blur", () =>
	{
		const content = renderEditedAlice();
		const pressBold = () =>
		{
			content.dispatchEvent(
				new KeyboardEvent(
					"keydown",
					{
						key: "b",
						code: "KeyB",
						metaKey: isMacPlatform(),
						ctrlKey: !isMacPlatform(),
						bubbles: true,
						cancelable: true,
					},
				),
			);
		};
		const type = (data: string): boolean =>
		{
			const event = new InputEvent(
				"beforeinput",
				{
					inputType: "insertText",
					data,
					bubbles: true,
					cancelable: true,
				},
			);
			content.dispatchEvent(event);
			return event.defaultPrevented;
		};
		const handled: boolean[] = [];
		act(() =>
		{
			pressBold();
			handled.push(type("z"));
			pressBold();
			content.dispatchEvent(new FocusEvent("blur"));
			handled.push(type("y"));
		});
		expect(
			{
				handled,
				html: content.innerHTML,
			},
		).toStrictEqual(
			{
				handled: [true, false],
				html: '<span class="innerContentContainer">alice<b>z</b></span>',
			},
		);
	});

	it.each([
		["into a code block keeps text typed since editing began", "z #ab /", "p", "z #ab / XY", "code-block", 10],
		["out of a code block shows the split-off first line once", "a #t\nb", "code-block", "a #t", "p", 4],
	])("a type change %s, and the caret stays", (_label, before, fromMode, after, toMode, caret) =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(nodeKeys.children(null), [node("alice", null)]);
		useOutlineStore.getState().resumeEditing("alice", before.length);
		const container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		const show = (initialValue: string, layoutMode: string): void =>
		{
			act(() =>
			{
				root?.render(
					createElement(
						QueryClientProvider,
						{
							client: queryClient,
						},
						createElement(
							editableText,
							{
								nodeId: "alice",
								initialValue,
								layoutMode,
								parentId: null,
								priority: 0,
								isEditing: true,
							},
						),
					),
				);
			});
		};
		show(before, fromMode);
		const text = container.querySelector<HTMLElement>(".innerContentContainer");
		if (text === null)
		{
			throw new Error("The row rendered no name");
		}
		text.textContent = after;
		placeCaretAtTextOffset(text, caret);

		show(after, toMode);

		const shown = container.querySelector<HTMLElement>(".innerContentContainer");
		expect(
			{
				text: shown?.textContent,
				caret: shown === null ? null : selectionTextOffsets(shown).start,
				tags: shown?.querySelectorAll(".contentTag").length,
			},
		).toStrictEqual(
			{
				text: after,
				caret,
				tags: toMode === "p" ? 1 : 0,
			},
		);
	});

	it("shows the new line after Enter at the end of a quote, with the caret on it", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(nodeKeys.children(null), [
			{
				...node("q", null, "quote-block"),
				hasChildren: false,
			},
		]);
		useOutlineStore.setState(
			{
				zoomedNodeId: null,
				expandedIds: new Set(),
			},
		);
		useOutlineStore.getState().resumeEditing("q", 1);
		const container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		act(() =>
		{
			root?.render(
				createElement(
					QueryClientProvider,
					{
						client: queryClient,
					},
					createElement(
						editableText,
						{
							nodeId: "q",
							initialValue: "q",
							layoutMode: "quote-block",
							parentId: null,
							priority: 0,
							isEditing: true,
						},
					),
				),
			);
		});
		const content = container.querySelector<HTMLElement>(".content");
		act(() =>
		{
			content?.dispatchEvent(
				new KeyboardEvent(
					"keydown",
					{
						key: "Enter",
						bubbles: true,
						cancelable: true,
					},
				),
			);
		});
		const text = container.querySelector<HTMLElement>(".innerContentContainer");
		expect(
			{
				html: content?.innerHTML,
				caret: text === null ? null : selectionTextOffsets(text).start,
			},
		).toStrictEqual(
			{
				html: '<span class="innerContentContainer">q\n<br></span>',
				caret: 2,
			},
		);
	});
});
