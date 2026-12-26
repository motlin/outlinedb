/**
 * The node wire shapes shared by the server ops that produce them and the client that consumes them. Each is inferred
 * from its output schema in `server/ops/schemas.ts` (or its op's module), so the client type cannot drift from what the ops answer.
 */

import type {z} from "zod";
import type
{
	AncestorsResponseSchema,
	BacklinkCrumbSchema,
	BacklinkItemSchema,
	BacklinksResponseSchema,
	CalendarInfoSchema,
	CreatedIdsSchema,
	DeleteEffectsSchema,
	DetachMirrorResponseSchema,
	ExpansionChangesResponseSchema,
	ExportTreeItemSchema,
	ExportTreeResponseSchema,
	FoundDateItemSchema,
	FoundDatesResponseSchema,
	HomeResponseSchema,
	MirrorLocationSchema,
	MirrorsResponseSchema,
	NodeAttachmentSchema,
	NodeChangesResponseSchema,
	NodeChildrenResponseSchema,
	NodeVerifyResponseSchema,
	NodeEnvelopeSchema,
	NodeListSchema,
	NodeResponseSchema,
	OutlineViewListSchema,
	OutlineViewResponseSchema,
	SaveEffectsSchema,
	SubtreeItemSchema,
	SubtreeItemsResponseSchema,
	SwapMirrorOriginResponseSchema,
	TableMetadataSchema,
	UpdateNodeResponseSchema,
	UpdateWithSaveResponseSchema,
	MoveNodeResponseSchema,
	CompletionResponseSchema,
} from "./server/ops/schemas.js";
import type {AccountResponseSchema} from "./server/ops/account.js";
import type {AccountAiResponseSchema} from "./server/ops/account-ai.js";
import type
{
	AppliedLayoutSchema,
	CalendarDayResponseSchema,
	CalendarDaysResponseSchema,
	CalendarDotsResponseSchema,
	CalendarEnsureResponseSchema,
	CalendarLayoutPreviewSchema,
	CalendarLayoutSchema,
	CalendarSettingsSchema,
	LayoutStepSchema,
} from "./server/ops/calendar.js";
import type {ChangeTreeNodeSchema, ChangesSchema} from "./server/ops/changes.js";
import type {CustomNodeSchema, CustomTreeResponseSchema} from "./server/ops/custom-tree.js";
import type {FeatureSetResponseSchema, FeaturesResponseSchema} from "./server/ops/features.js";
import type {PreferencesSchema} from "./server/ops/preferences.js";
import type {RelatedResponseSchema} from "./server/ops/related.js";
import type {HelperTagsSchema, LocationResponseSchema} from "./server/ops/search.js";
import type {StarsResponseSchema} from "./server/ops/stars.js";
import type {TagAutocompleteResponseSchema} from "./server/ops/tag-index.js";
import type {TagColorsResponseSchema} from "./server/ops/tags.js";
import type {WhatsNewReadSchema} from "./server/ops/whats-new.js";

export type NodeAttachment = z.output<typeof NodeAttachmentSchema>;
export type NodeResponse = z.output<typeof NodeResponseSchema>;
export type NodeListResponse = z.output<typeof NodeListSchema>;
/** One node, as `GET /nodes/:id` and the single-node writes answer it. */
export type NodeEnvelope = z.output<typeof NodeEnvelopeSchema>;
export type NodeChildrenResponse = z.output<typeof NodeChildrenResponseSchema>;
export type NodeVerifyResponse = z.output<typeof NodeVerifyResponseSchema>;
export type AncestorsResponse = z.output<typeof AncestorsResponseSchema>;
export type CreatedIdsResponse = z.output<typeof CreatedIdsSchema>;
export type DeleteEffects = z.output<typeof DeleteEffectsSchema>;
export type DetachMirrorResponse = z.output<typeof DetachMirrorResponseSchema>;
export type SwapMirrorOriginResponse = z.output<typeof SwapMirrorOriginResponseSchema>;
export type SubtreeItemsResponse = z.output<typeof SubtreeItemsResponseSchema>;
export type TableMetadata = z.output<typeof TableMetadataSchema>;
export type CalendarInfo = z.output<typeof CalendarInfoSchema>;
export type BacklinkCrumb = z.output<typeof BacklinkCrumbSchema>;
export type BacklinkItem = z.output<typeof BacklinkItemSchema>;
export type BacklinksResponse = z.output<typeof BacklinksResponseSchema>;
export type OutlineViewList = z.output<typeof OutlineViewListSchema>;
export type OutlineViewResponse = z.output<typeof OutlineViewResponseSchema>;
export type NodeChangesResponse = z.output<typeof NodeChangesResponseSchema>;
export type ExpansionChangesResponse = z.output<typeof ExpansionChangesResponseSchema>;
export type SaveEffects = z.output<typeof SaveEffectsSchema>;
export type UpdateNodeResponse = z.output<typeof UpdateNodeResponseSchema>;
/** The answers of the commands whose request may carry the text typed just before them. */
export type UpdateWithSaveResponse = z.output<typeof UpdateWithSaveResponseSchema>;
export type MoveNodeResponse = z.output<typeof MoveNodeResponseSchema>;
export type CompletionResponse = z.output<typeof CompletionResponseSchema>;
export type FoundDateItem = z.output<typeof FoundDateItemSchema>;
export type FoundDatesResponse = z.output<typeof FoundDatesResponseSchema>;
export type MirrorLocation = z.output<typeof MirrorLocationSchema>;
export type MirrorsResponse = z.output<typeof MirrorsResponseSchema>;
export type ExportTreeItem = z.output<typeof ExportTreeItemSchema>;
export type ExportTreeResponse = z.output<typeof ExportTreeResponseSchema>;
export type SubtreeItem = z.output<typeof SubtreeItemSchema>;
export type HomeResponse = z.output<typeof HomeResponseSchema>;
/** A planned restructure step of `POST /api/v1/calendar/layout/preview`. */
export type CalendarLayoutStep = z.output<typeof LayoutStepSchema>;
/** What `POST /api/v1/calendar/layout/preview` plans. */
export type CalendarLayoutPreview = z.output<typeof CalendarLayoutPreviewSchema>;
/** What `PUT /api/v1/calendar/layout` and its undo report. */
export type AppliedCalendarLayout = z.output<typeof AppliedLayoutSchema>;
/** What the Calendar Layout dialog opens with: `GET /api/v1/calendar/layout`. */
export type CalendarLayout = z.output<typeof CalendarLayoutSchema>;
export type AccountResponse = z.output<typeof AccountResponseSchema>;
export type AccountAiResponse = z.output<typeof AccountAiResponseSchema>;
export type CustomNode = z.output<typeof CustomNodeSchema>;
export type CustomTreeResponse = z.output<typeof CustomTreeResponseSchema>;
export type FeaturesResponse = z.output<typeof FeaturesResponseSchema>;
export type FeatureSetResponse = z.output<typeof FeatureSetResponseSchema>;
export type Preferences = z.output<typeof PreferencesSchema>;
/** Our What's New read state: `GET /api/v1/whats-new` and `POST /api/v1/whats-new/read`. */
export type WhatsNewRead = z.output<typeof WhatsNewReadSchema>;
export type TagColorsResponse = z.output<typeof TagColorsResponseSchema>;
export type TagAutocompleteResponse = z.output<typeof TagAutocompleteResponseSchema>;
export type StarsResponse = z.output<typeof StarsResponseSchema>;
export type CalendarSettings = z.output<typeof CalendarSettingsSchema>;
export type CalendarDayResponse = z.output<typeof CalendarDayResponseSchema>;
export type CalendarDaysResponse = z.output<typeof CalendarDaysResponseSchema>;
export type CalendarDotsResponse = z.output<typeof CalendarDotsResponseSchema>;
export type CalendarEnsureResponse = z.output<typeof CalendarEnsureResponseSchema>;
export type ChangeTreeNode = z.output<typeof ChangeTreeNodeSchema>;
export type ChangesResponse = z.output<typeof ChangesSchema>;
export type RelatedResponse = z.output<typeof RelatedResponseSchema>;
export type HelperTags = z.output<typeof HelperTagsSchema>;
export type LocationResponse = z.output<typeof LocationResponseSchema>;

/** The body an op answers with when it fails (`fail(status, {error})`). */
export interface OpErrorBody
{
	error?: string;
}

/**
 * `GET /api/v1/sync-status`, answered by the Cloudflare Worker itself rather than an op (its `UserStore.accountSync`):
 * whether the signed-in account's sync is fetching, importing, failed before any import or stopped until an admin seed,
 * how many items the run has applied, and whether a mirror's delivery is paused with writes waiting.
 */
export type AccountSync = (
	|
	  {
			/** `waiting`: a mirror account whose first sync from workflowy.com has not finished, with no run in progress. */
			phase: "idle" | "waiting" | "fetching" | "importing";
			applied: number;
	  }
	|
	  {
			/** A mirror account no run has imported yet, whose last run failed. */
			phase: "failed";
			applied: number;
			error: string;
			/** Whether the next scheduled sync retries what failed; otherwise only an admin seed does. */
			retriesOnSchedule: boolean;
	  }
	|
	  {
			/** A mirror account whose sync stopped because only an admin seed can fix what failed; nothing retries it. */
			phase: "needs_seed";
			applied: number;
			error: string;
	  }
) &
{
	/**
	 * Local writes pushed to workflowy.com whose reply left their ops out: no longer sent, kept open until a sync shows
	 * them. Absent when there are none.
	 */
	unconfirmedWrites?: UnconfirmedWrite[];
	/** Present while a mirror's delivery to workflowy.com and catch-up are paused because its connection is not usable. */
	mirrorPaused?: MirrorPaused;
};

/** One write a push reply left out: the node (its current name, null once deleted) and the part of it the write changed. */
export interface UnconfirmedWrite
{
	nodeId: string;
	name: string | null;
	aspect: string;
}

/** A mirror whose writes stopped reaching workflowy.com until the user signs in again under Settings > Workflowy. */
export interface MirrorPaused
{
	/** The connection's status: `expired` once workflowy.com refused the stored session. */
	connection: "expired";
	/** Writes waiting to be delivered, not counting those a push reply left out. */
	pendingWrites: number;
	/** When the oldest waiting write was made (ISO 8601 UTC), or null when none waits. */
	oldestPendingAt: string | null;
}

/** One tree of a `POST /api/v1/nodes/trees` body. */
export interface BulkTree
{
	name: string;
	note?: string | undefined;
	completed?: boolean | undefined;
	layoutMode?: string | undefined;
	numberedStart?: number | undefined;
	children?: BulkTree[] | undefined;
}

/** `/api/v1/workflowy-connection`: the account's link to workflowy.com, served by the Worker only. */
export type WorkflowyConnection =
	|
	  {
			connected: false;
	  }
	|
	  {
			connected: true;
			/** `expired` once workflowy.com refused the stored session: sync pauses until the user signs in again. */
			status: "connected" | "expired";
			email: string;
			/** Keep syncing (two-way mirror) after the import; off means a one-time import. */
			mirror: boolean;
			lastSyncAt: number | null;
	  };

/** One input workflowy.com's login form asks for next, such as a password or an emailed code. */
export interface WorkflowyLoginField
{
	name: string;
	/** The input's HTML `type`. */
	type: string;
	label: string;
}

/** A `/api/v1/workflowy-connection` POST that needs more: the attempt to answer and what its form asks for. */
export interface WorkflowyLoginStep
{
	attemptId: string;
	fields: WorkflowyLoginField[];
	/** The form's own errors, such as a wrong password. */
	errors: string[];
	/** Fields answered earlier that the next step sends again, because workflowy.com's form echoed them back. */
	resend: string[];
	/** Each request so far (method, path, the form's names, status, redirect, cookie names); never a value. */
	detail: string;
}

export interface WorkflowyImportFound
{
	nodes: number;
	completed: number;
	mirrors: number;
	backlinks: number;
	expandedKeys: number;
	stars: number;
	starOrder: number;
	tagColors: number;
	savedViews: number;
	settings: number;
}

/** One import run, as `/api/v1/workflowy-import` reports it (the Worker's `WorkflowyImportView`). */
export interface WorkflowyImportRun
{
	/** `queued`: waiting for its first alarm run; `fetching`: downloading the tree from workflowy.com. */
	phase: "idle" | "queued" | "fetching" | "importing" | "files";
	status: "running" | "ok" | "error" | "expired";
	message: string | null;
	startedAt: number;
	finishedAt: number | null;
	applied: number;
	found: WorkflowyImportFound;
	nodes:
	{
		added: number;
		updated: number;
		unchanged: number;
		phasedOut: number;
		metadataWritten: number;
	};
	failures:
	{
		invalidNodes: number;
		metadataSkipped: number;
	};
	files:
	{
		found: number;
		copied: number;
		alreadyCopied: number;
		failed: number;
		bytes: number;
		failures:
		{
			nodeId: string;
			fileName: string;
			error: string;
		}[];
	};
}

export interface WorkflowyImport
{
	run: WorkflowyImportRun | null;
}

/** A refused `/api/v1/workflowy-connection` or `/api/v1/workflowy-import` write: the Worker's error code and message. */
export interface WorkflowyRefusal
{
	error?: string;
	message?: string;
	/** workflowy.com's own reply to a login it answered unexpectedly (status and redacted text). */
	detail?: string;
}
