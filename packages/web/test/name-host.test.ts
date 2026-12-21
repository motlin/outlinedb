// @vitest-environment happy-dom
import {describe, expect, it} from "vite-plus/test";
import {caretTextOffset} from "../src/client/caret-dom.js";
import {nameTextElement, readNameHtml, wrapNameHtml, writeNameHtml} from "../src/client/name-host.js";

function host(inner: string): HTMLElement
{
	document.body.innerHTML = `<div class="content" contenteditable="true">${inner}</div>`;
	return document.body.firstElementChild as HTMLElement;
}

describe("a row's contenteditable .content host", () =>
{
	it("wraps the name in upstream's lone span with only its class, and reads and writes the name inside it", () =>
	{
		const content = host(wrapNameHtml("Alpha <b>bold</b>"));
		const read = readNameHtml(content);
		writeNameHtml(content, "Bravo");
		expect(
			{
				read,
				written: content.innerHTML,
			},
		).toStrictEqual(
			{
				read: "Alpha <b>bold</b>",
				written: '<span class="innerContentContainer">Bravo</span>',
			},
		);
	});

	it("gathers text typed beside the span, or into a host whose span the browser dropped, into one span and drops the browser's <br>, keeping the caret's text offset", () =>
	{
		const beside = host('<span class="innerContentContainer">ab</span>c<br>');
		getSelection()?.collapse(beside.childNodes[1], 1);
		const besideText = nameTextElement(beside);
		const besideCaret = caretTextOffset(besideText);

		const dropped = host("xy<br>");
		getSelection()?.collapse(dropped.firstChild, 2);
		const droppedText = nameTextElement(dropped);

		expect(
			{
				beside: beside.innerHTML,
				besideCaret,
				besideSame: besideText === beside.firstChild,
				dropped: dropped.innerHTML,
				droppedCaret: getSelection()?.anchorOffset,
				droppedIn: droppedText.contains(getSelection()?.anchorNode ?? null),
			},
		).toStrictEqual(
			{
				beside: '<span class="innerContentContainer">abc</span>',
				besideCaret: 3,
				besideSame: true,
				dropped: '<span class="innerContentContainer">xy</span>',
				droppedCaret: 2,
				droppedIn: true,
			},
		);
	});

	it("moves selection endpoints on the host itself, as an empty name or a triple-click leaves them, into the span", () =>
	{
		const content = host('<span class="innerContentContainer">Alpha</span>');
		const selection = getSelection()!;
		selection.setBaseAndExtent(content, 0, content, 1);
		const text = nameTextElement(content);
		expect([
			selection.anchorNode === text,
			selection.anchorOffset,
			selection.focusNode === text,
			selection.focusOffset,
		]).toStrictEqual([true, 0, true, 1]);
	});
});
