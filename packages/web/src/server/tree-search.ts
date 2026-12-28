import {matchNested, parseNestedQuery, parseQuery} from "@outlinedb/shared/search";
import type {MatchResult, SearchItem} from "@outlinedb/shared/search";
import {compareBinary, DEFAULT_ORDER_KEY} from "@outlinedb/shared/cache";

/** A live node as loaded for tree search. Timestamps are epoch milliseconds. */
export interface TreeSearchRow
{
	id: string;
	parentId: string | null;
	/** The node's `node_metadata.order_key`; siblings sort by it. */
	orderKey: string | null;
	name: string | null;
	note: string | null;
	createdAt: number | null;
	modifiedAt: number | null;
	completedAt: number | null;
	layoutMode: string | null;
	isMirror: boolean;
	/** A backlink item under a references root; only `is:backlink` / `in:backlink:` queries load these rows. */
	isBacklink: boolean;
	/** The MIME type of the node's live (not deleted) attachment, or null without one. */
	fileType: string | null;
}

/** Siblings by order key, a missing key as `a0`; a stable sort keeps load order among equal keys. */
export function byOrderKey(a: TreeSearchRow, b: TreeSearchRow): number
{
	return compareBinary(a.orderKey ?? DEFAULT_ORDER_KEY, b.orderKey ?? DEFAULT_ORDER_KEY);
}

export interface TreeSearchResult
{
	matchIds: string[];
	nameMatchIds: string[];
	noteMatchIds: string[];
	/** Rows a meta operator matched (is:, has:, ...), whether or not a text term matched them too: upstream's `metaMatches`. */
	metaMatchIds: string[];
	/** Nodes (excluding the root) with at least one matching descendant. */
	ancestorIds: string[];
	/** Ancestors with at least one child that neither matches nor has matching descendants. */
	halfExpandedIds: string[];
	rootHalfExpanded: boolean;
	/** Matches that are completed or sit under a completed ancestor. */
	completedMatchCount: number;
	matchCount: number;
	revealsCompleted: boolean;
}

export interface Visit
{
	id: string;
	/** The parent's index among the visits, or -1 under the search root. */
	parent: number;
	childCount: number;
	matches: boolean;
	nameMatches: boolean;
	noteMatches: boolean;
	metaMatches: boolean;
	completed: boolean;
}

export function emptyResult(revealsCompleted: boolean): TreeSearchResult
{
	return {
		matchIds: [],
		nameMatchIds: [],
		noteMatchIds: [],
		metaMatchIds: [],
		ancestorIds: [],
		halfExpandedIds: [],
		rootHalfExpanded: false,
		completedMatchCount: 0,
		matchCount: 0,
		revealsCompleted,
	};
}

// Rows from the tree snapshot are shared across requests, so their sibling index and search items (whose
// stripped, folded text `parseQuery` caches per item) are reused rather than rebuilt for every query.
const childrenCache = new WeakMap<readonly TreeSearchRow[], Map<string | null, TreeSearchRow[]>>();
const itemCache = new WeakMap<TreeSearchRow, [open?: SearchItem, underCompleted?: SearchItem]>();

function childrenByParent(rows: TreeSearchRow[]): Map<string | null, TreeSearchRow[]>
{
	const cached = childrenCache.get(rows);
	if (cached)
	{
		return cached;
	}
	const children = new Map<string | null, TreeSearchRow[]>();
	for (const row of rows)
	{
		const siblings = children.get(row.parentId);
		if (siblings)
		{
			siblings.push(row);
		}
		else
		{
			children.set(row.parentId, [row]);
		}
	}
	for (const siblings of children.values())
	{
		siblings.sort(byOrderKey);
	}
	childrenCache.set(rows, children);
	return children;
}

export function searchItem(row: TreeSearchRow, childCount: number, ancestorCompleted: boolean): SearchItem
{
	let slots = itemCache.get(row);
	if (slots === undefined)
	{
		slots = [];
		itemCache.set(row, slots);
	}
	const slot = ancestorCompleted ? 1 : 0;
	const cached = slots[slot];
	if (cached?.childCount === childCount)
	{
		return cached;
	}
	const item: SearchItem =
	{
		id: row.id,
		nameHtml: row.name ?? "",
		noteHtml: row.note ?? "",
		completedAt: row.completedAt,
		createdAt: row.createdAt,
		modifiedAt: row.modifiedAt,
		layoutMode: row.layoutMode,
		childCount,
		isMirror: row.isMirror,
		isBacklink: row.isBacklink,
		fileType: row.fileType,
		ancestorCompleted,
	};
	slots[slot] = item;
	return item;
}

export interface RowText
{
	name: string | null;
	note: string | null;
}

/** Where a paged search reads row text: `read` answers one page of at most `pageSize` ids. */
export interface RowTextSource
{
	pageSize: number;
	read(ids: readonly string[]): ReadonlyMap<string, RowText>;
}

/**
 * `entries` in their order, read in pages of `source.pageSize`, each row carrying its text from `source`
 * (rows without live text are dropped).
 */
export function* withRowText<
	T extends
	{
		row: TreeSearchRow;
	},
>(entries: Iterable<T>, source: RowTextSource): Generator<T>
{
	let page: T[] = [];
	const flush = function* (): Generator<T>
	{
		const text = source.read(page.map(({row}) => row.id));
		for (const entry of page)
		{
			const found = text.get(entry.row.id);
			if (found !== undefined)
			{
				yield {
					...entry,
					row:
					{
						...entry.row,
						name: found.name,
						note: found.note,
					},
				};
			}
		}
		page = [];
	};
	for (const entry of entries)
	{
		page.push(entry);
		if (page.length === source.pageSize)
		{
			yield* flush();
		}
	}
	if (page.length > 0)
	{
		yield* flush();
	}
}

export interface ParseOpts
{
	dateFormat?: string;
	weekStartDay?: 0 | 1;
}

export function parseTreeQuery(query: string, now: number, opts: ParseOpts)
{
	const parseOpts =
	{
		now,
		...(opts.dateFormat === undefined
			? {}
			:
				{
					dateFormat: opts.dateFormat,
				}),
		...(opts.weekStartDay === undefined
			? {}
			:
				{
					weekStartDay: opts.weekStartDay,
				}),
	};
	const nested = parseNestedQuery(query, parseOpts);
	return {
		nested,
		parsed: nested?.highlight ?? parseQuery(query, parseOpts),
	};
}

/** The result from `visits` (in document order) and the number of the search root's children. */
export function summarize(
	visits: readonly Visit[],
	rootChildCount: number,
	revealsCompleted: boolean,
): TreeSearchResult
{
	// Children follow their parent in `visits`, so a reverse pass sees every child before its parent.
	const visibleChildren = new Uint32Array(visits.length);
	let visibleRootChildren = 0;
	for (let i = visits.length - 1; i >= 0; i--)
	{
		const visit = visits[i];
		if (visit === undefined || (!visit.matches && visibleChildren[i] === 0))
		{
			continue;
		}
		if (visit.parent < 0)
		{
			visibleRootChildren += 1;
		}
		else
		{
			visibleChildren[visit.parent] = (visibleChildren[visit.parent] ?? 0) + 1;
		}
	}

	const result = emptyResult(revealsCompleted);
	for (const [i, visit] of visits.entries())
	{
		if (visit.matches)
		{
			result.matchIds.push(visit.id);
			result.matchCount += 1;
			if (visit.completed)
			{
				result.completedMatchCount += 1;
			}
			if (visit.nameMatches)
			{
				result.nameMatchIds.push(visit.id);
			}
			if (visit.noteMatches)
			{
				result.noteMatchIds.push(visit.id);
			}
			if (visit.metaMatches)
			{
				result.metaMatchIds.push(visit.id);
			}
		}
		const visibleCount = visibleChildren[i] ?? 0;
		if (visibleCount > 0)
		{
			result.ancestorIds.push(visit.id);
			if (visibleCount < visit.childCount)
			{
				result.halfExpandedIds.push(visit.id);
			}
		}
	}
	result.rootHalfExpanded = visibleRootChildren > 0 && visibleRootChildren < rootChildCount;
	return result;
}

/**
 * Port of upstream's in-place search: matches every descendant of `rootId` (the whole tree when null) against the
 * query AST, never the root itself, and reports ids in document order (parent, then children by order key).
 */
export function computeTreeSearch(
	rows: TreeSearchRow[],
	rootId: string | null,
	query: string,
	now: number,
	opts: ParseOpts = {},
): TreeSearchResult
{
	const {nested, parsed} = parseTreeQuery(query, now, opts);
	if (parsed.isEmpty())
	{
		return emptyResult(false);
	}

	const children = childrenByParent(rows);
	const rootCompleted = rootId !== null && rows.some((row) => row.id === rootId && row.completedAt !== null);
	const visits: Visit[] = [];
	const byId = nested ? new Map(rows.map((row) => [row.id, row])) : null;
	const matchRow = (row: TreeSearchRow, ancestorCompleted: boolean): MatchResult =>
	{
		const item = searchItem(row, children.get(row.id)?.length ?? 0, ancestorCompleted);
		if (!nested || !byId)
		{
			return parsed.matches(item);
		}
		const ancestors: SearchItem[] = [];
		const seen = new Set<string>([row.id]);
		for (let id = row.parentId; id !== null && !seen.has(id);)
		{
			const ancestor = byId.get(id);
			if (!ancestor)
			{
				break;
			}
			seen.add(id);
			ancestors.push(searchItem(ancestor, children.get(id)?.length ?? 0, false));
			id = ancestor.parentId;
		}
		return matchNested(
			nested,
			{
				...item,
				ancestors,
			},
		);
	};

	const walk = (parentId: string | null, parent: number, ancestorCompleted: boolean): void =>
	{
		for (const row of children.get(parentId) ?? [])
		{
			const match = matchRow(row, ancestorCompleted);
			const completed = ancestorCompleted || row.completedAt !== null;
			const index = visits.length;
			visits.push(
				{
					id: row.id,
					parent,
					childCount: children.get(row.id)?.length ?? 0,
					...match,
					completed,
				},
			);
			walk(row.id, index, completed);
		}
	};
	walk(rootId, -1, rootCompleted);
	return summarize(visits, children.get(rootId)?.length ?? 0, parsed.revealsCompleted());
}
