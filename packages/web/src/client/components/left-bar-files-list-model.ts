import type {NodeResponse} from "../../node-types.js";

/** Upstream's FilesList row filter (`Sh2` + `WF.Item.empty`): completed rows hide unless shown, empty rows always do. */
export function isListed(node: NodeResponse, showCompleted: boolean): boolean
{
	if (node.completedAt !== null && !showCompleted)
	{
		return false;
	}
	// `WF.Item.empty`'s `item:is-empty` middlewares: a divider or a live file row is never empty.
	if (node.data.layoutMode === "divider" || node.attachment?.isDeleted === false)
	{
		return true;
	}
	return Boolean(node.name) || Boolean(node.note) || node.hasChildren !== false;
}

const ROW_HEIGHT = 32;
const LIMIT_PADDING = 100;
const LIMIT_HYSTERESIS = 40;

/** Upstream's FilesList render limit: rows to the bottom of the scroller's viewport, plus 100. */
export function renderLimit({
	scrollTop,
	offsetHeight,
	rulerOffsetTop,
}: {
	scrollTop: number;
	offsetHeight: number;
	rulerOffsetTop: number;
}): number
{
	return Math.ceil(Math.max(0, scrollTop + offsetHeight - rulerOffsetTop) / ROW_HEIGHT) + LIMIT_PADDING;
}

/** The limit is only replaced when it moves by more than 40, as upstream. */
export function nextLimit(current: number, computed: number): number
{
	return Math.abs(computed - current) > LIMIT_HYSTERESIS ? computed : current;
}
