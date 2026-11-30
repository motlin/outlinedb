---
description: Workflowy HTML formatting - URLs (short ID format), links, dates, colors, text styling. Use when creating nodes with links, URLs, or dates. Short ID = last 12 hex chars of UUID for workflowy.com/#/ URLs.
---

# Workflowy HTML Formatting

Workflowy stores rich text as HTML elements in node names. This skill covers all supported HTML formatting.

## Links

Internal links use HTML anchor tags:

```html
<a href="https://workflowy.com/#/SHORT_ID">Display Text</a>
```

**Example:**

```html
📎 Related: <a href="https://workflowy.com/#/abc123def456">Write ideas to descope</a>
```

**Short ID format:** Last 12 hex characters of the full UUID (without dashes).

| Full UUID                              | Short ID       |
| -------------------------------------- | -------------- |
| `61111c3a-e939-d4dc-1a8c-6bf42551caa3` | `6bf42551caa3` |

**Creating links:** pass the HTML as `name` to `outlinedb_node_create`:

```json
{"parentId": "<PARENT>", "name": "📎 See <a href=\"https://workflowy.com/#/abc123def456\">related item</a>"}
```

## Dates

Workflowy supports bracket syntax for dates, which the **web UI** converts to native date elements (it does **not** convert on API write; see the note below):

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
[2025-12-25]                    -> Thu, Dec 25, 2025
[2025-12-18 18:00]              -> Thu, Dec 18, 2025 at 6:00 PM
due [2025-01-15]                -> due Wed, Jan 15, 2025
```

**Important:** Use ISO 8601 format with zero-padded values: `[2025-01-05]` not `[2025-1-5]`.

**Creating date nodes through the API:**

The API stores names **verbatim**: a bracket date written with `outlinedb_node_create`/`outlinedb_node_update` stays the literal text `[2025-12-25]` and does **not** become a clickable date element until the user runs the Workflowy web UI "Update" migration. (Verified: an API-written `[2026-06-12]` reads back as plain text, not a `<time>` element.)

So there are two paths:

- **Deferred conversion (journal ingestion):** write the bracket text through the API, then later convert+reorganize everything with the web UI "Update" button. Fine when the date doesn't need to render immediately.
- **Immediate date element (most API writes: due dates, review date advancement, journal day nodes):** write the explicit `<time>` element directly. **Compute its weekday label with the `date` command, never by hand** (the model regularly picks the wrong weekday):

```bash
ISO=2025-12-25
printf '<time startYear="%s" startMonth="%s" startDay="%s">%s</time>\n' \
  "$(date -j -f %Y-%m-%d "$ISO" +%Y)" \
  "$(date -j -f %Y-%m-%d "$ISO" +%-m)" \
  "$(date -j -f %Y-%m-%d "$ISO" +%-d)" \
  "$(date -j -f %Y-%m-%d "$ISO" '+%a, %b %-d, %Y')"
```

Pass the printed element as `name` to `outlinedb_node_create`. `startMonth`/`startDay` are not zero-padded. Days under the system `📆 Calendar` are the exception: create them only with `outlinedb_calendar_day`. See `calendar-dates` and `review-date-updates` for the full date-node workflow.

## Text Formatting

### Bold

```html
<b>bold text</b>
```

### Italic

```html
<i>italic text</i>
```

### Underline

```html
<u>underlined text</u>
```

### Combined

```html
<b><i>bold and italic</i></b>
```

### What names do not keep

- Workflowy flattens a newline in a node name to a space.
- Two `*` in one name become `<i>...</i>`, even inside `<code>`. Write `&#42;` for a literal asterisk.
- A note keeps newlines, tabs, `*`, `<` and `&` byte for byte, so code belongs in a note, not a name.

## Colors

Colors use `<span>` with CSS classes:

```html
<span class="colored c-COLOR">colored text</span>
```

**Available colors (9):**

| Class      | Color    |
| ---------- | -------- |
| `c-blue`   | Blue     |
| `c-green`  | Green    |
| `c-sky`    | Sky blue |
| `c-orange` | Orange   |
| `c-red`    | Red      |
| `c-teal`   | Teal     |
| `c-purple` | Purple   |
| `c-gray`   | Gray     |
| `c-yellow` | Yellow   |

**Example:**

```html
<span class="colored c-red">Important!</span> Review this by Friday
```

**Creating colored nodes:** pass the HTML as `name` to `outlinedb_node_create`:

```json
{"parentId": "<PARENT>", "name": "<span class=\"colored c-green\">Done</span> - Task completed"}
```

## Regex Patterns (TypeScript)

```typescript
// Extract links
const linkRegex = /<a href="https:\/\/workflowy\.com\/#\/([a-f0-9]+)">([^<]+)<\/a>/g;

// Extract dates
const dateRegex = /<time[^>]*startYear="(\d+)"[^>]*startMonth="(\d+)"[^>]*startDay="(\d+)"[^>]*>([^<]+)<\/time>/g;

// Extract colors
const colorRegex = /<span class="colored (c-\w+)">([^<]+)<\/span>/g;
```

## Link vs Mirror

- **Link**: HTML anchor that navigates to another node. Content NOT synced.
- **Mirror**: Live reference that syncs content. Stored as mirror metadata, not as HTML. Create one with `outlinedb_node_mirror` (`nodeId` set to the origin, `parentId` to the parent).

## Best Practices

- **Always use proper HTML format** - Don't append raw URLs; use `<a href="...">text</a>`
- **Display text should be meaningful** - Don't repeat the URL as display text
- **Dates should match display** - The text inside `<time>` should match the attributes
- **Colors for visual hierarchy** - Use colors consistently (e.g., green=done, red=urgent)
