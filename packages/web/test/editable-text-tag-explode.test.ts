// @vitest-environment happy-dom
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";
import type {Root} from "react-dom/client";

declare global
{
	// React reads this to know act() wraps every update.
	var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const mutate = vi.fn<(request: {nodeId: string; name: string}) => void>();
vi.mock("../src/client/hooks/use-nodes.js", async () =>
{
	const {noopMutation} = await import("./helpers/stable-mutation.js");
	const updateNode =
	{
		...noopMutation,
		mutate,
	};
	return {
		useCreateNode: () => noopMutation,
		useDeleteNode: () => noopMutation,
		useMoveNode: () => noopMutation,
		useUpdateNode: () => updateNode,
	};
});
const toggleTagSearch = vi.fn<(tag: string) => void>();
vi.mock("../src/client/hooks/use-commit-search.js", () => (
{
	usePaneTagSearch: () => toggleTagSearch,
}));
vi.mock("../src/client/hooks/use-tag-colors.js", () => (
{
	useRemoveTagColor: () => (
	{
		mutate: () =>
		{
		},
	}),
	useSetTagColor: () => (
	{
		mutate: () =>
		{
		},
	}),
	useTagColors: () => ({}),
}));

const {act, createElement, StrictMode} = await import("react");
const {createRoot} = await import("react-dom/client");
const {QueryClient, QueryClientProvider} = await import("@tanstack/react-query");
const {editableText} = await import("../src/client/components/editable-text-content.js");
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
	mutate.mockClear();
	toggleTagSearch.mockClear();
});

describe("EditableText tag explode", () =>
{
	it("starts the editor from the exploded name even when the row's initialValue is stale", () =>
	{
		const container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		const queryClient = new QueryClient();
		const render = (isEditing: boolean): void =>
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
								initialValue: "Alice #todo later",
								parentId: null,
								priority: 0,
								isEditing,
							},
						),
					),
				);
			});
		};
		render(false);
		const tag = container.querySelector<HTMLElement>(".contentTag");
		if (tag === null)
		{
			throw new Error("tag did not render");
		}
		act(() =>
		{
			tag.dispatchEvent(
				new MouseEvent(
					"click",
					{
						bubbles: true,
						metaKey: true,
					},
				),
			);
		});
		expect(useOutlineStore.getState().editingId).toBe("alice");
		render(true);
		const editor = container.querySelector<HTMLElement>(".content");
		expect(
			{
				text: editor?.textContent,
				mutations: mutate.mock.calls.map(([args]) => args),
			},
		).toStrictEqual(
			{
				text: "Alice later",
				mutations: [
					{
						nodeId: "alice",
						name: "Alice later",
					},
				],
			},
		);
	});

	it("puts the resting row's pointer handlers on upstream's contenteditable .content: a tag click toggles the search, a text click does not edit, and a native focus edits at the DOM caret in the same element", () =>
	{
		useOutlineStore.setState(
			{
				editingId: null,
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
						client: new QueryClient(),
					},
					createElement(
						editableText,
						{
							nodeId: "alice",
							initialValue: "Alice #todo later",
							parentId: null,
							priority: 0,
							isEditing: false,
						},
					),
				),
			);
		});
		const content = container.querySelector<HTMLElement>(".content");
		const span = container.querySelector<HTMLElement>(".innerContentContainer");
		const tag = container.querySelector<HTMLElement>(".contentTag");
		if (content === null || span === null || tag === null)
		{
			throw new Error("resting row did not render");
		}
		// React traps clicks with a noop onclick on the element carrying onClick: upstream's sits on .content only.
		const handlers =
		{
			content: typeof content.onclick,
			span: span.onclick,
		};
		act(() =>
		{
			tag.dispatchEvent(
				new MouseEvent(
					"click",
					{
						bubbles: true,
						cancelable: true,
					},
				),
			);
		});
		const afterTag =
		{
			searched: toggleTagSearch.mock.calls,
			editingId: useOutlineStore.getState().editingId,
		};
		act(() =>
		{
			span.dispatchEvent(
				new MouseEvent(
					"click",
					{
						bubbles: true,
						cancelable: true,
					},
				),
			);
		});
		const afterTextClick = useOutlineStore.getState().editingId;
		// The browser puts the caret before it focuses the host for a keyboard focus; a click's caret comes after.
		const text = span.firstChild!;
		getSelection()?.collapse(text, 3);
		act(() =>
		{
			content.focus();
		});
		const {editingId, editingCaretOffset} = useOutlineStore.getState();
		expect(
			{
				handlers,
				afterTag,
				afterTextClick,
				editingId,
				editingCaretOffset,
				sameHost: container.querySelector(".content") === content,
				sameText: span.firstChild === text && content.firstChild === span,
				focused: document.activeElement === content,
				caret: [getSelection()?.anchorNode === text, getSelection()?.anchorOffset],
			},
		).toStrictEqual(
			{
				handlers:
				{
					content: "function",
					span: null,
				},
				afterTag:
				{
					searched: [["#todo"]],
					editingId: null,
				},
				afterTextClick: null,
				editingId: "alice",
				editingCaretOffset: 3,
				sameHost: true,
				sameText: true,
				focused: true,
				caret: [true, 3],
			},
		);
	});

	it("leaves a mouse press's caret to the browser when its focus edits a resting row, and selects the whole name only for a focus with no press (Tab)", () =>
	{
		useOutlineStore.setState(
			{
				editingId: null,
			},
		);
		const container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		const renderRow = (nodeId: string) =>
			createElement(
				editableText,
				{
					key: nodeId,
					nodeId,
					initialValue: "Charlie row text here",
					parentId: null,
					priority: 0,
					isEditing: useOutlineStore.getState().editingId === nodeId,
				},
			);
		const renderRows = () =>
		{
			// The app renders in StrictMode, which runs a mounting editor's effects twice.
			root?.render(
				createElement(
					StrictMode,
					null,
					createElement(
						QueryClientProvider,
						{
							client: new QueryClient(),
						},
						renderRow("charlie"),
						renderRow("delta"),
					),
				),
			);
		};
		act(renderRows);
		const unsubscribe = useOutlineStore.subscribe(renderRows);
		const contents = [...container.querySelectorAll<HTMLElement>(".content")];
		const charlie = contents.at(0);
		const delta = contents.at(1);
		if (charlie === undefined || delta === undefined)
		{
			throw new Error("rows did not render");
		}
		// Chrome focuses the pressed host first and places the click's caret after the focus handlers ran.
		getSelection()?.removeAllRanges();
		act(() =>
		{
			charlie.dispatchEvent(
				new MouseEvent(
					"mousedown",
					{
						bubbles: true,
						cancelable: true,
						button: 0,
					},
				),
			);
			charlie.focus();
		});
		const pressed =
		{
			editingId: useOutlineStore.getState().editingId,
			selected: getSelection()?.toString() ?? "",
		};
		act(() =>
		{
			delta.focus();
		});
		unsubscribe();
		expect(
			{
				pressed,
				tabbed:
				{
					editingId: useOutlineStore.getState().editingId,
					selected: getSelection()?.toString(),
				},
			},
		).toStrictEqual(
			{
				pressed:
				{
					editingId: "charlie",
					selected: "",
				},
				tabbed:
				{
					editingId: "delta",
					selected: "Charlie row text here",
				},
			},
		);
	});

	it("toggles the tag in the search when a tag inside the editing row is clicked, without placing a caret", () =>
	{
		const container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		act(() =>
		{
			root?.render(
				createElement(
					QueryClientProvider,
					{
						client: new QueryClient(),
					},
					createElement(
						editableText,
						{
							nodeId: "alice",
							initialValue: "Alice #todo later",
							parentId: null,
							priority: 0,
							isEditing: true,
						},
					),
				),
			);
		});
		const tag = container.querySelector<HTMLElement>(".content .contentTag");
		if (tag === null)
		{
			throw new Error("tag did not render");
		}
		const down = new MouseEvent(
			"mousedown",
			{
				bubbles: true,
				cancelable: true,
			},
		);
		act(() =>
		{
			tag.dispatchEvent(down);
			tag.dispatchEvent(
				new MouseEvent(
					"click",
					{
						bubbles: true,
						cancelable: true,
					},
				),
			);
		});
		expect(
			{
				prevented: down.defaultPrevented,
				searched: toggleTagSearch.mock.calls,
			},
		).toStrictEqual(
			{
				prevented: true,
				searched: [["#todo"]],
			},
		);
	});
});
