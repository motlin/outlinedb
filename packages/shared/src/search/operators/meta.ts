import {normalizeForSearch} from "../normalize.js";
import {ALL_TEXT, escapeRegExp, NO_TEXT, prepare, TermNode, textHolding} from "../query-nodes.js";
import type {MatchResult, QueryNode, Range, SearchItem, SearchOperator, TextNeeds} from "../query-nodes.js";

type Predicate = (item: SearchItem) => boolean;

interface MetaOptions
{
	revealsCompleted?: boolean;
	hasSearchTypeValue?: Predicate;
}

/** Port of upstream MetaMatchNode: matches on item metadata and reports `metaMatches` (whole-row highlight). */
export class MetaNode implements QueryNode
{
	constructor(
		private readonly needs: TextNeeds,
		private readonly predicate: Predicate,
		private readonly options: MetaOptions = {},
	)
	{
	}

	textNeeds(): TextNeeds
	{
		return this.needs;
	}

	matches(item: SearchItem): MatchResult
	{
		const matches = this.predicate(item);
		return {
			matches,
			nameMatches: false,
			noteMatches: false,
			metaMatches: matches,
		};
	}

	ranges(): Range[]
	{
		return [];
	}

	revealsCompleted(): boolean
	{
		return this.options.revealsCompleted ?? false;
	}

	isEmpty(): boolean
	{
		return false;
	}

	hasSearchTypeValue(item: SearchItem): boolean
	{
		return this.options.hasSearchTypeValue?.(item) ?? true;
	}

	canMetaMatch(): boolean
	{
		return true;
	}
}

/** A term matched against the note only (`in:note:"words"`). */
class NoteTermNode extends TermNode
{
	override matches(item: SearchItem): MatchResult
	{
		const noteMatches = this.test(prepare(item).note);
		return {
			matches: noteMatches,
			nameMatches: false,
			noteMatches,
			metaMatches: false,
		};
	}
}

/** A term matched only on backlink items (`in:backlink:"words"`). */
class BacklinkTermNode extends TermNode
{
	override matches(item: SearchItem): MatchResult
	{
		return item.isBacklink
			? super.matches(item)
			:
				{
					matches: false,
					nameMatches: false,
					noteMatches: false,
					metaMatches: false,
				};
	}
}

const MATCH_NOTHING = new MetaNode(NO_TEXT, () => false);

/** An operator recognised by exact (lowercased) tokens. */
function exact(
	tokens: [string, ...string[]],
	needs: TextNeeds,
	predicate: Predicate,
	options?: MetaOptions,
): SearchOperator
{
	const node = new MetaNode(needs, predicate, options);
	return {
		name: tokens[0],
		matchesToken: (token) => tokens.includes(token),
		create: () => node,
	};
}

/** An operator recognised by a prefix; `build` receives the lowercased value after the prefix. */
function prefixed(prefix: string, build: (value: string) => QueryNode): SearchOperator
{
	return {
		name: prefix,
		matchesToken: (token) => token.startsWith(prefix),
		create: (token) => build(token.slice(prefix.length)),
	};
}

function inHtml(pattern: RegExp): Predicate
{
	return (item) => pattern.test(item.nameHtml) || pattern.test(item.noteHtml);
}

function layout(...modes: string[]): Predicate
{
	return (item) => item.layoutMode !== null && modes.includes(item.layoutMode);
}

const SPAN_CLASS = /<span\b[^>]*\bclass="([^"]*)"/giu;

/** True when some `span.colored` in the name or note has a class accepted by `test`. */
function coloredSpan(test: (cls: string) => boolean): Predicate
{
	return (item) =>
		[item.nameHtml, item.noteHtml].some((html) =>
			[...html.matchAll(SPAN_CLASS)].some((match) =>
			{
				const classes = (match[1] ?? "").split(/\s+/u);
				return classes.includes("colored") && classes.some(test);
			}),
		);
}

const HREF = /<a\b[^>]*\bhref="([^"]*)"/giu;

function hrefs(item: SearchItem): string[]
{
	return [item.nameHtml, item.noteHtml].flatMap((html) => [...html.matchAll(HREF)].map((match) => match[1] ?? ""));
}

const COLORS = new Set(["red", "orange", "yellow", "green", "blue", "purple", "pink", "sky", "teal", "gray"]);

const completed: Predicate = (item) => item.completedAt !== null;
const notUnderCompleted: Predicate = (item) => !item.ancestorCompleted;

export const isComplete = exact(
	["is:complete"],
	NO_TEXT,
	completed,
	{
		revealsCompleted: true,
		hasSearchTypeValue: notUnderCompleted,
	},
);
/** Local alias for upstream's `-is:complete`. */
export const isIncomplete = exact(["is:incomplete"], NO_TEXT, (item) => !completed(item) && notUnderCompleted(item));
export const isMirror = exact(["is:mirror"], NO_TEXT, (item) => item.isMirror);
export const isBacklink = exact(["is:backlink"], NO_TEXT, (item) => item.isBacklink);
export const isTodo = exact(["is:todo", "is:task"], NO_TEXT, layout("todo", "check"));
export const isDivider = exact(["is:divider"], NO_TEXT, layout("divider"));
export const hasNote = exact(["has:note"], ALL_TEXT, (item) => item.noteHtml.trim().length > 0);
export const hasChildren = exact(["has:children"], NO_TEXT, (item) => item.childCount > 0);
// Upstream's regexes, verbatim: has:video and has:tweet test the name html, as the embeds do.
const YOUTUBE_LINK =
	/(?:https?:\/\/)?(?:youtu\.be\/|(?:www\.|m\.)?youtube\.com\/(?:watch|v|embed|shorts)(?:\.php)?(?:\?.*v=|\/))([a-zA-Z0-9_-]+)/u;
const TWEET_LINK = /https?:\/\/(twitter|x)\.com\/(?:#!\/)?(\w+)\/status(es)?\/(\d+)/u;
export const hasFile = exact(
	["has:file"],
	NO_TEXT,
	(item) => item.fileType !== undefined && item.fileType !== null && !item.fileType.startsWith("image/"),
);
export const hasImage = exact(["has:image"], NO_TEXT, (item) => item.fileType?.startsWith("image/") === true);
export const hasVideo = exact(["has:video"], textHolding("youtu"), (item) => YOUTUBE_LINK.test(item.nameHtml));
export const hasTweet = exact(["has:tweet"], textHolding("/status"), (item) => TWEET_LINK.test(item.nameHtml));
export const textBold = exact(["text:bold"], textHolding("<b"), inHtml(/<b[\s>]/iu));
export const textItalic = exact(["text:italic"], textHolding("<i"), inHtml(/<i[\s>]/iu));
export const textUnderline = exact(["text:underline"], textHolding("<u"), inHtml(/<u[\s>]/iu));
export const textStrikethrough = exact(["text:strikethrough"], textHolding("<s"), inHtml(/<s[\s>]/iu));
export const link = prefixed("link:", (value) =>
{
	const pattern = new RegExp(escapeRegExp(value), "iu");
	return new MetaNode(textHolding("<a"), (item) => hrefs(item).some((href) => pattern.test(href)));
});
export const isH1 = exact(["is:h1"], NO_TEXT, layout("h1"));
export const textH2 = exact(["text:h2"], NO_TEXT, layout("h2"));
export const textH3 = exact(["text:h3"], NO_TEXT, layout("h3"));
export const isParagraph = exact(["is:paragraph"], NO_TEXT, layout("p"));
export const id = prefixed("id:", (value) =>
{
	if (value.length === 0)
	{
		return MATCH_NOTHING;
	}
	const shortId = /^[0-9a-f]{12}$/u.test(value);
	return new MetaNode(NO_TEXT, (item) =>
	{
		const itemId = item.id.toLowerCase();
		return itemId.startsWith(value) || (shortId && itemId.replaceAll("-", "").endsWith(value));
	});
});
export const hasDate = exact(["has:date"], textHolding("<time"), inHtml(/<time\b/iu));
export const textCode = exact(["text:code"], textHolding("<code"), inHtml(/<code[\s>]/iu));
export const textColored = exact(
	["text:colored"],
	textHolding("<span"),
	coloredSpan((cls) => cls.startsWith("c-")),
);
export const textHighlighted = exact(
	["text:highlighted"],
	textHolding("<span"),
	coloredSpan((cls) => cls.startsWith("bc-")),
);
export const textColor: SearchOperator =
{
	name: "text:<color>",
	matchesToken: (token) => token.startsWith("text:") && COLORS.has(token.slice("text:".length)),
	create: (token) =>
	{
		const cls = `c-${token.slice("text:".length)}`;
		return new MetaNode(
			textHolding("<span"),
			coloredSpan((c) => c === cls),
		);
	},
};
export const highlightColor = prefixed("highlight:", (value) =>
	COLORS.has(value)
		? new MetaNode(
				textHolding("<span"),
				coloredSpan((c) => c === `bc-${value}`),
			)
		: MATCH_NOTHING,
);
export const isCodeBlock = exact(["is:code-block"], NO_TEXT, layout("code-block"));
export const isQuote = exact(["is:quote"], NO_TEXT, layout("quote-block"));

const IN_NOTE = "in:note:";
const IN_NOTE_TOKEN = /in:note:"([\w\d\s]+)"/iuy;

export const inNote: SearchOperator =
{
	name: IN_NOTE,
	parseToken(query, start)
	{
		IN_NOTE_TOKEN.lastIndex = start;
		const match = IN_NOTE_TOKEN.exec(query);
		return match === null ? null : start + match[0].length;
	},
	matchesToken: (token) => /^in:note:"[\w\d\s]+"$/iu.test(token),
	create(token)
	{
		const term = normalizeForSearch(token.slice(IN_NOTE.length + 1, -1));
		return term.length === 0 ? MATCH_NOTHING : new NoteTermNode(term, true);
	},
};

const IN_BACKLINK = "in:backlink:";
const IN_BACKLINK_TOKEN = /in:backlink:"([^"\r\n]+)"/iuy;

export const inBacklink: SearchOperator =
{
	name: IN_BACKLINK,
	parseToken(query, start)
	{
		IN_BACKLINK_TOKEN.lastIndex = start;
		const match = IN_BACKLINK_TOKEN.exec(query);
		return match === null ? null : start + match[0].length;
	},
	matchesToken: (token) => /^in:backlink:"[^"\r\n]+"$/iu.test(token),
	create(token)
	{
		const term = normalizeForSearch(token.slice(IN_BACKLINK.length + 1, -1));
		return term.length === 0 ? MATCH_NOTHING : new BacklinkTermNode(term, true);
	},
};
