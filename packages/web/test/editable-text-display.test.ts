import {describe, expect, it, vi} from "vite-plus/test";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";

const outlineState =
{
	searchQuery: "",
};

vi.mock("../src/client/stores/outline.js", () => (
{
	shouldCommitOnBlur: () => true,
	isModalOpen: () => false,
	useOutlineStore: Object.assign(
		(selector?: (state: typeof outlineState) => unknown) => (selector ? selector(outlineState) : outlineState),
		{
			getState: () => outlineState,
		},
	),
	outlineActions: () => outlineState,
}));
vi.mock("../src/client/hooks/use-nodes.js", async () =>
{
	const {noopMutation} = await import("./helpers/stable-mutation.js");
	return {
		useCreateNode: () => noopMutation,
		useDeleteNode: () => noopMutation,
		useMoveNode: () => noopMutation,
		useUpdateNode: () => noopMutation,
	};
});
vi.mock("../src/client/hooks/use-commit-search.js", () => (
{
	usePaneTagSearch: () => () =>
	{
	},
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

const {editableText} = await import("../src/client/components/editable-text-content.js");
const {renderDatePills} = await import("../src/client/date-pills.js");
const {DEFAULT_DATE_SETTINGS} = await import("../src/client/date-settings.js");

function render(initialValue: string, isEditing: boolean): string
{
	return renderToStaticMarkup(
		createElement(
			QueryClientProvider,
			{
				client: new QueryClient(),
			},
			createElement(
				editableText,
				{
					nodeId: "alice",
					initialValue,
					parentId: null,
					priority: 0,
					isEditing,
				},
			),
		),
	);
}

describe("EditableText display markup", () =>
{
	it("renders a stored link with upstream's contentLink markup", () =>
	{
		expect(render('Go <a href="https://example.com/">#taSite</a>', false)).toBe(
			'<div class="notranslate content whitespace-pre-wrap" contentEditable="true"><span class="innerContentContainer">Go <a class="contentLink" target="_blank" rel="noreferrer" href="https://example.com/">#taSite</a></span></div>',
		);
	});

	it("renders stored <time> as an atomic pill in upstream's contenteditable .content, the same markup at rest and while editing", () =>
	{
		const name = 'due <time startYear="2026" startMonth="10" startDay="1">Thu, Oct 1, 2026</time> tail';
		expect(
			{
				editing: render(name, true),
				resting: render(name, false),
			},
		).toStrictEqual(
			{
				editing: `<div class="notranslate content whitespace-pre-wrap" contentEditable="true"><span class="innerContentContainer">${renderDatePills(name, DEFAULT_DATE_SETTINGS)}</span></div>`,
				resting: `<div class="notranslate content whitespace-pre-wrap" contentEditable="true"><span class="innerContentContainer">${renderDatePills(name, DEFAULT_DATE_SETTINGS)}</span></div>`,
			},
		);
	});
});
