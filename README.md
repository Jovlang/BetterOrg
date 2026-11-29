# BetterOrg

BetterOrg brings Org-mode-style keyboard editing to Obsidian. Move Markdown headings, list items, and paragraphs as blocks, edit tables from the keyboard, and fold a note down to its outline.

## Install with BRAT

1. Install and enable **BRAT** from Obsidian's community plugins.
2. In BRAT settings, choose **Add beta plugin** and enter `Jovlang/BetterOrg`.
3. Enable **BetterOrg** under **Settings → Community plugins** if BRAT hasn't already enabled it.

For a manual install, download `main.js` and `manifest.json` from the [latest release](https://github.com/Jovlang/BetterOrg/releases/latest) into `.obsidian/plugins/betterorg/` in your vault, then enable the plugin.

## Keyboard shortcuts

Use these shortcuts while editing a note in Live Preview or Source mode. What they do depends on where your cursor is. If Live Preview's table editor handles a shortcut first, try Source mode.

| Shortcut | Headings | List items | Tables | Other text |
| --- | --- | --- | --- | --- |
| Alt + ↑ / ↓ | Move the subtree among siblings | Move the item and its children among siblings | Move the current body row | Swap adjacent paragraphs |
| Alt + ← / → | Change only the current heading's level | Outdent or indent just the item when safe | Move the current column | — |
| Alt + Shift + ↑ / ↓ | Move only the current line | Move only the current line | Delete the current body row / insert a row below | Move only the current line |
| Alt + Shift + ← / → | Change the whole subtree's level | Outdent or indent the whole item branch | Delete the current column / insert a column to its right | — |

**Tab** on an ATX heading or a foldable list item cycles just that branch: **Folded** (only the heading or item) → **Children** (show direct children) → **Expanded** (show everything in the branch). If there are no children, Tab toggles the body or continuation text. On single-line list items without children, Tab still indents as usual.

**Shift + Tab** cycles document folding: **Overview** (top-level headings) → **Contents** (all headings) → **Show All**. It leaves table navigation alone.

BetterOrg doesn't overwrite your Obsidian hotkey assignments. You can turn off its contextual shortcuts in **Settings → BetterOrg** and assign your own keys to the commands under **Settings → Hotkeys**.

## Command palette

- **Refile subtree under a heading…** moves a subtree under another heading in the same note.
- **Move table cell up** and **Move table cell down** swap a cell with its neighbor without moving the whole row.
- **Align table** pads the Markdown columns. Table edits also realign the columns automatically.
- **Cycle subtree folding** and **Cycle document folding** run the same cycles as Tab and Shift + Tab.

## Notes

- Outline commands work with `#` headings (levels 1–6). Changing just one heading can change which headings belong to its subtree. Whole-subtree operations retain safeguards against unexpected hierarchy changes.
- List moves carry nested items and continuation text. Indenting nests the item under its preceding sibling; outdenting is limited to the last child.
- Table commands work on rectangular pipe tables. They protect the header row and the final column from deletion.

## Development

No build step is required. Run `node --test main.test.cjs` from the repository root.
