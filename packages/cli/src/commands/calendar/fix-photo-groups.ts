import {WorkflowyApiClient} from "@outlinedb/shared/api";
import
{
	buildPhotoGroups,
	countGroupsWithoutEvidence,
	describeStaleAttachmentData,
	loadPhotoEntryTitles,
	loadPhotoGroupRows,
	planPhotoGroup,
	WorkflowyWriteThroughClient,
} from "@outlinedb/shared/cache";
import type {PhotoGroup} from "@outlinedb/shared/cache";
import {s3Files} from "@outlinedb/shared/db";
import {resolveIdOrShortId} from "@outlinedb/shared/utils";
import {Command, Flags} from "@oclif/core";
import {max} from "drizzle-orm";
import {createDatabase} from "../../db/index.js";
import {CacheService} from "../../services/cache.js";
import {drainAfterWrite, localDeletePlan, openLocalWrites} from "../../services/local-writes.js";
import {logger} from "../../services/logger.js";
import {listBackups, resolveBackupsDirectory} from "../../utils/backup-archive.js";

/**
 * Newest attachment row in the cache versus the newest backup sitting on disk.
 * Only backup imports populate `s3_files`, so when the newest backup is younger
 * than the newest row, photos pasted since that import are invisible here.
 */
function findStaleAttachmentData(database: ReturnType<typeof createDatabase>): string | null
{
	const row = database
		.select(
			{
				newest: max(s3Files.systemFrom),
			},
		)
		.from(s3Files)
		.get();

	let newestBackup: Date | null = null;
	try
	{
		for (const backup of listBackups(resolveBackupsDirectory()))
		{
			if (newestBackup === null || backup.backupDate > newestBackup)
			{
				newestBackup = backup.backupDate;
			}
		}
	}
	catch
	{
		return null;
	}

	return describeStaleAttachmentData(row?.newest ?? null, newestBackup);
}

function describeGroup(group: PhotoGroup, titles: Map<string, string>): string
{
	const title = titles.get(group.entryId);
	const entry = title ? `entry ${group.entryId} "${title.slice(0, 60)}"` : `entry ${group.entryId}`;
	return group.kind === "wrapped" ? `wrapper ${group.wrapperId} under ${entry}` : entry;
}

export default class FixPhotoGroups extends Command
{
	static override description =
		"Unwrap blank photo-paste wrappers in the calendar and restore chronological photo order";

	static override examples = [
		"# Preview every group that would be fixed",
		"<%= config.bin %> <%= command.id %> --dry-run",
		"",
		"# Fix a single group by wrapper or entry ID",
		"<%= config.bin %> <%= command.id %> --node-id b03bd2f9bf47",
		"",
		"# Fix the first five groups",
		"<%= config.bin %> <%= command.id %> --batch-size 5",
	];

	static override flags =
	{
		"dry-run": Flags.boolean(
			{
				char: "d",
				description: "Report the groups and planned order without writing anything",
				default: false,
			},
		),
		"node-id": Flags.string(
			{
				description: "Limit processing by wrapper or entry UUID or 12-character short ID",
			},
		),
		"batch-size": Flags.integer(
			{
				char: "b",
				description: "Number of groups to fix before stopping (default: all)",
			},
		),
	};

	public async run(): Promise<void>
	{
		const {flags} = await this.parse(FixPhotoGroups);

		const database = createDatabase();
		const cacheService = new CacheService(database);
		const rows = loadPhotoGroupRows(database);

		let groups = buildPhotoGroups(rows);
		if (flags["node-id"])
		{
			// Cache-only resolution keeps --dry-run usable without an API key.
			const wanted = resolveIdOrShortId(flags["node-id"], cacheService);
			groups = groups.filter((group) => group.wrapperId === wanted || group.entryId === wanted);
			if (groups.length === 0)
			{
				this.error(`No photo group found for node ${wanted}`);
			}
		}

		const planned = groups.map((group) => (
		{
			group,
			plan: planPhotoGroup(group),
		}));
		const fixable = planned.filter((entry) => entry.plan.decision === "reverse");
		const skipped = planned.filter((entry) => entry.plan.decision !== "reverse");

		this.log(`Found ${planned.length} photo groups: ${fixable.length} to fix, ${skipped.length} left alone`);

		const skipCounts = new Map<string, number>();
		for (const {plan} of skipped)
		{
			skipCounts.set(plan.reason, (skipCounts.get(plan.reason) ?? 0) + 1);
		}
		for (const [reason, count] of skipCounts)
		{
			this.log(`  ${count} left alone: ${reason}`);
		}

		// Reported separately from the plan tally: these clusters never became
		// groups at all, so without this line a stale cache reads as a clean sweep.
		const withoutEvidence = countGroupsWithoutEvidence(rows);
		if (withoutEvidence > 0)
		{
			this.log(`  ${withoutEvidence} not examined: no attachment data in the cache`);
		}

		const staleness = findStaleAttachmentData(database);
		if (staleness)
		{
			this.warn(staleness);
		}

		const batchSize = flags["batch-size"];
		const toProcess = batchSize !== undefined && batchSize !== 0 ? fixable.slice(0, batchSize) : fixable;
		const titles = loadPhotoEntryTitles(
			database,
			toProcess.map(({group}) => group.entryId),
		);

		if (flags["dry-run"])
		{
			this.log("\n--- DRY RUN ---");
			for (const {group, plan} of toProcess)
			{
				this.log(`  ${describeGroup(group, titles)} — ${plan.decision} (${plan.reason})`);
				for (const id of plan.orderedIds)
				{
					const member = group.members.find((candidate) => candidate.id === id);
					this.log(`    ${id}  ${member?.fileName ?? "(no filename)"}`);
				}
			}
			this.log(`\nTotal: ${toProcess.length} groups would be fixed`);
			return;
		}

		if (toProcess.length === 0)
		{
			return;
		}

		const apiKey = process.env.WORKFLOWY_API_KEY;
		if (!apiKey)
		{
			this.error("WORKFLOWY_API_KEY environment variable is required");
		}

		const writes = openLocalWrites(
			database,
			new WorkflowyWriteThroughClient(
				new WorkflowyApiClient(apiKey, logger, process.env.WORKFLOWY_API_URL),
				cacheService,
			),
		);

		let fixed = 0;
		let errors = 0;

		for (const {group, plan} of toProcess)
		{
			try
			{
				// Moving to the bottom in target order lays the photos out in that order, whether they are leaving a
				// wrapper or being reordered in place.
				writes.local.moveTo(
					{
						ids: plan.orderedIds,
						parentId: group.entryId,
					},
				);

				if (group.wrapperId)
				{
					const remaining = cacheService.getChildren(group.wrapperId);
					if (remaining.length > 0)
					{
						this.warn(`Wrapper ${group.wrapperId} still has ${remaining.length} children; not deleting it`);
					}
					else
					{
						writes.local.deleteNode(group.wrapperId, await localDeletePlan(cacheService, group.wrapperId));
					}
				}

				fixed++;
				this.log(`  Fixed ${describeGroup(group, titles)} (${plan.orderedIds.length} photos)`);
			}
			catch (error)
			{
				errors++;
				this.warn(
					`Failed to fix ${describeGroup(group, titles)}: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		}

		this.log(`\nDone: ${fixed} groups fixed, ${errors} errors`);
		if (fixed > 0)
		{
			await drainAfterWrite(this, writes);
		}
	}
}
