"use strict";

const { Plugin, Notice, FuzzySuggestModal, MarkdownView, PluginSettingTab, Setting } = require("obsidian");
let folding, appendConfig;
try {
  folding = require("@codemirror/language");
  appendConfig = require("@codemirror/state").StateEffect.appendConfig;
} catch { /* Older editor builds. */ }

function scan(lines) {
  const headings = [], stack = [], blocked = [];
  let frontmatter = lines[0]?.replace(/^\uFEFF/, "").trimEnd() === "---";
  let fence, comment, setext = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (frontmatter) {
      blocked[i] = true;
      if (i && /^(---|\.\.\.)\s*$/.test(line)) frontmatter = false;
      continue;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      blocked[i] = true;
      if (marker && marker[1][0] === fence[0] &&
          marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (comment) {
      blocked[i] = true;
      if (line.toLowerCase().includes(comment)) comment = null;
      continue;
    }
    if (marker && (marker[1][0] === "~" || !marker[2].includes("`"))) {
      blocked[i] = true;
      fence = marker[1];
      continue;
    }
    const open = /^ {0,3}(<!--|%%|<(?:pre|script|style|textarea)(?=[\s>]))/i.exec(line);
    if (open) {
      blocked[i] = true;
      const close = { "<!--": "-->", "%%": "%%" }[open[1]] || open[1].replace("<", "</").toLowerCase() + ">";
      if (!line.slice(open[0].length).toLowerCase().includes(close)) comment = close;
      continue;
    }
    const m = /^( {0,3})(#{1,6})(?=[ \t]|$)(.*)$/.exec(line);
    if (!m) {
      // Don't rearrange an outline whose Setext boundaries we can't safely edit.
      if (/^ {0,3}(?:=+|-+)\s*$/.test(line) && i && !blocked[i - 1] &&
          /^ {0,3}[^\s#>|*-]/.test(lines[i - 1])) setext = true;
      continue;
    }
    const level = m[2].length;
    while (stack.length && stack.at(-1).level >= level) stack.pop().end = i;
    const heading = { start: i, end: lines.length, level, indent: m[1], rest: m[3], parent: stack.at(-1) };
    headings.push(heading);
    stack.push(heading);
  }
  return { headings, blocked, setext, openBlock: Boolean(frontmatter || fence || comment) };
}

function documentLines(value) {
  const lines = value.split("\n");
  const newline = lines.length > 1 && lines.at(-1) === "";
  if (newline) lines.pop();
  return { lines, newline, ...scan(lines) };
}

function outline(doc, cursor, action) {
  const headingOnly = action === "left" || action === "right";
  if (!headingOnly && (doc.setext || doc.openBlock)) return;
  const { headings, lines } = doc;
  const root = headings.find(h => h.start === cursor.line);
  if (!root) return;
  const output = lines.slice();
  if (action === "up" || action === "down") {
    const siblings = headings.filter(h => h.parent === root.parent && h.level === root.level);
    const sibling = siblings[siblings.indexOf(root) + (action === "up" ? -1 : 1)];
    if (!sibling) return;
    const [a, b] = action === "up" ? [sibling, root] : [root, sibling];
    if (a.end !== b.start) return;
    output.splice(a.start, b.end - a.start, ...lines.slice(b.start, b.end), ...lines.slice(a.start, a.end));
    const mapLine = line => line < a.start || line >= b.end ? line :
      line < b.start ? line + b.end - b.start : line - (b.start - a.start);
    return { output, mapLine, cursor: { ...cursor, line: mapLine(root.start) } };
  }
  const delta = action.endsWith("left") ? -1 : 1;
  const branch = headings.filter(h => h.start >= root.start && h.start < root.end);
  const affected = action.startsWith("shift-") ? branch : [root];
  if (affected.some(h => h.level + delta < 1 || h.level + delta > 6)) return;
  // Whole-subtree promotion still must not adopt following sections.
  const next = headings.find(h => h.start === root.end);
  if (!headingOnly && next && next.level > root.level + delta) return;
  for (const h of affected) output[h.start] = headingText(h, delta);
  return { output, mapLine: line => line,
    cursor: { ...cursor, ch: Math.max(0, cursor.ch + (cursor.ch > root.indent.length ? delta : 0)) } };
}

function headingText(h, delta) {
  return h.indent + "#".repeat(h.level + delta) + h.rest;
}

function listAt(doc, line) {
  const marker = /^( *)([-+*]|\d+[.)])([ \t]+|$)/;
  const items = [], stack = [];
  let top, nestedFence;
  const headingLines = new Set(doc.headings.map(h => h.start));
  const close = (end, indent = -1) => {
    while (stack.length && (indent < 0 || stack.at(-1).indent >= indent)) stack.pop().end = end;
  };
  for (let i = 0; i < doc.lines.length; i++) {
    const text = doc.lines[i];
    const indent = /^ */.exec(text)[0].length;
    const fenceMarker = /^ *(\x60{3,}|~{3,})(.*)$/.exec(text);
    if (nestedFence) {
      if (text.trim() && indent < nestedFence.indent) nestedFence = undefined;
      else {
        if (fenceMarker?.[1][0] === nestedFence.marker[0] &&
            fenceMarker[1].length >= nestedFence.marker.length && !fenceMarker[2].trim()) nestedFence = undefined;
        continue;
      }
    }
    if (stack.length && indent >= stack.at(-1).content && fenceMarker) {
      nestedFence = { indent: stack.at(-1).content, marker: fenceMarker[1] };
      continue;
    }
    if (headingLines.has(i) || doc.blocked[i] || /^(?: {0,3}>| {0,3}(?:[-*_]\s*){3,}$)/.test(text)) {
      if (text.trim() && (!stack.length || indent < stack.at(-1).content)) close(i);
      continue;
    }
    if (!text.trim()) continue;
    const m = marker.exec(text);
    if (m && !m[3].includes("\t")) {
      close(i, indent);
      const parent = stack.at(-1);
      if ((parent && indent < parent.content) || (!parent && indent > 3)) {
        close(i);
        continue;
      }
      const item = { start: i, end: doc.lines.length, indent,
        content: indent + m[2].length + (m[3].length > 0 && m[3].length <= 4 ? m[3].length : 1), parent };
      if (parent) parent.lastChild = item;
      // Distinguish separate top-level lists even though both have no parent.
      item.group = parent?.group ?? (top?.end === i ? top.group : i);
      if (!parent) top = item;
      items.push(item);
      stack.push(item);
    } else if (stack.length && indent < stack.at(-1).content &&
        (!doc.lines[i - 1]?.trim() || /^(?: {0,3}<[a-z!]| {0,3}\$\$| {0,3}\|)/i.test(text))) close(i);
  }
  close(doc.lines.length);
  const item = items.find(x => x.start === line);
  return item ? { item, items } : undefined;
}

function listEdit(doc, cursor, action, list = listAt(doc, cursor.line)) {
  if (!list || doc.openBlock) return;
  const { item, items } = list, { lines } = doc;
  const output = lines.slice();
  const siblings = items.filter(x => x.group === item.group && x.parent === item.parent && x.indent === item.indent);
  const index = siblings.indexOf(item);
  if (action === "up" || action === "down") {
    const other = siblings[index + (action === "up" ? -1 : 1)];
    if (!other) return;
    const [a, b] = action === "up" ? [other, item] : [item, other];
    if (a.end !== b.start) return;
    const trim = x => {
      let end = x.end;
      while (end > x.start + 1 && !lines[end - 1].trim()) end--;
      return end;
    };
    const aEnd = trim(a), bEnd = trim(b), first = aEnd - a.start, second = bEnd - b.start, gap = b.start - aEnd;
    output.splice(a.start, bEnd - a.start, ...lines.slice(b.start, bEnd),
      ...lines.slice(aEnd, b.start), ...lines.slice(a.start, aEnd));
    const mapLine = i => i < a.start || i >= bEnd ? i :
      i < aEnd ? i + gap + second : i < b.start ? i + second - first : i - first - gap;
    return { output, mapLine, cursor: { ...cursor, line: mapLine(item.start) } };
  }
  if (!/^(?:shift-)?(?:left|right)$/.test(action)) return;
  const prev = siblings[index - 1];
  let delta;
  if (action.endsWith("right")) {
    if (!prev || prev.end !== item.start) return;
    delta = (prev.lastChild?.indent ?? prev.content) - item.indent;
    if (delta <= 0) return;
  } else {
    if (!item.parent || item.end !== item.parent.end) return;
    delta = item.parent.indent - item.indent;
  }
  const subtree = action.startsWith("shift-");
  // A heading-only-style edit is safe for a list item only when it has
  // no continuation text or children that would be separated from it.
  if (!subtree && lines.slice(item.start + 1, item.end).some(x => x.trim())) return;
  for (let i = item.start; i < (subtree ? item.end : item.start + 1); i++) {
    if (!lines[i].trim()) continue;
    // Lazy continuations may be unindented; don't strip their content.
    if (delta < 0 && /^ */.exec(lines[i])[0].length < -delta) return;
    output[i] = delta > 0 ? " ".repeat(delta) + lines[i] : lines[i].slice(-delta);
  }
  return { output, mapLine: i => i, cursor: { ...cursor, ch: Math.max(0, cursor.ch + delta) } };
}

function paragraphAt(doc, line) {
  const { lines, blocked, headings } = doc;
  const boundary = i => i < 0 || i >= lines.length || !lines[i].trim() ||
    headings.some(h => h.start === i);
  if (boundary(line)) return;
  let start = line, end = line + 1;
  while (!boundary(start - 1)) start--;
  while (!boundary(end)) end++;
  for (let i = start; i < end; i++) {
    // Reject the entire run when it contains a special block, including lazy
    // continuations of a list or quote. Don't split those into paragraphs.
    if (blocked[i] || /^(?: {4}| {0,3}\t)|^\s*(?:[>|<]|[-+*](?:\s|$)|\d+[.)](?:\s|$)|\[[^\]]+\]:|\$\$|(?:[-*_]\s*){3,}$|=+\s*$|!\[\[)/.test(lines[i])) return;
    if (splitRow(lines[i])) return;
  }
  return { start, end };
}

function paragraphEdit(doc, cursor, action, paragraph = paragraphAt(doc, cursor.line)) {
  if (!paragraph || (action !== "up" && action !== "down")) return;
  const { lines } = doc;
  let neighbor = action === "up" ? paragraph.start - 1 : paragraph.end;
  const step = action === "up" ? -1 : 1;
  while (neighbor >= 0 && neighbor < lines.length && !lines[neighbor].trim() && !doc.blocked[neighbor]) neighbor += step;
  const other = paragraphAt(doc, neighbor);
  if (!other) return;
  const [a, b] = action === "up" ? [other, paragraph] : [paragraph, other];
  const first = a.end - a.start, second = b.end - b.start, gap = b.start - a.end;
  const output = lines.slice();
  output.splice(a.start, b.end - a.start, ...lines.slice(b.start, b.end),
    ...lines.slice(a.end, b.start), ...lines.slice(a.start, a.end));
  const mapLine = line => line < a.start || line >= b.end ? line :
    line < a.end ? line + gap + second : line < b.start ? line + second - first : line - first - gap;
  return { output, mapLine, cursor: { ...cursor, line: mapLine(cursor.line) } };
}

function refiles(doc, root) {
  if (!root || doc.setext || doc.openBlock) return [];
  const branch = doc.headings.filter(h => h.start >= root.start && h.start < root.end);
  return doc.headings.filter(target => (target.start < root.start || target.start >= root.end) &&
    branch.every(h => h.level + target.level + 1 - root.level <= 6) &&
    // Avoid inserting right back in the same place at the same level.
    !(target.end === root.end && target === root.parent && target.level + 1 === root.level));
}

function refile(doc, root, target) {
  if (!refiles(doc, root).includes(target)) return;
  const branch = doc.lines.slice(root.start, root.end);
  const delta = target.level + 1 - root.level;
  for (const h of doc.headings) {
    if (h.start >= root.start && h.start < root.end) branch[h.start - root.start] = headingText(h, delta);
  }
  const output = doc.lines.slice();
  output.splice(root.start, branch.length);
  const line = target.end - (target.end >= root.end ? branch.length : 0);
  output.splice(line, 0, ...branch);
  const mapLine = old => {
    if (old >= root.start && old < root.end) return line + old - root.start;
    const afterRemoval = old >= root.end ? old - branch.length : old;
    return afterRemoval >= line ? afterRemoval + branch.length : afterRemoval;
  };
  return { output, mapLine, cursor: { line, ch: root.indent.length + root.level + delta } };
}

function splitRow(line) {
  if (!line || /^\s*(?:>|[-+*]\s|\d+[.)]\s|#{1,6}(?:\s|$))/.test(line) || /^(?: {4}|\t)/.test(line)) return;
  const pipes = [];
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "|" && !escaped) pipes.push(i);
    escaped = line[i] === "\\" && !escaped;
  }
  if (!pipes.length) return;
  const indent = /^ */.exec(line)[0];
  const edges = [-1, ...pipes, line.length];
  if (!line.slice(0, pipes[0]).trim()) edges.shift();
  if (!line.slice(pipes.at(-1) + 1).trim()) edges.pop();
  const cells = edges.slice(0, -1).map((edge, i) => {
    const start = edge + 1, end = edges[i + 1], raw = line.slice(start, end);
    return { start, end, text: raw.trim(), content: start + (raw.search(/\S/) < 0 ? Math.min(1, raw.length) : raw.search(/\S/)) };
  });
  if (cells.length) return { cells, indent };
}

function tableAt(doc, line) {
  const rowAt = i => i >= 0 && !doc.blocked[i] ? splitRow(doc.lines[i]) : undefined;
  if (!rowAt(line)) return;
  let start = line;
  while (rowAt(start - 1)) start--;
  for (let i = start; i <= line && rowAt(i + 1); i++) {
    const header = rowAt(i), divider = rowAt(i + 1);
    const n = header.cells.length;
    if (divider.cells.length !== n || !divider.cells.every(c => /^:?-+:?$/.test(c.text))) continue;
    const rows = [header, divider];
    for (let j = i + 2; rowAt(j); j++) {
      const row = rowAt(j);
      if (row.cells.length !== n) {
        // A ragged row can still be part of the Markdown table. Don't rewrite only half.
        return;
      }
      if (rowAt(j + 1)?.cells.every(c => /^:?-+:?$/.test(c.text))) return;
      rows.push(row);
    }
    if (line < i + rows.length) return { start: i, rows };
  }
}

function tableEdit(doc, cursor, action, table = tableAt(doc, cursor.line)) {
  if (!table) return;
  const { start, rows } = table;
  const data = rows.map(r => r.cells.map(c => c.text));
  let r = cursor.line - start;
  let c = rows[r].cells.findIndex(cell => cursor.ch <= cell.end);
  if (c < 0) c = data[0].length - 1;
  const offset = Math.max(0, cursor.ch - rows[r].cells[c].content);
  const swap = (arr, i, j) => { [arr[i], arr[j]] = [arr[j], arr[i]]; };
  if (action === "up" || action === "down" || action.startsWith("cell-")) {
    const next = r + (action.endsWith("up") ? -1 : 1);
    if (r < 2 || next < 2 || next >= data.length) return;
    if (action.startsWith("cell-")) {
      [data[r][c], data[next][c]] = [data[next][c], data[r][c]];
    } else swap(data, r, next);
    r = next;
  } else if (action === "left" || action === "right") {
    const next = c + (action === "left" ? -1 : 1);
    if (next < 0 || next >= data[0].length) return;
    for (const row of data) swap(row, c, next);
    c = next;
  } else if (action === "shift-up") {
    if (r < 2) return;
    data.splice(r, 1);
    r = data.length === 2 ? 0 : Math.min(r, data.length - 1);
  } else if (action === "shift-down") {
    r = Math.max(2, r + 1);
    data.splice(r, 0, Array(data[0].length).fill(""));
  } else if (action === "shift-left") {
    if (data[0].length === 1) return;
    for (const row of data) row.splice(c, 1);
    c = Math.min(c, data[0].length - 1);
  } else if (action === "shift-right") {
    c++;
    for (const row of data) row.splice(c, 0, "");
    data[1][c] = "---";
  } else if (action !== "align") return;
  const widths = data[1].map(cell => 3 + Number(cell.startsWith(":")) + Number(cell.endsWith(":")));
  for (let i = 0; i < data.length; i++) if (i !== 1) {
    data[i].forEach((cell, j) => { widths[j] = Math.max(widths[j], cell.length); });
  }
  const indent = rows[0].indent;
  const formatted = data.map((row, i) => indent + "| " + row.map((cell, j) => {
    if (i !== 1) return cell.padEnd(widths[j]);
    const left = cell.startsWith(":") ? ":" : "", right = cell.endsWith(":") ? ":" : "";
    return left + "-".repeat(widths[j] - left.length - right.length) + right;
  }).join(" | ") + " |");
  const output = doc.lines.slice();
  output.splice(start, rows.length, ...formatted);
  const ch = indent.length + 2 + widths.slice(0, c).reduce((sum, w) => sum + w + 3, 0) +
    Math.min(offset, r === 1 ? widths[c] : data[r][c].length);
  return { output, cursor: { line: start + r, ch } };
}

function singleCursor(editor) {
  const selections = editor.listSelections();
  return selections.length === 1 && selections[0].anchor.line === selections[0].head.line &&
    selections[0].anchor.ch === selections[0].head.ch;
}

function moveLine(doc, cursor, action) {
  const line = cursor.line;
  const next = line + (action === "shift-up" ? -1 : 1);
  if (line < 0 || line >= doc.lines.length || next < 0 || next >= doc.lines.length) return;
  const output = doc.lines.slice();
  [output[line], output[next]] = [output[next], output[line]];
  return { output, cursor: { ...cursor, line: next } };
}

function headingFoldEnd(lines, start, end) {
  let last = end - 1;
  while (last > start && !lines[last].trim()) last--;
  return Math.max(start, last);
}

function branchFoldRange(cm, doc, branch, end = branch.end) {
  const last = headingFoldEnd(doc.lines, branch.start, end);
  if (last > branch.start) return {
    from: cm.state.doc.line(branch.start + 1).to,
    to: cm.state.doc.line(last + 1).to
  };
}

function foldPlan(editor, doc, result) {
  const cm = editor.cm;
  if (!result.mapLine || !folding || !cm?.state || !cm.dispatch) return;
  const before = folding.foldedRanges(cm.state);
  if (!before.size) return;

  const oldHeadings = new Map(doc.headings.map(h => [h.start, h]));
  const newHeadings = new Map(scan(result.output).headings.map(h => [h.start, h]));
  const offsets = [0];
  for (const line of result.output) offsets.push(offsets.at(-1) + line.length + 1);
  const length = offsets.at(-1) - (doc.newline ? 0 : 1);
  const desired = [];
  let cursor = result.cursor;
  const caret = offsets[cursor.line] + cursor.ch;
  let visibleCaret = caret;
  before.between(0, cm.state.doc.length, (from, to) => {
    const start = cm.state.doc.lineAt(from), last = cm.state.doc.lineAt(to - 1);
    const oldLine = start.number - 1, line = result.mapLine(oldLine);
    const oldHeading = oldHeadings.get(oldLine), heading = newHeadings.get(line);
    const lastLine = last.number - 1, mappedLast = result.mapLine(lastLine);
    let startCh = Math.max(0, from - start.from + result.output[line].length - doc.lines[oldLine].length);
    let end = offsets[mappedLast] + to - last.from + result.output[mappedLast].length - doc.lines[lastLine].length;
    if (oldHeading && heading && from === start.to &&
        to >= branchFoldRange(cm, doc, oldHeading)?.to) {
      startCh = result.output[line].length;
      // Recompute heading folds from the new subtree boundary. In particular,
      // a folded refile destination must also hide its newly inserted child.
      if (heading.end === line + 1) return;
      const lastContent = headingFoldEnd(result.output, line, heading.end);
      end = offsets[lastContent] + result.output[lastContent].length;
    }
    const range = { from: offsets[line] + startCh, to: Math.min(end, length) };
    if (!(range.from < range.to)) return;
    desired.push(range);
    if (range.from < caret && caret <= range.to && range.from < visibleCaret) {
      visibleCaret = range.from;
      cursor = { line, ch: startCh };
    }
  });
  return { cm, desired, cursor };
}

const foldKey = ({ from, to }) => from + ":" + to;

function currentFolds(cm) {
  const ranges = [];
  folding.foldedRanges(cm.state).between(0, cm.state.doc.length, (from, to) => ranges.push({ from, to }));
  return ranges;
}

function restoreFolds({ cm, desired, selection }) {
  const key = foldKey;
  const wanted = new Set(desired.map(key)), existing = new Set(), effects = [];
  folding.foldedRanges(cm.state).between(0, cm.state.doc.length, (from, to) => {
    const range = { from, to }, id = key(range);
    existing.add(id);
    if (!wanted.has(id)) effects.push(folding.unfoldEffect.of(range));
  });
  for (const range of desired) if (!existing.has(key(range))) effects.push(folding.foldEffect.of(range));
  // Dispatch synchronously before the editor paints the moved text.
  if (effects.length || selection) cm.dispatch({ effects, ...(selection ? { selection } : {}) });
}

function cycleSubtree(editor, checking = false) {
  const cm = editor.cm;
  if (!folding || !cm?.state || !cm.dispatch || !singleCursor(editor)) return false;
  const doc = documentLines(editor.getValue());
  const line = editor.getCursor().line;
  const heading = doc.headings.find(h => h.start === line);
  if (heading && doc.setext) return false;
  const list = heading ? undefined : listAt(doc, line);
  const root = heading ?? list?.item;
  if (!root) return false;
  const needsExtension = folding.foldState && !cm.state.field(folding.foldState, false);
  if (needsExtension && !appendConfig) return false;
  const whole = branchFoldRange(cm, doc, root);
  // Let Obsidian indent list items that have nothing to fold.
  if (list && !whole) return false;
  if (checking || !whole) return true;

  const children = (list?.items ?? doc.headings).filter(node => node.parent === root);
  const childView = children.length ? [
    branchFoldRange(cm, doc, root, children[0].start),
    ...children.map(child => branchFoldRange(cm, doc, child))
  ].filter(Boolean) : [];
  const lastOffset = cm.state.doc.line(root.end).to;
  const inside = r => whole.from <= r.from && r.to <= lastOffset;
  const current = currentFolds(cm);
  const local = current.filter(inside);
  const collapsed = local.some(r => r.from === whole.from && r.to >= whole.to);
  const keys = new Set(local.map(foldKey));
  const showingChildren = childView.length && local.length === childView.length &&
    childView.every(r => keys.has(foldKey(r)));
  const next = collapsed ? childView : showingChildren ? [] : [whole];

  if (needsExtension) cm.dispatch({ effects: appendConfig.of(folding.codeFolding()) });
  restoreFolds({ cm, desired: [...current.filter(r => !inside(r)), ...next] });
  return true;
}

const globalFoldModes = new WeakMap();

function cycleDocument(editor, checking = false, fromHotkey = false) {
  const cm = editor.cm;
  if (!folding || !cm?.state || !cm.dispatch || !singleCursor(editor)) return false;
  const doc = documentLines(editor.getValue());
  if (!doc.headings.length || doc.setext || (fromHotkey && tableAt(doc, editor.getCursor().line))) return false;
  const needsExtension = folding.foldState && !cm.state.field(folding.foldState, false);
  if (needsExtension && !appendConfig) return false;

  function ranges(mode) {
    if (mode === 2) return [];
    return doc.headings.flatMap((heading, i) => {
      if (mode === 0 && heading.parent) return [];
      const end = mode === 0 ? heading.end : doc.headings[i + 1]?.start ?? doc.lines.length;
      return branchFoldRange(cm, doc, heading, end) ?? [];
    });
  }
  if (!ranges(0).length) return false;
  if (checking) return true;
  const signature = list => list.map(foldKey).sort().join(",");
  const current = currentFolds(cm);
  const previous = globalFoldModes.get(cm);
  const mode = previous?.signature === signature(current) ? (previous.mode + 1) % 3 : 0;
  const desired = ranges(mode);
  const cursor = editor.getCursor();
  const caret = editor.posToOffset(cursor);
  const hidingCaret = desired.find(r => r.from < caret && caret <= r.to);
  const selection = hidingCaret ? { anchor: hidingCaret.from } : undefined;
  if (needsExtension) cm.dispatch({ effects: appendConfig.of(folding.codeFolding()) });
  restoreFolds({ cm, desired, selection });
  globalFoldModes.set(cm, { mode, signature: signature(desired) });
  return true;
}

function apply(editor, original, doc, result) {
  const updated = result.output.join("\n") + (doc.newline ? "\n" : "");
  if (original !== updated) {
    const folds = foldPlan(editor, doc, result);
    let a = 0, b = original.length, c = updated.length;
    while (a < b && a < c && original[a] === updated[a]) a++;
    while (b > a && c > a && original[b - 1] === updated[c - 1]) { b--; c--; }
    editor.transaction({ changes: [{ from: editor.offsetToPos(a), to: editor.offsetToPos(b), text: updated.slice(a, c) }],
      selection: { from: folds?.cursor ?? result.cursor } });
    if (folds) restoreFolds(folds);
  }
}

class RefilePicker extends FuzzySuggestModal {
  constructor(app, targets, choose) {
    super(app);
    this.targets = targets;
    this.choose = choose;
    this.setPlaceholder("Refile under a heading in this note…");
  }
  getItems() { return this.targets; }
  getItemText(heading) {
    const path = [];
    for (let h = heading; h; h = h.parent) path.unshift(h.rest.trim().replace(/\s+#+$/, "") || "(untitled)");
    return path.join(" › ") + " (line " + (heading.start + 1) + ")";
  }
  onChooseItem(heading) { this.choose(heading); }
}

class BetterOrgSettings extends PluginSettingTab {
  constructor(plugin) {
    super(plugin.app, plugin);
    this.plugin = plugin;
  }
  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("Contextual Alt + arrow keys")
      .setDesc("Use these keys on headings and in tables. Outside those contexts your normal shortcuts still apply. Turn this off to assign your own BetterOrg hotkeys.")
      .addToggle(toggle => toggle.setValue(this.plugin.useArrows).onChange(async value => {
        this.plugin.useArrows = value;
        await this.plugin.saveOptions();
      }));
    new Setting(this.containerEl)
      .setName("Tab cycles subtree folding")
      .setDesc("On a Markdown heading or foldable list item, cycles between folded, direct children, and fully expanded.")
      .addToggle(toggle => toggle.setValue(this.plugin.useSubtreeTab).onChange(async value => {
        this.plugin.useSubtreeTab = value;
        await this.plugin.saveOptions();
      }));
    new Setting(this.containerEl)
      .setName("Shift + Tab cycles document folding")
      .setDesc("Cycles the Markdown outline outside tables. Disable to keep the original Shift + Tab behavior.")
      .addToggle(toggle => toggle.setValue(this.plugin.useFoldTab).onChange(async value => {
        this.plugin.useFoldTab = value;
        await this.plugin.saveOptions();
      }));
  }
}

module.exports = class BetterOrg extends Plugin {
  async onload() {
    const options = await this.loadData();
    this.useArrows = options?.useArrows !== false;
    this.useSubtreeTab = options?.useSubtreeTab !== false;
    this.useFoldTab = options?.useFoldTab !== false;
    this.addSettingTab(new BetterOrgSettings(this));
    // Capture before Obsidian's line-swap and list shortcuts. Only claim a
    // recognized structure, including at its boundaries (never swap one line).
    this.registerDomEvent(window, "keydown", event => {
      if (event.key === "Tab" && !event.altKey && !event.ctrlKey &&
          !event.metaKey && !event.isComposing && !event.defaultPrevented) {
        const enabled = event.shiftKey ? this.useFoldTab : this.useSubtreeTab;
        if (!enabled) return;
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (view?.getMode() === "source" && view.editor?.hasFocus() &&
            (event.shiftKey ? cycleDocument(view.editor, false, true) : cycleSubtree(view.editor))) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        return;
      }
      const direction = /^Arrow(Up|Down|Left|Right)$/.exec(event.key);
      if (!this.useArrows || !direction || !event.altKey || event.ctrlKey ||
          event.metaKey || event.isComposing || event.defaultPrevented) return;
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      const editor = view?.editor;
      if (view?.getMode() !== "source" || !editor?.hasFocus() || !singleCursor(editor)) return;
      const cursor = editor.getCursor(), original = editor.getValue(), doc = documentLines(original);
      const table = tableAt(doc, cursor.line);
      const heading = doc.headings.some(h => h.start === cursor.line);
      const vertical = /Up|Down/.test(direction[1]);
      const rawLine = !table && event.shiftKey && vertical;
      const list = !table && !heading && !rawLine && listAt(doc, cursor.line);
      const paragraph = !table && !heading && !list && vertical && !event.shiftKey && paragraphAt(doc, cursor.line);
      if (!table && !rawLine && !list && !paragraph && !heading) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const id = (event.shiftKey ? "shift-" : "") + direction[1].toLowerCase();
      const result = table ? tableEdit(doc, cursor, id, table) :
        rawLine ? moveLine(doc, cursor, id) : list ? listEdit(doc, cursor, id, list) :
          paragraph ? paragraphEdit(doc, cursor, id, paragraph) : outline(doc, cursor, id);
      if (result) apply(editor, original, doc, result);
    }, { capture: true });
    const actions = {
      up: "Move subtree / list item / paragraph / table row up",
      down: "Move subtree / list item / paragraph / table row down",
      left: "Promote heading / outdent item / move table column left",
      right: "Demote heading / indent item / move table column right",
      "shift-up": "Move line up / delete table row",
      "shift-down": "Move line down / insert table row below",
      "shift-left": "Promote subtree / delete table column",
      "shift-right": "Demote subtree / insert table column to the right",
      "cell-up": "Move table cell up",
      "cell-down": "Move table cell down",
      align: "Align table"
    };
    for (const [id, name] of Object.entries(actions)) {
      this.addCommand({
        id, name,
        editorCheckCallback: (checking, editor) => {
          if (!singleCursor(editor)) return false;
          const original = editor.getValue(), doc = documentLines(original), cursor = editor.getCursor();
          const inTable = tableAt(doc, cursor.line);
          const result = inTable ? tableEdit(doc, cursor, id, inTable) :
            id === "shift-up" || id === "shift-down" ? moveLine(doc, cursor, id) :
            /^(?:up|down|(?:shift-)?(?:left|right))$/.test(id) ?
              outline(doc, cursor, id) ?? listEdit(doc, cursor, id) ?? paragraphEdit(doc, cursor, id) : undefined;
          if (!result) return false;
          if (!checking) apply(editor, original, doc, result);
          return true;
        }
      });
    }
    this.addCommand({
      id: "refile", name: "Refile subtree under a heading…",
      editorCheckCallback: (checking, editor, context) => {
        if (!singleCursor(editor)) return false;
        const original = editor.getValue(), filePath = context.file?.path, doc = documentLines(original);
        const root = doc.headings.find(h => h.start === editor.getCursor().line);
        const targets = refiles(doc, root);
        if (!targets.length) return false;
        if (!checking) {
          this.picker = new RefilePicker(this.app, targets, target => {
            if (editor.getValue() !== original || context.file?.path !== filePath) {
              new Notice("BetterOrg: The note changed. Run Refile again.");
              return;
            }
            apply(editor, original, doc, refile(doc, root, target));
          });
          this.picker.open();
        }
        return true;
      }
    });
    this.addCommand({
      id: "cycle-subtree-folding", name: "Cycle subtree folding",
      editorCheckCallback: (checking, editor) => cycleSubtree(editor, checking)
    });
    this.addCommand({
      id: "cycle-document-folding", name: "Cycle document folding",
      editorCheckCallback: (checking, editor) => cycleDocument(editor, checking)
    });
  }

  saveOptions() {
    return this.saveData({ useArrows: this.useArrows, useSubtreeTab: this.useSubtreeTab, useFoldTab: this.useFoldTab });
  }

  onunload() { this.picker?.close(); }
};
