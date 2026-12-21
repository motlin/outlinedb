import {placeSelectionAtTextOffsets, selectionTextRange} from "./caret-dom.js";

/** The class of the span inside a row's `.content` that holds the name's HTML, as upstream's `span.innerContentContainer`. */
const NAME_TEXT_CLASS = "innerContentContainer";

/** A row's `.content` inner HTML for the name `html`: upstream's lone `span.innerContentContainer`, with only its class. */
export function wrapNameHtml(html: string): string
{
	return `<span class="${NAME_TEXT_CLASS}">${html}</span>`;
}

function isKept(node: Node): boolean
{
	return !(node instanceof HTMLBRElement);
}

function isNameText(node: Node | null): node is HTMLElement
{
	return node instanceof HTMLElement && node.classList.contains(NAME_TEXT_CLASS);
}

/**
 * Selection endpoints on `.content` itself (before or after the span, where an empty name or a triple-click leaves them) moved to the same place inside the span, so caret math over the span sees them.
 */
function moveHostEndpointsInto(host: HTMLElement, text: HTMLElement): void
{
	const selection = globalThis.getSelection();
	if (
		selection === null ||
		selection.rangeCount === 0 ||
		(selection.anchorNode !== host && selection.focusNode !== host)
	)
	{
		return;
	}
	const inside = (node: Node | null, offset: number): [Node, number] =>
		node === host ? [text, offset === 0 ? 0 : text.childNodes.length] : [node ?? text, offset];
	const [anchorNode, anchorOffset] = inside(selection.anchorNode, selection.anchorOffset);
	const [focusNode, focusOffset] = inside(selection.focusNode, selection.focusOffset);
	selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
}

/**
 * The name's text span inside the row's contenteditable `.content`. Typing into an emptied name can put text or a `<br>` beside the span, or drop the span, so it first gathers every stray node into the one span (dropping `<br>`s) and keeps the selection at the same text offsets.
 */
export function nameTextElement(host: HTMLElement): HTMLElement
{
	// The Backlinks label is its own editable span.
	if (host.classList.contains(NAME_TEXT_CLASS))
	{
		return host;
	}
	const first = host.firstChild;
	if (host.childNodes.length === 1 && isNameText(first))
	{
		moveHostEndpointsInto(host, first);
		return first;
	}
	const selection = globalThis.getSelection();
	const inHost =
		selection !== null &&
		selection.rangeCount > 0 &&
		host.contains(selection.anchorNode) &&
		host.contains(selection.focusNode);
	const range = inHost ? selectionTextRange(host) : null;
	const nodes = [...host.childNodes];
	const existing = nodes.find((node) => isNameText(node));
	const text = existing ?? document.createElement("span");
	text.className = NAME_TEXT_CLASS;
	const at = existing === undefined ? nodes.length : nodes.indexOf(existing);
	text.prepend(...nodes.slice(0, at).filter(isKept));
	text.append(...nodes.slice(at + 1).filter(isKept));
	host.replaceChildren(text);
	if (range !== null)
	{
		placeSelectionAtTextOffsets(text, range.start, range.end, range.reversed);
	}
	return text;
}

/** The name HTML in the row's `.content`, as the editor holds it (before `serializeEditorHtml`). */
export function readNameHtml(host: HTMLElement): string
{
	return nameTextElement(host).innerHTML;
}

/** Replace the name HTML in the row's `.content`. */
export function writeNameHtml(host: HTMLElement, html: string): void
{
	nameTextElement(host).innerHTML = html;
}
