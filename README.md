# BetterOrg

A local Obsidian plugin for editing the Markdown structure described in `BetterOrg.md`. No build step or network access is needed. Reload Obsidian if necessary, then enable **BetterOrg** under **Settings → Community plugins**.

Start in **Source mode**, with a single cursor on an ATX heading (`# Heading`) or inside a rectangular pipe table.

| Keys | Heading | Table |
| --- | --- | --- |
| Alt + ↑ / ↓ | Move the subtree among adjacent same-level siblings | Swap the current body row up/down |
| Alt + ← / → | Promote/demote just this heading | Move the current column left/right |
| Alt + Shift + ↑ / ↓ | — | Delete current body row / insert a blank row below |
| Alt + Shift + ← / → | Promote/demote the whole subtree | Delete current column / insert a blank column to its right |

The command palette also offers **Refile subtree under a heading…** (same note, as the target's last child), **Move table cell up/down**, and **Align table**. Table edits re-pad columns and keep the Markdown alignment markers with their columns. Each edit is a single undoable editor transaction.

BetterOrg leaves the vault's existing hotkey assignments alone. Its contextual shortcuts work in Obsidian's main window; outside its editing contexts the normal shortcuts still apply. Disable them in **Settings → BetterOrg** if you prefer assigning commands under **Settings → Hotkeys**.

Outline edits skip fenced code and frontmatter, stop at levels 1 and 6, and avoid promotion that would absorb a following section. Notes with detected Setext headings or unclosed protected blocks are not edited by the outline commands. Table commands require a top-level rectangular pipe table and don't move or delete the header row or delete the final column. Folding and list editing remain Obsidian's own.

Developer test: run `node --test main.test.cjs` from this directory.
