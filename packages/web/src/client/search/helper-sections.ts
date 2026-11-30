import type {FaIconKey} from "../components/fa-icon-defs.js";

export interface HelperTagLists
{
	hashTags: readonly string[];
	atTags: readonly string[];
}

export interface HelperValue
{
	label: string;
	value: string;
}

export interface HelperSection
{
	name: string;
	icon: FaIconKey;
	values: readonly HelperValue[];
	/** Shown in place of chips (the jump-to hint). */
	hint: boolean;
}

function plain(values: readonly string[]): HelperValue[]
{
	return values.map((value) => (
	{
		label: value,
		value,
	}));
}

const DATE_VALUES = plain([
	"date:",
	"date-before:",
	"date-after:",
	"day-of-week:",
	"today",
	"tomorrow",
	"yesterday",
	"this week",
	"next week",
	"last week",
	"this month",
	"next month",
	"last month",
]);

/**
 * Upstream's `search-box.helpers.*` sections in order, keeping only those with values or a component. The @TAGS
 * section always leads with upstream's constant `mentioned:` chip, so it shows even when the zoom has no at-tags.
 */
export function helperSections(tags: HelperTagLists): HelperSection[]
{
	const sections: HelperSection[] = [
		{
			name: "jumpTo",
			icon: "fal:globe",
			values: [],
			hint: true,
		},
		{
			name: "tags",
			icon: "fal:hashtag",
			values: plain(tags.hashTags),
			hint: false,
		},
		{
			name: "mentions",
			icon: "fal:at",
			values: plain(["mentioned:", ...tags.atTags]),
			hint: false,
		},
		{
			name: "dates",
			icon: "fal:calendar-days",
			values: DATE_VALUES,
			hint: false,
		},
		{
			name: "changes",
			icon: "fal:clock-rotate-left",
			values: plain(["changed:", "created:"]),
			hint: false,
		},
		{
			name: "changedBy",
			icon: "fal:users",
			values: [
				{
					label: "me",
					value: "changed-by:me",
				},
				{
					label: "others",
					value: "changed-by:others",
				},
			],
			hint: false,
		},
		{
			name: "searchOperators",
			icon: "fal:ellipsis",
			values: plain(["is:", "has:", "in:", "text:", "link:", "highlight:"]),
			hint: false,
		},
	];
	return sections.filter((section) => section.hint || section.values.length > 0);
}
