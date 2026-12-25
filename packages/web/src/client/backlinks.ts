import {itemsWithShownSource} from "./completed-visibility.js";
import {isFeatureOn} from "./features.js";
import type {BacklinkCrumb, BacklinkItem, BacklinksResponse, NodeResponse} from "../node-types.js";

export {backlinksLabel} from "../backlinks-label.js";

/**
 * Upstream's `isDisplayable` for a references root: it has a root and at least
 * one backlink whose source is visible (not completed while completed items are hidden).
 */
export function isBacklinksSectionVisible(backlinks: BacklinksResponse | undefined, showCompleted: boolean): boolean
{
	if (backlinks?.rootId == null || !isFeatureOn("bdl"))
	{
		return false;
	}
	return itemsWithShownSource(backlinks.items, showCompleted).length > 0;
}

export interface BacklinkRow
{
	node: NodeResponse;
	/** The source's ancestors; undefined for an ordinary child, which has no source. */
	crumbs: BacklinkCrumb[] | undefined;
}

/**
 * The rows of a references root: its loaded children in order, each backlink item with its source's crumbs. A mirror that is not among `items` has lost its source, or its item is still loading, so it stays out.
 */
export function backlinkRows(
	items: readonly BacklinkItem[],
	children: readonly NodeResponse[] | undefined,
	showCompleted: boolean,
): BacklinkRow[]
{
	const crumbsById = new Map(items.map((item) => [item.node.id, item.crumbs]));
	const rows = (children ?? []).flatMap((node) =>
		crumbsById.has(node.id) || node.isMirror !== true
			? [
					{
						node,
						crumbs: crumbsById.get(node.id),
					},
				]
			: [],
	);
	return itemsWithShownSource(rows, showCompleted);
}
