import type {InferInsertModel, InferSelectModel} from "drizzle-orm";
import {relations, sql} from "drizzle-orm";
import {blob, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex} from "drizzle-orm/sqlite-core";
import {FAR_FUTURE_DATE} from "../temporal/constants.js";

/** The predicate of every partial closed-rows index: rows whose `system_to` is not the far-future sentinel. */
const closedRows = sql.raw(`system_to < ${String(FAR_FUTURE_DATE)}`);

/**
 * The predicate of a partial current-rows index: rows whose `system_to` is the far-future sentinel. A query uses such an
 * index only when it writes the same literal term (see `currentVersionLiteral`), never a bound parameter.
 */
const currentRows = sql.raw(`system_to = ${String(FAR_FUTURE_DATE)}`);

/** The predicate of the partial index of current outbox rows a push reply left out (see `outbox.left_out_op`). */
const leftOutRows = sql.raw(`system_to = ${String(FAR_FUTURE_DATE)} AND left_out_op IS NOT NULL`);

/**
 * node_content: Fields that affect embeddings (name, note, parentId)
 */
export const nodeContent = sqliteTable(
	"node_content",
	{
		id: text("id").notNull(),

		name: text("name"),
		note: text("note"),
		parentId: text("parent_id"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.id, table.systemFrom],
			},
		),
		uniqueIndex("node_content_system_to_idx").on(table.id, table.systemTo),
		uniqueIndex("node_content_parent_idx").on(table.parentId, table.systemFrom, table.systemTo, table.id),
		index("node_content_system_from_idx").on(table.systemFrom),
		// Partial: a full system_to index would win every live-row lookup (system_to = far future).
		index("node_content_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * node_metadata: Fields that do NOT affect embeddings
 * Changes to these fields (like sibling reordering) do not trigger embedding regeneration.
 */
export const nodeMetadata = sqliteTable(
	"node_metadata",
	{
		nodeId: text("node_id").notNull(),
		// Last 12 hex chars of UUID (after final hyphen), used for resolving Workflowy short links
		shortId: text("short_id"),

		/**
		 * Sibling order: a fractional index (base-62 digits that sort as plain strings), read in order with
		 * `created_at` and `id` as tie-breakers. Upstream positions map onto it (see `orderKeysFor`).
		 */
		orderKey: text("order_key"),

		createdAt: integer(
			"created_at",
			{
				mode: "timestamp",
			},
		),
		modifiedAt: integer(
			"modified_at",
			{
				mode: "timestamp",
			},
		),
		completedAt: integer(
			"completed_at",
			{
				mode: "timestamp",
			},
		),

		layoutMode: text("layout_mode"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.systemFrom],
			},
		),
		uniqueIndex("node_metadata_system_to_idx").on(table.nodeId, table.systemTo),
		index("node_metadata_short_id_idx").on(table.shortId, table.systemTo),
		index("node_metadata_system_from_idx").on(table.systemFrom),
		// Partial: a full system_to index would win every live-row lookup (system_to = far future).
		index("node_metadata_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * calendar_metadata: Calendar-related metadata for nodes
 * Stores calendar information like root marking, calendar levels, associated dates, etc.
 *
 * 📅 `level` vs `calendar_levels` — complementary, not redundant (investigation 2026-05-21):
 * The two fields describe different node roles and are mutually exclusive in practice.
 *   - `level` (text: 'day' | 'week' | 'month' | 'year') is set on individual *date nodes*
 *     and names the single granularity that date represents (e.g. the "Feb 11" node has
 *     level='day'). Date nodes have NO row in `calendar_levels`.
 *   - `calendar_levels` (boolean flags) is set only on the *calendar root* node (the node
 *     with root=1) and records which granularities the calendar view exposes. The root
 *     node has level=NULL.
 * Backup data confirmed: of 271 nodes with calendar metadata, 270 carry `level` only and
 * exactly 1 (the root) carries `levels` only — zero nodes carry both. Workflowy emits both
 * keys on `CalendarSchema` because one schema covers both roles; a given node populates
 * only the field appropriate to its role.
 */
export const calendarMetadata = sqliteTable(
	"calendar_metadata",
	{
		nodeId: text("node_id").notNull(),

		root: integer("root"),
		level: text("level"),
		value: text("value"),
		dateId: integer("date_id"),
		timestamp: integer("timestamp"),
		foundDates: integer("found_dates"),
		dayPrefix: integer("day_prefix"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.systemFrom],
			},
		),
		uniqueIndex("calendar_metadata_system_to_idx").on(table.nodeId, table.systemTo),
		index("calendar_metadata_root_idx").on(table.root, table.systemTo),
		index("calendar_metadata_level_idx").on(table.level, table.systemTo, table.dateId),
	],
);

/**
 * calendar_levels: Normalized calendar level flags for the calendar root node.
 * Records which granularities (day, week, month, year) the calendar view exposes.
 * Populated only for the node with calendar_metadata.root=1; date nodes use
 * calendar_metadata.level instead. See the calendar_metadata doc comment above.
 */
export const calendarLevels = sqliteTable(
	"calendar_levels",
	{
		nodeId: text("node_id").notNull(),

		day: integer("day"),
		week: integer("week"),
		month: integer("month"),
		year: integer("year"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.systemFrom],
			},
		),
		uniqueIndex("calendar_levels_system_to_idx").on(table.nodeId, table.systemTo),
	],
);

export const nodeEmbeddings = sqliteTable(
	"node_embeddings",
	{
		nodeId: text("node_id").notNull(),
		model: text("model").notNull().default("minilm"),
		embedding: blob(
			"embedding",
			{
				mode: "buffer",
			},
		).notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.model, table.systemFrom],
			},
		),
		uniqueIndex("node_embeddings_system_to_idx").on(table.nodeId, table.model, table.systemTo),
	],
);

/**
 * node_label_suggestions: Clef probabilities that a label (`#tag` or `@Name`) belongs on a node, one row per (node, label, source).
 * - labelKind: "tag" | "person"
 * - source: "clef-flash-shortlist" | "clef-flash" | "clef"
 * - contentFrom: the node_content.system_from the score was computed against, so rows for edited nodes read as stale
 */
export const nodeLabelSuggestions = sqliteTable(
	"node_label_suggestions",
	{
		nodeId: text("node_id").notNull(),
		label: text("label").notNull(),
		labelKind: text("label_kind").notNull(),
		source: text("source").notNull(),
		score: real("score").notNull(),
		contentFrom: integer("content_from").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.label, table.source, table.systemFrom],
			},
		),
		uniqueIndex("node_label_suggestions_system_to_idx").on(table.nodeId, table.label, table.source, table.systemTo),
		// Partial: a full system_to index would win every live-row lookup (system_to = far future).
		index("node_label_suggestions_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * mirrors: Normalized mirror relationships
 * - originalId: The original node being mirrored
 * - mirrorId: The node that is a mirror/copy
 * A mirror whose parent is a references root is a backlink item: its original is
 * the backlink source and the root's parent the target (see `currentBacklinkItems`).
 */
export const mirrors = sqliteTable(
	"mirrors",
	{
		mirrorId: text("mirror_id").notNull(),
		originalId: text("original_id").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.mirrorId, table.originalId, table.systemFrom],
			},
		),
		uniqueIndex("mirrors_system_to_idx").on(table.mirrorId, table.originalId, table.systemTo),
		index("mirrors_mirror_idx").on(table.mirrorId, table.systemTo),
		index("mirrors_original_idx").on(table.originalId, table.systemTo),
	],
);

export const aiMetadata = sqliteTable(
	"ai_metadata",
	{
		nodeId: text("node_id").notNull(),

		inChat: integer("in_chat").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.systemFrom],
			},
		),
		uniqueIndex("ai_metadata_system_to_idx").on(table.nodeId, table.systemTo),
	],
);

export const s3Files = sqliteTable(
	"s3_files",
	{
		nodeId: text("node_id").notNull(),

		fileName: text("file_name").notNull(),
		fileType: text("file_type").notNull(),
		objectFolder: text("object_folder"),
		isAnimatedGif: integer("is_animated_gif"),
		imageOriginalWidth: integer("image_original_width"),
		imageOriginalHeight: integer("image_original_height"),
		imageOriginalPixels: integer("image_original_pixels"),
		isDeleted: integer("is_deleted"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.systemFrom],
			},
		),
		uniqueIndex("s3_files_system_to_idx").on(table.nodeId, table.systemTo),
	],
);

export const changesMetadata = sqliteTable(
	"changes_metadata",
	{
		nodeId: text("node_id").notNull(),

		ctBy: integer("ct_by").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.systemFrom],
			},
		),
		uniqueIndex("changes_metadata_system_to_idx").on(table.nodeId, table.systemTo),
	],
);

export const referencesRoots = sqliteTable(
	"references_roots",
	{
		nodeId: text("node_id").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.systemFrom],
			},
		),
		uniqueIndex("references_roots_system_to_idx").on(table.nodeId, table.systemTo),
	],
);

/**
 * outbox: which aspect of which node is ahead of workflowy.com in mirror mode. A current row is pending; the drain
 * closes it once upstream acknowledged the op. The change itself is the node's current local state. `node_id` is a
 * reference, not an owner: a pending delete must outlive its node. A current row with `left_out_op` is flagged: the
 * push reply left its op out, so the drain no longer sends it, and it stays open until a catch-up shows that op or a
 * new local write to the aspect sends it again.
 */
export const outbox = sqliteTable(
	"outbox",
	{
		nodeId: text("node_id").notNull(),
		/** create | name | note | placement | completion | metadata | mirror | delete */
		aspect: text("aspect").notNull(),
		/** System time of the first local write still pending for this aspect. */
		enqueuedAt: integer("enqueued_at").notNull(),
		/** Null until a drain fails on this row. */
		lastError: text("last_error"),
		/**
		 * The type of the op a push reply left out (`move`, `edit`, ...) on a flagged row, whose effect workflowy.com
		 * was never seen to hold; null on a row the drain sends.
		 */
		leftOutOp: text("left_out_op"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.aspect, table.systemFrom],
			},
		),
		uniqueIndex("outbox_system_to_idx").on(table.nodeId, table.aspect, table.systemTo),
		index("outbox_closed_at_idx").on(table.systemTo).where(closedRows),
		// The pending rows in drain order, so reading them never scans the closed versions every drain leaves behind.
		index("outbox_pending_idx").on(table.enqueuedAt, table.nodeId, table.aspect).where(currentRows),
		// The flagged rows alone, so every catch-up checks for them without walking the pending rows.
		index("outbox_left_out_idx").on(table.nodeId, table.aspect).where(leftOutRows),
	],
);

/**
 * account_outbox: which piece of account-level state is ahead of workflowy.com in mirror mode, keyed by its business
 * key. A current row is pending; the drain closes it once upstream acknowledged the change. The change itself is the
 * current local value in the account tables or the expansion store.
 */
export const accountOutbox = sqliteTable(
	"account_outbox",
	{
		/** root_metadata | setting | saved_view | expansion */
		subject: text("subject").notNull(),
		/**
		 * The business key within the subject: a root metadata path (segments joined by U+001F), a setting name, a
		 * saved view's location key, or an expansion key.
		 */
		key: text("key").notNull(),
		/** System time of the first local write still pending for this key. */
		enqueuedAt: integer("enqueued_at").notNull(),
		/** Null until a drain fails on this row. */
		lastError: text("last_error"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.subject, table.key, table.systemFrom],
			},
		),
		uniqueIndex("account_outbox_system_to_idx").on(table.subject, table.key, table.systemTo),
		index("account_outbox_closed_at_idx").on(table.systemTo).where(closedRows),
		// The pending rows in drain order, so reading them never scans the closed versions every drain leaves behind.
		index("account_outbox_pending_idx").on(table.enqueuedAt, table.subject, table.key).where(currentRows),
	],
);

export const backupImports = sqliteTable(
	"backup_imports",
	{
		filename: text("filename").notNull(),
		backupDate: text("backup_date").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.filename, table.systemFrom],
			},
		),
		uniqueIndex("backup_imports_system_to_idx").on(table.filename, table.systemTo),
	],
);

/**
 * api_import_timestamp: Tracks direct API import wall-clock times
 * Unlike backup_imports which tracks backup file high watermarks (filename + date),
 * this table tracks timestamps for API-driven ingestion pipelines:
 *   - `account`: when the account tables were last refreshed or written (the 30s staleness check).
 *   - `expanded_nodes`: when a whole-tree import last seeded `expanded_nodes` (absent until then).
 */
export const apiImportTimestamp = sqliteTable(
	"api_import_timestamp",
	{
		name: text("name").notNull(),
		timestamp: integer(
			"timestamp",
			{
				mode: "timestamp",
			},
		),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.name, table.systemFrom],
			},
		),
		uniqueIndex("api_import_timestamp_system_to_idx").on(table.name, table.systemTo),
		index("api_import_timestamp_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * calendar_layout_applies: the last Calendar Layout applied under each calendar root, as the system time just
 * before its push. Undo diffs the root's subtree as of just before `applied_at_system_time` against the subtree
 * now, so no undo writes are stored; undoing phases the row out.
 */
export const calendarLayoutApplies = sqliteTable(
	"calendar_layout_applies",
	{
		rootId: text("root_id").notNull(),
		appliedAtSystemTime: integer("applied_at_system_time").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.rootId, table.systemFrom],
			},
		),
		uniqueIndex("calendar_layout_applies_system_to_idx").on(table.rootId, table.systemTo),
		index("calendar_layout_applies_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * account: the signed-in Workflowy account, from the initialization data: `date_joined_sec` (the epoch upstream's relative timestamps count from), `entropy_key` (the salt of deterministic ids), and `username`/`email` from its settings.
 */
export const account = sqliteTable(
	"account",
	{
		userId: text("user_id").notNull(),
		fullName: text("full_name"),
		dateJoinedSec: integer("date_joined_sec").notNull(),
		entropyKey: text("entropy_key"),
		username: text("username"),
		email: text("email"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.userId, table.systemFrom],
			},
		),
		uniqueIndex("account_system_to_idx").on(table.userId, table.systemTo),
		index("account_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * root_preferences: the scalar values of upstream's root (Home) metadata, one column per key path (`slash.discovered` is `slash_discovered`, `weekly-report.on` is `weekly_report_on`, `layoutMode` is `home_layout_mode`). Booleans are 0/1; NULL means the key is absent.
 */
export const rootPreferences = sqliteTable(
	"root_preferences",
	{
		userId: text("user_id").notNull(),
		dateFormat: text("date_format"),
		timeFormat: text("time_format"),
		weekStartDay: integer("week_start_day"),
		slashDiscovered: integer("slash_discovered"),
		notesRootId: text("notes_root_id"),
		weeklyReportOn: integer("weekly_report_on"),
		homeLayoutMode: text("home_layout_mode"),
		latestColorAttribute: integer("latest_color_attribute"),
		latestColorValue: integer("latest_color_value"),
		searchForChangesAfter: integer("search_for_changes_after"),
		starringIsSynced: integer("starring_is_synced"),
		aiEmbeddingStatus: text("ai_embedding_status"),
		aiEmbeddingTooltipDismissed: integer("ai_embedding_tooltip_dismissed"),
		aiMailboxId: text("ai_mailbox_id"),
		cmdMetricsFailed: integer("cmd_metrics_failed"),
		calendarRootId: text("calendar_root_id"),
		calendarTsAddedV2: integer("calendar_ts_added_v2"),
		calendarTooltipSeen: integer("calendar_tooltip_seen"),
		calendarDateIdAddedV1: integer("calendar_date_id_added_v1"),
		emojiSelected: text("emoji_selected"),
		inboxId: text("inbox_id"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.userId, table.systemFrom],
			},
		),
		uniqueIndex("root_preferences_system_to_idx").on(table.userId, table.systemTo),
		index("root_preferences_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * account_settings: the account's scalar server settings. Flags are 0/1 (upstream sends booleans or `"yes"`/`"no"`); NULL means the setting is absent.
 */
export const accountSettings = sqliteTable(
	"account_settings",
	{
		userId: text("user_id").notNull(),
		theme: text("theme"),
		font: text("font"),
		timezone: text("timezone"),
		showCompleted: integer("show_completed"),
		showKeyboardShortcuts: integer("show_keyboard_shortcuts"),
		sameColorForLinks: integer("same_color_for_links"),
		strikeThroughCompletedTodos: integer("strike_through_completed_todos"),
		displayImagePreviewsAsThumbnails: integer("display_image_previews_as_thumbnails"),
		ignoreYoutube: integer("ignore_youtube"),
		ignoreYtShort: integer("ignore_yt_short"),
		ignoreTwitter: integer("ignore_twitter"),
		ignoreLoom: integer("ignore_loom"),
		unsubscribeFromSummaryEmails: integer("unsubscribe_from_summary_emails"),
		unsubscribeFromCommentsEmails: integer("unsubscribe_from_comments_emails"),
		backupToDropbox: integer("backup_to_dropbox"),
		mfaEnabled: integer("mfa_enabled"),
		aiDefaultAgentId: text("ai_default_agent_id"),
		aiContextLimit: integer("ai_context_limit"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.userId, table.systemFrom],
			},
		),
		uniqueIndex("account_settings_system_to_idx").on(table.userId, table.systemTo),
		index("account_settings_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * tag_colors: root metadata `color.tags`: each tag's color index, keyed by the tag as upstream writes it (`#tag` or `@person`).
 */
export const tagColors = sqliteTable(
	"tag_colors",
	{
		tag: text("tag").notNull(),
		colorIndex: integer("color_index").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.tag, table.systemFrom],
			},
		),
		uniqueIndex("tag_colors_system_to_idx").on(table.tag, table.systemTo),
		index("tag_colors_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * stars: root metadata `starring.locations`: each starred location key and the tree root it belongs to (`"None"` for the main tree).
 */
export const stars = sqliteTable(
	"stars",
	{
		locationKey: text("location_key").notNull(),
		treeRoot: text("tree_root").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.locationKey, table.systemFrom],
			},
		),
		uniqueIndex("stars_system_to_idx").on(table.locationKey, table.systemTo),
		index("stars_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * star_order: root metadata `starring.order`, one row per comma-separated entry (`<treeRoot>/<nodeId>/<query>`) at its position; no rows when upstream sends no order. The entries are kept verbatim rather than as a position on `stars`, since upstream does not keep the two in step.
 */
export const starOrder = sqliteTable(
	"star_order",
	{
		position: integer("position").notNull(),
		entry: text("entry").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.position, table.systemFrom],
			},
		),
		uniqueIndex("star_order_system_to_idx").on(table.position, table.systemTo),
		index("star_order_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * location_renames: root metadata `location.renamed`: a star's custom name, keyed by its order entry.
 */
export const locationRenames = sqliteTable(
	"location_renames",
	{
		locationKey: text("location_key").notNull(),
		name: text("name").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.locationKey, table.systemFrom],
			},
		),
		uniqueIndex("location_renames_system_to_idx").on(table.locationKey, table.systemTo),
		index("location_renames_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * enabled_features: settings `features`: each feature flag upstream reports, 0/1.
 */
export const enabledFeatures = sqliteTable(
	"enabled_features",
	{
		codename: text("codename").notNull(),
		enabled: integer("enabled").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.codename, table.systemFrom],
			},
		),
		uniqueIndex("enabled_features_system_to_idx").on(table.codename, table.systemTo),
		index("enabled_features_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * visible_features: the server's visible feature list (one Settings > Features row each), in server order.
 */
export const visibleFeatures = sqliteTable(
	"visible_features",
	{
		codename: text("codename").notNull(),
		name: text("name").notNull(),
		label: text("label"),
		description: text("description"),
		position: integer("position").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.codename, table.systemFrom],
			},
		),
		uniqueIndex("visible_features_system_to_idx").on(table.codename, table.systemTo),
		index("visible_features_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * expanded_nodes: the account's expanded-node keys (the first 8 chars of each id, plus `v_` mirror-instance and `leftbar__` keys), one row per expanded key; see `cache/expansion-store.ts`.
 */
export const expandedNodes = sqliteTable(
	"expanded_nodes",
	{
		shortKey: text("short_key").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.shortKey, table.systemFrom],
			},
		),
		uniqueIndex("expanded_nodes_system_to_idx").on(table.shortKey, table.systemTo),
		index("expanded_nodes_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * pane_expanded_nodes: each open secondary pane's own expanded keys (as in `expanded_nodes`), keyed by the pane's
 * upstream id. Upstream never saves a pane's expansion; ours lives here only so a pane's view loads walk the rows that
 * pane expands. Never delivered to workflowy.com; see `cache/expansion-store.ts`.
 */
export const paneExpandedNodes = sqliteTable(
	"pane_expanded_nodes",
	{
		paneId: text("pane_id").notNull(),
		shortKey: text("short_key").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.paneId, table.shortKey, table.systemFrom],
			},
		),
		uniqueIndex("pane_expanded_nodes_system_to_idx").on(table.paneId, table.shortKey, table.systemTo),
		index("pane_expanded_nodes_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * changelog_reads: root metadata `changelog.read`: each changelog entry's read flag, 0/1.
 */
export const changelogReads = sqliteTable(
	"changelog_reads",
	{
		entry: text("entry").notNull(),
		read: integer("read").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.entry, table.systemFrom],
			},
		),
		uniqueIndex("changelog_reads_system_to_idx").on(table.entry, table.systemTo),
		index("changelog_reads_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * whats_new_reads: our own What's New entries the user has seen, one live row per entry id. Kept apart from
 * changelog_reads, which mirrors upstream's `changelog.read` for upstream's entries.
 */
export const whatsNewReads = sqliteTable(
	"whats_new_reads",
	{
		entry: text("entry").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.entry, table.systemFrom],
			},
		),
		uniqueIndex("whats_new_reads_system_to_idx").on(table.entry, table.systemTo),
		index("whats_new_reads_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * surveys: root metadata `surveys`: each in-app survey's status ("submitted" or "dismissed"), its 1-5 rating when
 * submitted, and when it was set (Unix ms). Upstream never re-shows a survey that has an entry; its only survey trigger
 * is dev-only (localhost:8000), so we keep these rows for parity and do not port the survey dialog.
 */
export const surveys = sqliteTable(
	"surveys",
	{
		survey: text("survey").notNull(),
		status: text("status"),
		rating: integer("rating"),
		at: integer("at"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.survey, table.systemFrom],
			},
		),
		uniqueIndex("surveys_system_to_idx").on(table.survey, table.systemTo),
		index("surveys_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * saved_views: settings `saved_views_json`, one row per saved view at its position: the zoomed project, its auxiliary tree root, and the search query.
 */
export const savedViews = sqliteTable(
	"saved_views",
	{
		position: integer("position").notNull(),
		projectId: text("project_id"),
		auxiliaryRootProjectId: text("auxiliary_root_project_id"),
		searchQuery: text("search_query"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.position, table.systemFrom],
			},
		),
		uniqueIndex("saved_views_system_to_idx").on(table.position, table.systemTo),
		index("saved_views_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * ai_assistants: settings `ai.assistants`: each AI assistant upstream offers, in its order.
 */
export const aiAssistants = sqliteTable(
	"ai_assistants",
	{
		assistantId: text("assistant_id").notNull(),
		name: text("name"),
		model: text("model"),
		systemUserId: integer("system_user_id"),
		position: integer("position").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.assistantId, table.systemFrom],
			},
		),
		uniqueIndex("ai_assistants_system_to_idx").on(table.assistantId, table.systemTo),
		index("ai_assistants_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * ai_prompt_buttons: settings `ai.prompt_buttons`: each prompt button of each kind (`draft`, `reply`) at its position.
 */
export const aiPromptButtons = sqliteTable(
	"ai_prompt_buttons",
	{
		kind: text("kind").notNull(),
		position: integer("position").notNull(),
		buttonId: text("button_id"),
		name: text("name"),
		icon: text("icon"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.kind, table.position, table.systemFrom],
			},
		),
		uniqueIndex("ai_prompt_buttons_system_to_idx").on(table.kind, table.position, table.systemTo),
		index("ai_prompt_buttons_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * tree_transactions: the transaction id a tree's edge tables are current to, which every `/push_and_poll` starts from (see `cache/tree-transaction.ts`); `tree_id` is `"main"` for the main tree.
 */
export const treeTransactions = sqliteTable(
	"tree_transactions",
	{
		treeId: text("tree_id").notNull(),
		transactionId: text("transaction_id").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.treeId, table.systemFrom],
			},
		),
		uniqueIndex("tree_transactions_system_to_idx").on(table.treeId, table.systemTo),
		index("tree_transactions_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * file_blobs: local copies of attachment bytes downloaded by `files mirror`.
 * One live version per attachment node; `local_path` is relative to the
 * mirror's store directory and content-addressed by `sha256`. `status` is "ok"
 * or "error" (with `error` holding the message); error versions are retried on
 * the next run, which phases them out, so failure history is kept. The
 * download time is the `system_from`.
 */
export const fileBlobs = sqliteTable(
	"file_blobs",
	{
		nodeId: text("node_id").notNull(),
		status: text("status").notNull(),
		sha256: text("sha256"),
		size: integer("size"),
		contentType: text("content_type"),
		localPath: text("local_path"),
		error: text("error"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.systemFrom],
			},
		),
		uniqueIndex("file_blobs_system_to_idx").on(table.nodeId, table.systemTo),
		index("file_blobs_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * node_tags: each live item's distinct tags, derived from its live `node_content`
 * name and note (and `node_metadata.layout_mode`: a code block has none) by
 * `itemTags`. `tag_key` is the tag's lowercase form, `tag` its first-seen
 * casing in that item. Derived and rebuildable, so not bitemporal: every unit
 * of work rewrites the rows of the nodes it touched (see `cache/node-tags.ts`).
 */
export const nodeTags = sqliteTable(
	"node_tags",
	{
		nodeId: text("node_id").notNull(),
		tagKey: text("tag_key").notNull(),
		tag: text("tag").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.tagKey],
			},
		),
		index("node_tags_tag_key_idx").on(table.tagKey),
	],
);

/**
 * node_display_metadata: a node's display settings from upstream item
 * metadata that the public API does not return, imported from the internal
 * API's `/get_tree_data/` and written after accepted metadata edits. One row
 * only while any field is set; booleans are 0/1.
 *   - `numbered_start`: `metadata.numbered_start`, a numbered list's first number.
 *   - `restorable_unique_node`: `metadata.restorableUniqueNode`, set on calendar level nodes.
 *   - `table_headers`, `table_skip_headers`, `table_bg`: `metadata.table.headers`,
 *     `.skipHeaders` and `.bg`; `.sizes` lives in `node_table_cell_sizes`.
 *   - `priority_default_to_bottom`: `metadata.priority.defaultToBottom`.
 * Separate from `node_metadata`, which versions on every reorder or modified
 * change, while these rarely change.
 */
export const nodeDisplayMetadata = sqliteTable(
	"node_display_metadata",
	{
		nodeId: text("node_id").notNull(),

		numberedStart: integer("numbered_start"),
		restorableUniqueNode: integer("restorable_unique_node"),
		tableHeaders: integer("table_headers"),
		tableSkipHeaders: integer("table_skip_headers"),
		tableBg: text("table_bg"),
		priorityDefaultToBottom: integer("priority_default_to_bottom"),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.systemFrom],
			},
		),
		uniqueIndex("node_display_metadata_system_to_idx").on(table.nodeId, table.systemTo),
		index("node_display_metadata_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

/**
 * node_table_cell_sizes: a table node's column widths, upstream's
 * `metadata.table.sizes` map of header cell (a node id) to width, one row per entry.
 */
export const nodeTableCellSizes = sqliteTable(
	"node_table_cell_sizes",
	{
		nodeId: text("node_id").notNull(),
		cellId: text("cell_id").notNull(),
		size: real("size").notNull(),

		systemFrom: integer("system_from").notNull(),
		systemTo: integer("system_to").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.nodeId, table.cellId, table.systemFrom],
			},
		),
		uniqueIndex("node_table_cell_sizes_system_to_idx").on(table.nodeId, table.cellId, table.systemTo),
		index("node_table_cell_sizes_closed_at_idx").on(table.systemTo).where(closedRows),
	],
);

export const nodeContentRelations = relations(nodeContent, ({one, many}) => (
{
	metadata: one(
		nodeMetadata,
		{
			fields: [nodeContent.id, nodeContent.systemTo],
			references: [nodeMetadata.nodeId, nodeMetadata.systemTo],
		},
	),
	// Mirrors where this node is the original (other nodes mirror this one)
	mirrorsAsOriginal: many(
		mirrors,
		{
			relationName: "original",
		},
	),
	// Mirrors where this node is the mirror copy
	mirrorsAsCopy: many(
		mirrors,
		{
			relationName: "mirror",
		},
	),
	aiMetadata: one(
		aiMetadata,
		{
			fields: [nodeContent.id, nodeContent.systemTo],
			references: [aiMetadata.nodeId, aiMetadata.systemTo],
		},
	),
	s3File: one(
		s3Files,
		{
			fields: [nodeContent.id, nodeContent.systemTo],
			references: [s3Files.nodeId, s3Files.systemTo],
		},
	),
	changesMetadata: one(
		changesMetadata,
		{
			fields: [nodeContent.id, nodeContent.systemTo],
			references: [changesMetadata.nodeId, changesMetadata.systemTo],
		},
	),
	referencesRoot: one(
		referencesRoots,
		{
			fields: [nodeContent.id, nodeContent.systemTo],
			references: [referencesRoots.nodeId, referencesRoots.systemTo],
		},
	),
	calendar: one(
		calendarMetadata,
		{
			fields: [nodeContent.id, nodeContent.systemTo],
			references: [calendarMetadata.nodeId, calendarMetadata.systemTo],
		},
	),
	nodeEmbeddings: many(nodeEmbeddings),
	displayMetadata: one(
		nodeDisplayMetadata,
		{
			fields: [nodeContent.id, nodeContent.systemTo],
			references: [nodeDisplayMetadata.nodeId, nodeDisplayMetadata.systemTo],
		},
	),
	tableCellSizes: many(nodeTableCellSizes),
}));

export const nodeTableCellSizesRelations = relations(nodeTableCellSizes, ({one}) => (
{
	content: one(
		nodeContent,
		{
			fields: [nodeTableCellSizes.nodeId],
			references: [nodeContent.id],
		},
	),
}));

export const nodeMetadataRelations = relations(nodeMetadata, ({one}) => (
{
	content: one(
		nodeContent,
		{
			fields: [nodeMetadata.nodeId, nodeMetadata.systemTo],
			references: [nodeContent.id, nodeContent.systemTo],
		},
	),
}));

export const mirrorsRelations = relations(mirrors, ({one}) => (
{
	// The original node being mirrored
	original: one(
		nodeContent,
		{
			fields: [mirrors.originalId],
			references: [nodeContent.id],
			relationName: "original",
		},
	),
	// The node that is the mirror/copy
	mirror: one(
		nodeContent,
		{
			fields: [mirrors.mirrorId],
			references: [nodeContent.id],
			relationName: "mirror",
		},
	),
}));

export const aiMetadataRelations = relations(aiMetadata, ({one}) => (
{
	content: one(
		nodeContent,
		{
			fields: [aiMetadata.nodeId, aiMetadata.systemTo],
			references: [nodeContent.id, nodeContent.systemTo],
		},
	),
}));

export const s3FilesRelations = relations(s3Files, ({one}) => (
{
	content: one(
		nodeContent,
		{
			fields: [s3Files.nodeId, s3Files.systemTo],
			references: [nodeContent.id, nodeContent.systemTo],
		},
	),
}));

export const changesMetadataRelations = relations(changesMetadata, ({one}) => (
{
	content: one(
		nodeContent,
		{
			fields: [changesMetadata.nodeId, changesMetadata.systemTo],
			references: [nodeContent.id, nodeContent.systemTo],
		},
	),
}));

export const referencesRootsRelations = relations(referencesRoots, ({one}) => (
{
	content: one(
		nodeContent,
		{
			fields: [referencesRoots.nodeId, referencesRoots.systemTo],
			references: [nodeContent.id, nodeContent.systemTo],
		},
	),
}));

export const nodeEmbeddingsRelations = relations(nodeEmbeddings, ({one}) => (
{
	content: one(
		nodeContent,
		{
			fields: [nodeEmbeddings.nodeId],
			references: [nodeContent.id],
		},
	),
}));

export const calendarMetadataRelations = relations(calendarMetadata, ({one}) => (
{
	content: one(
		nodeContent,
		{
			fields: [calendarMetadata.nodeId, calendarMetadata.systemTo],
			references: [nodeContent.id, nodeContent.systemTo],
		},
	),
	levels: one(
		calendarLevels,
		{
			fields: [calendarMetadata.nodeId, calendarMetadata.systemTo],
			references: [calendarLevels.nodeId, calendarLevels.systemTo],
		},
	),
}));

export const calendarLevelsRelations = relations(calendarLevels, ({one}) => (
{
	calendarMetadata: one(
		calendarMetadata,
		{
			fields: [calendarLevels.nodeId, calendarLevels.systemTo],
			references: [calendarMetadata.nodeId, calendarMetadata.systemTo],
		},
	),
}));

// Type exports for use in the application
export type NodeContentType = InferSelectModel<typeof nodeContent>;
export type NewNodeContent = InferInsertModel<typeof nodeContent>;
export type NodeMetadataType = InferSelectModel<typeof nodeMetadata>;
export type NewNodeMetadata = InferInsertModel<typeof nodeMetadata>;

export type NodeEmbedding = InferSelectModel<typeof nodeEmbeddings>;
export type NewNodeEmbedding = InferInsertModel<typeof nodeEmbeddings>;
export type NodeLabelSuggestion = InferSelectModel<typeof nodeLabelSuggestions>;
export type NewNodeLabelSuggestion = InferInsertModel<typeof nodeLabelSuggestions>;
export type Mirror = InferSelectModel<typeof mirrors>;
export type NewMirror = InferInsertModel<typeof mirrors>;
export type AiMetadata = InferSelectModel<typeof aiMetadata>;
export type NewAiMetadata = InferInsertModel<typeof aiMetadata>;
export type S3File = InferSelectModel<typeof s3Files>;
export type NewS3File = InferInsertModel<typeof s3Files>;
export type ChangesMetadata = InferSelectModel<typeof changesMetadata>;
export type NewChangesMetadata = InferInsertModel<typeof changesMetadata>;
export type ReferencesRoot = InferSelectModel<typeof referencesRoots>;
export type NewReferencesRoot = InferInsertModel<typeof referencesRoots>;
export type BackupImport = InferSelectModel<typeof backupImports>;
export type NewBackupImport = InferInsertModel<typeof backupImports>;
export type ApiImportTimestamp = InferSelectModel<typeof apiImportTimestamp>;
export type NewApiImportTimestamp = InferInsertModel<typeof apiImportTimestamp>;
export type CalendarMetadata = InferSelectModel<typeof calendarMetadata>;
export type NewCalendarMetadata = InferInsertModel<typeof calendarMetadata>;
export type CalendarLevels = InferSelectModel<typeof calendarLevels>;
export type NewCalendarLevels = InferInsertModel<typeof calendarLevels>;
export type NodeDisplayMetadata = InferSelectModel<typeof nodeDisplayMetadata>;
export type NewNodeDisplayMetadata = InferInsertModel<typeof nodeDisplayMetadata>;
export type NodeTableCellSize = InferSelectModel<typeof nodeTableCellSizes>;
export type NewNodeTableCellSize = InferInsertModel<typeof nodeTableCellSizes>;
