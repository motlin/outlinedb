import {outboxStatus} from "@outlinedb/shared/cache";
import {backupImports, nodeContent, nodeMetadata} from "@outlinedb/shared/db";
import {FAR_FUTURE_DATE, systemTimeToIso} from "@outlinedb/shared/temporal";
import {and, count, desc, eq, isNotNull, isNull, max} from "drizzle-orm";
import {z} from "zod";
import {defineOp, ok} from "./define.js";

/**
 * Live node counts, when the cache last took a change (ISO with microseconds, or null when it holds no nodes), the newest imported backup's date, as the CLI's `cache status` reports them, and the outbox's sync health: whether a mirror's delivery to workflowy.com is paused because its connection expired, and how many writes wait.
 */
export const cacheStatus = defineOp(
	{
		input: z.object({}),
		output: z.strictObject(
			{
				totalNodes: z.number(),
				rootNodes: z.number(),
				completedNodes: z.number(),
				lastSync: z.string().nullable(),
				lastBackupImport: z.string().nullable(),
				sync: z.strictObject(
					{
						/** Whether outbox delivery and catch-up are paused until the user signs in to workflowy.com again. */
						paused: z.boolean(),
						/** The workflowy.com connection this store mirrors, or null when none does (standalone, or the Node host's API key). */
						connection: z.enum(["connected", "expired"]).nullable(),
						/** Outbox rows waiting to be delivered, not counting those a push reply left out. */
						pendingWrites: z.number(),
						/** When the oldest waiting row was written (ISO with microseconds), or null when none waits. */
						oldestPendingAt: z.string().nullable(),
						/** Rows a push reply left out: no longer sent, open until a catch-up shows them. */
						unconfirmedWrites: z.number(),
					},
				),
			},
		),
		run({db, mirrorConnection})
		{
			const live = eq(nodeContent.systemTo, FAR_FUTURE_DATE);
			const nodes = db
				.select(
					{
						total: count(),
						lastChange: max(nodeContent.systemFrom),
					},
				)
				.from(nodeContent)
				.where(live)
				.get();
			const roots = db
				.select(
					{
						count: count(),
					},
				)
				.from(nodeContent)
				.where(and(live, isNull(nodeContent.parentId)))
				.get();
			const completed = db
				.select(
					{
						count: count(),
					},
				)
				.from(nodeMetadata)
				.where(and(eq(nodeMetadata.systemTo, FAR_FUTURE_DATE), isNotNull(nodeMetadata.completedAt)))
				.get();
			const lastImport = db
				.select(
					{
						backupDate: backupImports.backupDate,
					},
				)
				.from(backupImports)
				.where(eq(backupImports.systemTo, FAR_FUTURE_DATE))
				.orderBy(desc(backupImports.backupDate))
				.limit(1)
				.get();
			const lastChange = nodes?.lastChange ?? null;
			const outbox = outboxStatus(db);
			const connection = mirrorConnection?.() ?? null;
			return ok(
				{
					totalNodes: nodes?.total ?? 0,
					rootNodes: roots?.count ?? 0,
					completedNodes: completed?.count ?? 0,
					lastSync: lastChange === null ? null : systemTimeToIso(lastChange),
					lastBackupImport: lastImport?.backupDate ?? null,
					sync:
					{
						paused: connection === "expired",
						connection,
						pendingWrites: outbox.pending,
						oldestPendingAt:
							outbox.oldestEnqueuedAt === null ? null : systemTimeToIso(outbox.oldestEnqueuedAt),
						unconfirmedWrites: outbox.flagged,
					},
				},
			);
		},
	},
);
