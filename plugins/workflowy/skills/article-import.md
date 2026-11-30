---
description: Import web articles into Workflowy as structured outlines. Use when user wants to save/import article content for reading or reference.
---

# Article Import

Import a web article into the outline as a structured tree: extract it as markdown, turn the markdown into a node tree, and create the tree in one `outlinedb_node_create` call.

## Steps

- Extract the article as clean markdown:

    ```bash
    npx clean-mark <url> --stdout
    ```

- Turn the markdown into a tree. The article title becomes the new node's `name`; each block becomes an entry in `children`:
    - `## Header` → `{"name": "Header", "layoutMode": "h2"}`
    - `### Subheader` → `{"name": "Subheader", "layoutMode": "h3"}`
    - Paragraph → `{"name": "Paragraph text", "layoutMode": "p"}`
    - Markdown links → `<a href="url">text</a>` (see `workflowy-html`)
- Create it with `outlinedb_node_create`, passing `parentId` (or `parentPath`), `name` and `children`. The tool creates the children in order and returns their ids.

## Example

```json
{
	"parentId": "<reading-list-id>",
	"name": "Fleet Management at Spotify (Part 3)",
	"children": [
		{"name": "Introduction paragraph...", "layoutMode": "p"},
		{"name": "Why do we need fleet-wide refactoring?", "layoutMode": "h2"},
		{"name": "As mentioned in Part 1...", "layoutMode": "p"}
	]
}
```

Result structure:

```text
Fleet Management at Spotify (Part 3)
├── [p] Introduction paragraph...
├── [h2] Why do we need fleet-wide refactoring?
├── [p] As mentioned in Part 1...
└── ...
```

## Prerequisites

- `clean-mark` npm package (runs via npx, no install needed)
- The outlinedb MCP server connected with write access
- Parent node id or path for where to create the article

## Tips

- Drop clean-mark's YAML frontmatter rather than putting it in the name
- Node names flatten newlines to spaces, so keep each paragraph in its own child
- Use with reading list items: import content, then mark the original task complete with `outlinedb_node_complete`
