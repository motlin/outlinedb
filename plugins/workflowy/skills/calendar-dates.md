---
name: calendar-dates
description: Create and find date nodes in the Calendar using Workflowy's native date format. Use when moving items to calendar dates.
---

# Calendar Date Nodes

This skill documents how to work with date nodes in the Workflowy Calendar through the outlinedb MCP tools, including:

- Using Workflowy's bracket date format
- Finding existing dates before creating duplicates
- Creating new date nodes when needed

## Workflowy Bracket Date Format

The Workflowy **web UI** converts bracket-formatted dates into native clickable, filterable date elements. The **API does not**: a bracket date written with `outlinedb_node_create` or `outlinedb_node_update` is stored as literal text until the user runs the web UI "Update" migration. For date nodes that must render immediately (calendar day nodes, due dates, review date advancement), write an explicit `<time>` element instead and compute its weekday with the `date` command. See [Creating Date Nodes](#creating-date-nodes) and the `workflowy-html` / `review-date-updates` skills.

**Date Format:**

```text
[YYYY-MM-DD]
```

**DateTime Format:**

```text
[YYYY-MM-DD HH:MM]
```

**Examples:**

```text
[2025-12-23]
[2025-01-05]
[2025-12-15 14:30]
```

**Important:** Use ISO 8601 format with zero-padded months/days: `[2025-01-05]` not `[2025-1-5]`.

### Using the Helper Functions

The codebase includes helper functions in `packages/shared/src/workflowy/constants.ts`:

```typescript
import {formatWorkflowyDate, formatWorkflowyDateTime} from '../workflowy/constants';

// From a date string
formatWorkflowyDate('2025-12-23');
// Returns: [2025-12-23]

// From a Date object
formatWorkflowyDate(new Date());
// Returns: [2025-01-10] (today's date)

// DateTime with time
formatWorkflowyDateTime(new Date());
// Returns: [2025-01-10 14:30] (current datetime)
```

## Calendar Structure

Workflowy has a built-in `📆 Calendar` node at root level with a year > month > day hierarchy. Its structure:

```text
📆 Calendar
├── 2025
│   └── 12
│       ├── <time>Tue, Dec 23, 2025</time>
│       └── <time>Wed, Dec 24, 2025</time>
└── ...
```

Its levels are recognised by `metadata.calendar`, never by name, so find and create them only with `outlinedb_calendar_day` (see [System 📆 Calendar](#system--calendar)).

## Finding Existing Date Nodes

Search for an existing date node first; duplicates split the day's entries.

### System 📆 Calendar

Call `outlinedb_calendar_day` with `{"date": "2025-12-23"}`. It answers `{id, created, firstChildId}` when the day exists, and an error naming `ensure` when it does not. Pass `level` (`week`, `month` or `year`) to find a higher level instead.

### Ordinary journal calendars

Get the configured calendar nodes from Metadata with `outlinedb_node_list`:

```json
{"parentPath": "Metadata,📅 Calendar", "depth": 2}
```

Then search for the date in display format with `outlinedb_search`:

```json
{"query": "Dec 23, 2025", "limit": 10}
```

To search within one calendar subtree, read it with `outlinedb_node_list` (`parentId` set to the calendar node, a larger `depth`) and look for a child whose name holds the date.

### Verify Match is a Date Node

A date node contains a native Workflowy date (a `<time>` element). The search result should show:

```text
Tue, Dec 23, 2025
```

If the match is just plain text mentioning the date, it's NOT a date node.

## Creating Date Nodes

**System `📆 Calendar` is different.** A `<time>` or bracket day written through `outlinedb_node_create` under a 📆 Calendar month is invisible on workflowy.com, which then creates a second node for the same date. `outlinedb_calendar_day` with `{"date": "YYYY-MM-DD", "ensure": true, "createChild": false}` is the only way to create those levels, along with any missing year or month; it returns `{id, created, firstChildId}`, and entries go under `id`. Keep the `<time>`-name recipe below for the `Personal > 📅 Calendar` and `Work > 📅 Calendar` journals only, which are ordinary nodes.

**Bracket text vs. immediate date element:** A bracket date (`[YYYY-MM-DD]`) written through the API stays literal text until the web UI "Update" migration runs. It does **not** become a clickable date element on write. Use bracket text only for the deferred journal-ingestion flow below (where you later run "Update"). For a date node that must render and be parseable immediately, write an explicit `<time>` element and **compute its weekday with `date`, never by hand:**

```bash
ISO=2025-12-23
printf '<time startYear="%s" startMonth="%s" startDay="%s">%s</time>\n' \
  "$(date -j -f %Y-%m-%d "$ISO" +%Y)" "$(date -j -f %Y-%m-%d "$ISO" +%-m)" \
  "$(date -j -f %Y-%m-%d "$ISO" +%-d)" "$(date -j -f %Y-%m-%d "$ISO" '+%a, %b %-d, %Y')"
```

Pass the printed element as `name` to `outlinedb_node_create`, with `parentId` set to the journal calendar node.

### Determine Target Parent

- For **current/upcoming dates**: Create under the Calendar's Current section or directly under Calendar
- For **past dates**: Create under Archive (following the existing year structure)

## Complete Workflow Example

When moving an item to a date in a journal calendar:

- Determine the target date, for example from the item's creation date: `2025-12-23`.
- Search for an existing date node with `outlinedb_search` (`{"query": "Dec 23, 2025", "limit": 5}`).
- If found, take the date node's `id` from the results.
- If not found, compute the `<time>` element as above and create it with `outlinedb_node_create` under the calendar node; take the returned `id`.
- Move the item with `outlinedb_node_move` (`{"nodeId": "<ITEM_ID>", "parentId": "<DATE_NODE_ID>"}`).

For the system 📆 Calendar, replace the search and create steps with one `outlinedb_calendar_day` call with `ensure: true`.

## Date Format Reference

The bracket syntax requires ISO 8601 format with zero-padded values. The web UI renders these after its "Update" migration; API writes stay literal text until then:

| Format    | Example              | Result after "Update"        |
| --------- | -------------------- | ---------------------------- |
| Date only | `[2025-12-23]`       | Tue, Dec 23, 2025            |
| With time | `[2025-12-23 14:30]` | Tue, Dec 23, 2025 at 2:30 PM |

## Journal Entry Workflow (Recommended for Agents)

For automated journal ingestion, create entries with **inline datetime** directly under the Calendar.

### Why Inline Datetime?

- Simplest: No need for staging folders or date parent nodes
- Workflowy migration works: "Update" reorganizes entries with inline dates
- Clean: Staging folders get left behind after migration; inline dates don't

### Structure

```text
📆 Calendar
├── Tue, Jan 6, 2026 at 11:03am Project Kickoff #meeting
│   └── Overview...
│   └── Action Items...
├── Tue, Jan 6, 2026 at 2:30pm Team Standup #meeting
│   └── ...
├── 2026
│   └── 01
│       └── ...
```

Each entry has the datetime inline with its title. Include time (hour/minute) for proper sorting.

### Creating Entries

Call `outlinedb_node_create`:

```json
{
	"parentPath": "📆 Calendar",
	"name": "[2026-01-06 11:03] Project Kickoff #meeting",
	"position": "bottom"
}
```

Or with children:

```json
{
	"parentPath": "📆 Calendar",
	"name": "[2026-01-06 11:03] Title #tag",
	"children": [{"name": "Child 1"}, {"name": "Child 2"}]
}
```

### Migrating to Standard Calendar Structure

Once you're happy with all new entries, migrate them in one batch:

- Open the Calendar (click the calendar icon or press Ctrl+T / Alt+T)
- Click "Settings" in the Calendar picker
- Click "Update"

Workflowy will reorganize **all** entries with dates into the proper Year > Month structure.

## Common Mistakes to Avoid

- **Using plain text dates**: Write a `<time>` element for dates that must render now; use bracket syntax `[YYYY-MM-DD]` only for the deferred "Update" flow
- **Creating 📆 Calendar days by name**: Use `outlinedb_calendar_day`, never `outlinedb_node_create`, for the system calendar's year, month and day levels
- **Not zero-padding**: Use `[2025-01-05]` not `[2025-1-5]` in bracket format
- **Only checking Current**: Dates may exist in Archive sections
