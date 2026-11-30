import {describe, expect, it} from "vite-plus/test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {z} from "zod";
import {PROJECT_ROOT, trackedFiles} from "./helpers/scan-roots.js";

/**
 * Which holidays and observances someone keeps is personal, so the emoji for
 * them live in the gitignored `.llm/gtd/journal-vocabulary.md`, never in the
 * reusable `plugins/` or `.claude/` files. Naming a specific holiday in a
 * plugin rule reveals the author's religion or culture.
 *
 * Likewise, which workout programs someone follows and how they log them is
 * personal, so program names and canonical line shapes live in the gitignored
 * `.llm/gtd/exercise-formats.md`.
 */

const HOLIDAY_NAMES =
	/\b(christmas|easter|good friday|lent|yom kippur|rosh hashanah|passover|pesach|hanukkah|chanukah|shabbat|sukkot|purim|bar mitzvah|bat mitzvah|hebrew school|ramadan|eid|diwali|holi|vesak|lunar new year)\b/iu;
const EXERCISE_PROGRAMS =
	/\b(digin|insanity|shaun t|p90x|t25|21 day fix|beachbody|body ?pump|couch to 5k|stronglifts|crossfit)\b/iu;
const SCAN_ROOTS = ["plugins", ".claude"];

function scanTracked(pattern: RegExp): string[]
{
	const violations: string[] = [];
	for (const root of SCAN_ROOTS)
	{
		for (const relativePath of trackedFiles(root))
		{
			const content = readFileSync(join(PROJECT_ROOT, relativePath), "utf8");
			content.split("\n").forEach((line, index) =>
			{
				const match = pattern.exec(line);
				if (match)
				{
					violations.push(`${relativePath}:${index + 1}: ${match[0]}`);
				}
			});
		}
	}
	return violations;
}

describe("Structural Eval: No Personal Vocabulary", () =>
{
	it("no tracked file under plugins/ or .claude/ names a specific holiday", () =>
	{
		expect(scanTracked(HOLIDAY_NAMES)).toStrictEqual([]);
	});

	it("no tracked file under plugins/ or .claude/ names a specific exercise program", () =>
	{
		expect(scanTracked(EXERCISE_PROGRAMS)).toStrictEqual([]);
	});

	it("plugins/workflowy and .claude/skills point at the hosted app and its MCP tools, never the retired Node host, CLI or local SQLite file", () =>
	{
		const retiredHost = /localhost:5176|127\.0\.0\.1:5176|dev-node|just web\b|bin\/run\.js|outlinedb\.sqlite/u;
		const violations = [...trackedFiles("plugins/workflowy"), ...trackedFiles(".claude/skills")].flatMap(
			(relativePath) =>
				readFileSync(join(PROJECT_ROOT, relativePath), "utf8")
					.split("\n")
					.flatMap((line, index) =>
					{
						const match = retiredHost.exec(line);
						return match ? [`${relativePath}:${index + 1}: ${match[0]}`] : [];
					}),
		);
		const uiDiff = readFileSync(join(PROJECT_ROOT, "plugins/workflowy/commands/ui-diff.md"), "utf8");

		expect(
			{
				violations,
				uiDiffNamesHostedApp: uiDiff.includes("https://app.outlinedb.com"),
				legacyGtdSkills: trackedFiles(".claude/skills/legacy/gtd"),
			},
		).toStrictEqual(
			{
				violations: [],
				uiDiffNamesHostedApp: true,
				legacyGtdSkills: [],
			},
		);
	});

	it("every justfile recipe that runs the CLI or opens outlinedb.sqlite is in the legacy group, as README's Local CLI section says", () =>
	{
		const legacyHost = /bin\/run\.js|outlinedb\.sqlite/u;
		const recipes:
		{
			name: string;
			groups: string[];
			text: string;
		}[] = [];
		let pendingGroups: string[] = [];
		for (const line of readFileSync(join(PROJECT_ROOT, "justfile"), "utf8").split("\n"))
		{
			const group = /^\[group\('(?<name>[^']+)'\)\]$/u.exec(line)?.groups?.name;
			const header = /^(?<name>[a-z][\w-]*)(?:\s[^:]*)?:(?!=)/u.exec(line)?.groups?.name;
			const current = recipes.at(-1);
			if (group !== undefined)
			{
				pendingGroups.push(group);
			}
			else if (header !== undefined)
			{
				recipes.push(
					{
						name: header,
						groups: pendingGroups,
						text: line,
					},
				);
				pendingGroups = [];
			}
			else if (/^\s/u.test(line) && current !== undefined)
			{
				current.text += `\n${line}`;
			}
		}
		const localRecipes = Object.fromEntries(
			recipes.filter((recipe) => legacyHost.test(recipe.text)).map((recipe) => [recipe.name, recipe.groups]),
		);

		expect(localRecipes).toStrictEqual(
			{
				"dev-node": ["legacy"],
				"backup-db": ["legacy"],
				daily: ["legacy"],
				"db-browser": ["legacy"],
				"db-cli": ["legacy"],
				"db-web": ["legacy"],
				web: ["legacy"],
				"download-backups": ["legacy"],
			},
		);
	});

	it("OutlineDB ships only the workflowy plugin, since the personal GTD plugin lives in its own repo", () =>
	{
		const marketplace = z
			.object(
				{
					plugins: z.array(
						z.object(
							{
								name: z.string(),
							},
						),
					),
				},
			)
			.parse(JSON.parse(readFileSync(join(PROJECT_ROOT, ".claude-plugin/marketplace.json"), "utf8")));
		const trackedPlugins = [...new Set(trackedFiles("plugins").map((file) => file.split("/")[1]))];

		expect(
			{
				marketplace: marketplace.plugins.map((plugin) => plugin.name),
				trackedPlugins,
			},
		).toStrictEqual(
			{
				marketplace: ["workflowy"],
				trackedPlugins: ["workflowy"],
			},
		);
	});
});
