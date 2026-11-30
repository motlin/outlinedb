import
{
	buildPhotoGroups,
	countGroupsWithoutEvidence,
	loadPhotoEntryTitles,
	loadPhotoGroupRows,
	planPhotoGroup,
} from "@outlinedb/shared/cache";
import {s3Files} from "@outlinedb/shared/db";
import {parseTemporalTimestamp} from "@outlinedb/shared/temporal";
import {max} from "drizzle-orm";
import {z} from "zod";
import {defineOp, fail, ok} from "./define.js";
import {getNodeWriter, localDeletePlan, resolveNodeId} from "./nodes-shared.js";

const WRITE_CLIENT_REQUIRED = "WORKFLOWY_API_KEY environment variable is required";

const PhotoGroupSchema = z.strictObject(
	{
		entryId: z.string(),
		entryTitle: z.string(),
		wrapperId: z.string().nullable(),
		reason: z.string(),
		/** The photos in the order they end up in. */
		photos: z.array(
			z.strictObject(
				{
					id: z.string(),
					fileName: z.string().nullable(),
				},
			),
		),
	},
);

/**
 * Unwrap blank photo-paste wrappers in the calendar and put each group's photos in capture order: the same sweep as
 * `calendar fix-photo-groups`. Every group to fix is moved to the bottom of its entry in target order, then its emptied
 * wrapper is deleted. `notExamined` counts blank clusters with no attachment row; attachment rows arrive only through
 * backup imports, so `attachmentsImportedThrough` (the newest row's date) says how current that evidence is.
 */
export const calendarFixPhotoGroups = defineOp(
	{
		input: z.object(
			{
				dryRun: z.boolean().optional(),
				nodeId: z.string().optional(),
				batchSize: z.number().int().positive().optional(),
			},
		),
		output: z.strictObject(
			{
				dryRun: z.boolean(),
				found: z.number(),
				toFix: z.number(),
				leftAlone: z.record(z.string(), z.number()),
				notExamined: z.number(),
				attachmentsImportedThrough: z.string().nullable(),
				groups: z.array(PhotoGroupSchema),
				fixed: z.number(),
				errors: z.array(
					z.strictObject(
						{
							entryId: z.string(),
							error: z.string(),
						},
					),
				),
			},
		),
		async run(ctx, {dryRun = false, nodeId, batchSize})
		{
			const rows = loadPhotoGroupRows(ctx.db);
			let groups = buildPhotoGroups(rows);
			if (nodeId !== undefined)
			{
				const wanted = resolveNodeId(ctx, nodeId);
				groups = groups.filter((group) => group.wrapperId === wanted || group.entryId === wanted);
				if (groups.length === 0)
				{
					return fail(
						404,
						{
							error: `No photo group found for node ${wanted ?? nodeId}`,
						},
					);
				}
			}

			const planned = groups.map((group) => (
			{
				group,
				plan: planPhotoGroup(group),
			}));
			const fixable = planned.filter(({plan}) => plan.decision === "reverse");
			const leftAlone: Record<string, number> = {};
			for (const {plan} of planned)
			{
				if (plan.decision !== "reverse")
				{
					leftAlone[plan.reason] = (leftAlone[plan.reason] ?? 0) + 1;
				}
			}
			const toProcess = fixable.slice(0, batchSize);

			const writer = dryRun || toProcess.length === 0 ? undefined : getNodeWriter(ctx);
			if (!dryRun && toProcess.length > 0 && writer === undefined)
			{
				return fail(
					500,
					{
						error: WRITE_CLIENT_REQUIRED,
					},
				);
			}

			let fixed = 0;
			const errors:
			{
				entryId: string;
				error: string;
			}[] = [];
			if (writer !== undefined)
			{
				for (const {group, plan} of toProcess)
				{
					try
					{
						// Moving to the bottom in target order lays the photos out in that order, whether they are
						// leaving a wrapper or being reordered in place.
						writer.local.moveTo(
							{
								ids: plan.orderedIds,
								parentId: group.entryId,
							},
						);
						if (group.wrapperId !== null)
						{
							const remaining = ctx.cacheService.getChildren(group.wrapperId).length;
							if (remaining > 0)
							{
								throw new Error(
									`wrapper ${group.wrapperId} still has ${remaining} children; not deleting it`,
								);
							}
							writer.local.deleteNode(group.wrapperId, await localDeletePlan(ctx, group.wrapperId));
						}
						fixed++;
					}
					catch (error)
					{
						errors.push(
							{
								entryId: group.entryId,
								error: error instanceof Error ? error.message : String(error),
							},
						);
					}
				}
			}

			const titles = loadPhotoEntryTitles(
				ctx.db,
				toProcess.map(({group}) => group.entryId),
			);
			const newest = ctx.db
				.select(
					{
						newest: max(s3Files.systemFrom),
					},
				)
				.from(s3Files)
				.get()?.newest;
			return ok(
				{
					dryRun,
					found: planned.length,
					toFix: fixable.length,
					leftAlone,
					notExamined: countGroupsWithoutEvidence(rows),
					attachmentsImportedThrough:
						newest === undefined || newest === null
							? null
							: parseTemporalTimestamp(newest).toISOString().slice(0, 10),
					groups: toProcess.map(({group, plan}) => (
					{
						entryId: group.entryId,
						entryTitle: titles.get(group.entryId) ?? "",
						wrapperId: group.wrapperId,
						reason: plan.reason,
						photos: plan.orderedIds.map((id) => (
						{
							id,
							fileName: group.members.find((member) => member.id === id)?.fileName ?? null,
						})),
					})),
					fixed,
					errors,
				},
			);
		},
	},
);
