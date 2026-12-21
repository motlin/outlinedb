// @vitest-environment happy-dom
import {describe, expect, it} from "vite-plus/test";
import {clampExtentToHost, HIDE_SELECTION_CSS, lendEditingHost} from "../src/client/hooks/use-drag-select.js";

function html(markup: string): HTMLElement
{
	document.body.innerHTML = markup;
	return document.body;
}

describe("drag-select native selection", () =>
{
	it("hides the native selection with upstream's exact rule, which loses to .content ::selection", () =>
	{
		expect(HIDE_SELECTION_CSS).toBe(
			"\n    ::selection { background: transparent }\n    ::-moz-selection { background: transparent }\n  ",
		);
	});

	it("lends a resting row's .content an editing host for the press, and leaves the editing row alone", () =>
	{
		const resting = html(
			'<div class="notranslate content whitespace-pre-wrap"><span class="innerContentContainer">Alpha</span></div>',
		).firstElementChild as HTMLElement;
		const restoreResting = lendEditingHost(resting);
		const lent = resting.getAttribute("contenteditable");
		restoreResting();
		const editing = html(
			'<div class="notranslate content"><span class="innerContentContainer editing" contenteditable="true">A</span></div>',
		).firstElementChild as HTMLElement;
		const restoreEditing = lendEditingHost(editing);
		const editingLent = editing.getAttribute("contenteditable");
		restoreEditing();
		expect([
			lent,
			resting.getAttribute("contenteditable"),
			editingLent,
			editing.getAttribute("contenteditable"),
			restoreEditing === restoreResting,
		]).toStrictEqual(["true", null, null, null, false]);
	});

	it("clamps a selection that leaves the start row to that row's end going down and its start going up", () =>
	{
		const body = html(
			'<div class="content"><span>Charlie row</span></div><div class="content"><span>Delta row</span></div>',
		);
		const [charlie, delta] = [...body.children] as [HTMLElement, HTMLElement];
		const charlieText = charlie.firstChild!.firstChild!;
		const deltaText = delta.firstChild!.firstChild!;
		const selection = document.getSelection()!;

		selection.setBaseAndExtent(charlieText, 11, deltaText, 3);
		const down = [
			clampExtentToHost(charlie, selection),
			selection.anchorNode,
			selection.anchorOffset,
			selection.focusNode,
			selection.focusOffset,
		];

		selection.setBaseAndExtent(deltaText, 9, charlieText, 4);
		const up = [
			clampExtentToHost(delta, selection),
			selection.anchorNode,
			selection.anchorOffset,
			selection.focusNode,
			selection.focusOffset,
		];

		selection.setBaseAndExtent(charlieText, 2, charlieText, 5);
		const inside = [
			clampExtentToHost(charlie, selection),
			selection.anchorNode,
			selection.anchorOffset,
			selection.focusNode,
			selection.focusOffset,
		];

		expect(
			{
				down,
				up,
				inside,
			},
		).toStrictEqual(
			{
				down: [true, charlieText, 11, charlieText, 11],
				up: [true, deltaText, 9, deltaText, 0],
				inside: [false, charlieText, 2, charlieText, 5],
			},
		);
	});
});
