# BetterOrg

A local Obsidian plugin for editing the Markdown structure described in `BetterOrg.md`. No build step or network access is needed. Reload Obsidian if necessary, then enable **BetterOrg** under **Settings → Community plugins**.

Start in **Source mode**, with a single cursor on an ATX heading (`# Heading`) or inside a rectangular pipe table.

| Keys | Heading | Table |
| --- | --- | --- |
| Alt + ↑ / ↓ | Move the subtree among adjacent same-level siblings | Swap the current body row up/down |
| Alt + ← / → | Promote/demote just this heading | Move the current column left/right |
| Alt + Shift + ↑ / ↓ | Move just the current line up/down | Delete current body row / insert a blank row below |
| Alt + Shift + ← / → | Promote/demote the whole subtree | Delete current column / insert a blank column to its right |

The command palette also offers **Refile subtree under a heading…** (same note, as the target's last child), **Move table cell up/down**, and **Align table**. Table edits re-pad columns and keep the Markdown alignment markers with their columns. Each edit is a single undoable editor transaction.

On ordinary prose, **Alt + ↑ / ↓** swaps the entire current paragraph with the adjacent paragraph, keeping the cursor on the same line of the moved text. It does not jump over headings, lists, tables, or code blocks.
Outside tables, **Alt + Shift + ↑ / ↓** moves only the current line, regardless of its structure.

On a list marker, **Alt + ↑ / ↓** swaps sibling items, including their nested items and continuation text. **Alt + ← / →** outdents or indents a single item when safe; add **Shift** to carry its whole branch. Indenting nests under the preceding sibling; outdenting is limited to the last child so it cannot silently adopt later siblings. Ordered-list marker text is preserved.

**Shift + Tab** cycles the whole document through **Overview** (top-level headings), **Contents** (all headings, no section body text), and **Show All**. It leaves table navigation alone and does not edit the note. You can also run **Cycle document folding** from the command palette.

BetterOrg leaves the vault's existing hotkey assignments alone. Its contextual shortcuts work in Obsidian's main window; outside its editing contexts the normal shortcuts still apply. Disable them in **Settings → BetterOrg** if you prefer assigning commands under **Settings → Hotkeys**.

**Alt + ← / →** changes only the current ATX heading, even if that changes which headings belong to its subtree. Heading levels still stop at 1 and 6. Whole-subtree edits retain their safeguards: they avoid absorbing following sections on promotion and are disabled in notes with detected Setext headings or unclosed protected blocks. Table commands require a top-level rectangular pipe table and don't move or delete the header row or delete the final column.

Developer test: run `node --test main.test.cjs` from this directory.
