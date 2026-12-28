export {buildSearchConditions, getScoringTerms, type SearchConditions} from "./conditions.js";
export {foldPerCharacter, normalizeForSearch, normalizeWithOffsets} from "./normalize.js";
export
{
	matchNested,
	type MatchResult,
	type NestedQuery,
	nestedTextNeeds,
	parseNestedQuery,
	type OperatorContext,
	parseQuery,
	type ParseQueryOptions,
	type QueryNode,
	SEARCH_OPERATORS,
	type SearchItem,
	type SearchOperator,
	type TextNeeds,
} from "./query-ast.js";
export {normalizeDateFormat} from "./operators/dates.js";
export {type ParsedQuery, parseSearchQuery} from "./query-parser.js";
export
{
	type FieldMatch,
	highlight,
	matchField,
	matchSwitcherRow,
	splitIntoWords,
	type SwitcherRowInput,
	type SwitcherRowMatch,
} from "./switcher-match.js";
export
{
	baseScore,
	decodeHtmlEntities,
	indexText,
	nameBoost,
	resolveJoinedSec,
	type ResolveJoinedSecInput,
	staticScore,
	type StaticScoreInput,
	textFactor,
	withMonthNames,
} from "./switcher-rank.js";
export {textHolding} from "./query-nodes.js";
