import {matchNested, nestedTextNeeds} from "@outlinedb/shared/search";
import type {MatchResult, SearchItem, TextNeeds} from "@outlinedb/shared/search";
import {BACKLINK, COMPLETED, DETACHED, MIRROR, UNDER_COMPLETED} from "./switcher-search.js";
import type {SwitcherSkeleton} from "./switcher-search.js";
import {emptyResult, parseTreeQuery, summarize} from "./tree-search.js";
import type {ParseOpts, RowTextSource, TreeSearchResult, Visit} from "./tree-search.js";

/** A {@link RowTextSource} that can also say which rows' text a query needs. */
export interface SearchTextSource extends RowTextSource
{
	/** The ids of the rows whose text `needs` covers, or null for every row. May name more rows than it has to. */
	holding(needs: TextNeeds): ReadonlySet<string> | null;
}

/** NaN, a skeleton's unknown time, as null. */
function knownTime(milliseconds: number | undefined): number | null
{
	return milliseconds === undefined || Number.isNaN(milliseconds) ? null : milliseconds;
}

/**
 * `computeTreeSearch` over the whole tree held as a compact skeleton without its text, for a host that cannot hold every row's text (a 128 MB Durable Object). The text is read a page at a time in document order, only for rows whose text can change the answer, and dropped once each row is matched; a nested query keeps only the current row's ancestor chain.
 */
export function computeTreeSearchPaged(
	skeleton: SwitcherSkeleton,
	query: string,
	now: number,
	opts: ParseOpts,
	source: SearchTextSource,
): TreeSearchResult
{
	const {nested, parsed} = parseTreeQuery(query, now, opts);
	if (parsed.isEmpty())
	{
		return emptyResult(false);
	}
	const {ids, parent, depth, childCount, flags} = skeleton;
	const needed = source.holding(nested ? nestedTextNeeds(nested) : parsed.textNeeds());
	const visits: Visit[] = [];
	const visitOf = new Int32Array(ids.length).fill(-1);
	let rootChildCount = 0;
	// The current row's ancestors with their text, root first (only for a nested query).
	const path:
	{
		depth: number;
		item: SearchItem;
	}[] = [];

	const itemAt = (i: number, name: string, note: string, ancestorCompleted: boolean): SearchItem => (
	{
		id: ids[i] ?? "",
		nameHtml: name,
		noteHtml: note,
		completedAt: knownTime(skeleton.completedMs[i]),
		createdAt: knownTime(skeleton.createdMs[i]),
		modifiedAt: knownTime(skeleton.modifiedMs[i]),
		layoutMode: skeleton.layoutModes.get(i) ?? null,
		childCount: childCount[i] ?? 0,
		isMirror: ((flags[i] ?? 0) & MIRROR) !== 0,
		isBacklink: ((flags[i] ?? 0) & BACKLINK) !== 0,
		fileType: skeleton.fileTypes.get(i) ?? null,
		ancestorCompleted,
	});

	const visit = (i: number, name: string, note: string): void =>
	{
		const flag = flags[i] ?? 0;
		const item = itemAt(i, name, note, (flag & UNDER_COMPLETED) !== 0);
		let match: MatchResult;
		if (nested)
		{
			const rowDepth = depth[i] ?? 0;
			while ((path.at(-1)?.depth ?? -1) >= rowDepth)
			{
				path.pop();
			}
			item.ancestors = path.map((entry) => entry.item).toReversed();
			match = matchNested(nested, item);
			if (item.childCount > 0)
			{
				path.push(
					{
						depth: rowDepth,
						item: itemAt(i, name, note, false),
					},
				);
			}
		}
		else
		{
			match = parsed.matches(item);
		}
		const parentIndex = parent[i] ?? -1;
		visitOf[i] = visits.length;
		visits.push(
			{
				id: item.id,
				parent: parentIndex < 0 ? -1 : (visitOf[parentIndex] ?? -1),
				childCount: item.childCount,
				...match,
				completed: (flag & (COMPLETED | UNDER_COMPLETED)) !== 0,
			},
		);
	};

	/** Match the rows from `start` up to `end`, `wanted` being those among them whose text is needed. */
	const visitPage = (start: number, end: number, wanted: ReadonlySet<string>): void =>
	{
		const text = wanted.size === 0 ? null : source.read([...wanted]);
		for (let i = start; i < end; i++)
		{
			if (((flags[i] ?? 0) & DETACHED) !== 0)
			{
				continue;
			}
			if ((parent[i] ?? -1) < 0)
			{
				rootChildCount += 1;
			}
			const found = text?.get(ids[i] ?? "");
			visit(i, found?.name ?? "", found?.note ?? "");
		}
	};

	let start = 0;
	let wanted = new Set<string>();
	for (const [i, id] of ids.entries())
	{
		if (((flags[i] ?? 0) & DETACHED) === 0 && (needed === null || needed.has(id)))
		{
			wanted.add(id);
			if (wanted.size === source.pageSize)
			{
				visitPage(start, i + 1, wanted);
				start = i + 1;
				wanted = new Set();
			}
		}
	}
	visitPage(start, ids.length, wanted);
	return summarize(visits, rootChildCount, parsed.revealsCompleted());
}
