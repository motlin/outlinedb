import type {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js";
import {CALENDAR_LEVELS} from "@outlinedb/shared/internal";
import type {StoreClient} from "@outlinedb/web/server-app";
import {z} from "zod";
import {errorResult, jsonResult, opError} from "./results.js";

export function registerCalendarTools(server: McpServer, store: StoreClient): void
{
	server.registerTool(
		"outlinedb_calendar_day",
		{
			description:
				"Find the 📆 Calendar day node workflowy.com uses for a date (strict metadata.calendar walk), or with ensure create it, and any missing year/month, with calendar metadata. Always use this instead of creating date nodes by name under the 📆 Calendar.",
			inputSchema:
			{
				date: z.string().describe("Date as YYYY-MM-DD"),
				ensure: z.boolean().optional().describe("Create the node when it is missing (needs internal API auth)"),
				level: z.enum(CALENDAR_LEVELS).optional().describe("Which node: day (default), week, month or year"),
				createChild: z
					.boolean()
					.optional()
					.describe("With ensure, add an empty first child to a new or empty node (default true)"),
			},
		},
		async ({date, ensure, level, createChild}) =>
		{
			const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
			if (match === null)
			{
				return errorResult(`Invalid date "${date}". Use YYYY-MM-DD.`);
			}
			const dateId = `${match[1]}${match[2]}${match[3]}`;
			const stopAt = level ?? "day";
			const found = await store.call(
				"calendar.day",
				{
					dateId,
					level: stopAt,
				},
			);
			if (found.ok)
			{
				return jsonResult(
					{
						id: found.value.id,
						created: false,
						firstChildId: found.value.firstChildId,
					},
				);
			}
			if (found.status !== 404)
			{
				return opError(found);
			}
			if (!ensure)
			{
				return errorResult(`No 📆 Calendar ${stopAt} for ${date} (pass ensure: true)`);
			}
			const ensured = await store.call(
				"calendar.ensure",
				{
					dateId,
					level: stopAt,
					createChild: String(createChild ?? true),
				},
			);
			if (!ensured.ok)
			{
				return opError(ensured);
			}
			const {dayId, created, firstChildId} = ensured.value;
			return jsonResult(
				{
					id: dayId,
					created: created.length > 0,
					firstChildId,
				},
			);
		},
	);
}

/** Calendar tools that write, registered only for a connection with write access. */
export function registerCalendarWriteTools(server: McpServer, store: StoreClient): void
{
	server.registerTool(
		"outlinedb_fix_photo_groups",
		{
			description:
				"Unwrap blank photo-paste wrappers in the 📆 Calendar and put each pasted photo group in capture order (IMG_ filename sequence), deleting emptied wrappers. Only clusters with attachment rows (from backup imports) are examined; notExamined and attachmentsImportedThrough say how current that is. Answers {dryRun, found, toFix, leftAlone: {reason: count}, notExamined, attachmentsImportedThrough, groups, fixed, errors}.",
			inputSchema:
			{
				dryRun: z.boolean().optional().describe("Report the groups and their planned order without writing"),
				nodeId: z.string().optional().describe("Only the group with this wrapper or entry id (full or short)"),
				batchSize: z
					.number()
					.int()
					.positive()
					.optional()
					.describe("Fix at most this many groups (default all)"),
			},
		},
		async (input) =>
		{
			const result = await store.call("calendar.fixPhotoGroups", input);
			return result.ok ? jsonResult(result.value) : opError(result);
		},
	);
}
