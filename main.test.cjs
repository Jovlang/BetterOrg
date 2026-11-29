"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const load = Module._load;
let BetterOrg;
try {
  Module._load = function (id, ...args) {
    if (id === "@codemirror/language") return {
      foldedRanges: state => ({
        size: state.ranges.length,
        between: (_from, _to, visit) => state.ranges.forEach(r => visit(r.from, r.to))
      }),
      foldEffect: { of: range => ({ add: range }) },
      unfoldEffect: { of: range => ({ remove: range }) }
    };
    if (id === "obsidian") return {
      Plugin: class {}, Notice: class {}, FuzzySuggestModal: class {
        setPlaceholder() {} open() {} close() {}
      }, PluginSettingTab: class {}
    };
    return load.call(this, id, ...args);
  };
  BetterOrg = require("./main.js");
} finally { Module._load = load; }

async function fixture(text, line, ch = 3) {
  const plugin = new BetterOrg(), commands = {};
  const oldWindow = global.window;
  global.window = {};
  Object.assign(plugin, {
    loadData: async () => null, addSettingTab() {},
    registerDomEvent(_window, _event, fn) { this.keydown = fn; },
    addCommand(cmd) { commands[cmd.id] = cmd; }
  });
  try { await plugin.onload(); } finally { global.window = oldWindow; }
  let cursor = { line, ch }, edits = 0;
  let ranges = [];
  const fold = (first, last) => {
    const end = i => text.split("\n").slice(0, i + 1).join("\n").length;
    ranges.push({ from: end(first), to: end(last) });
  };
  const editor = {
    cm: {
      get state() {
        return { ranges, doc: { length: text.length, line(number) {
          const content = text.split("\n");
          return { to: content.slice(0, number).join("\n").length };
        }, lineAt(offset) {
          const { line, ch } = editor.offsetToPos(offset);
          return { number: line + 1, from: offset - ch, to: offset - ch + text.split("\n")[line].length };
        } } };
      },
      dispatch({ effects, selection }) {
        if (selection) cursor = editor.offsetToPos(selection.anchor);
        for (const effect of effects) {
          if (effect.add) ranges.push(effect.add);
          else ranges = ranges.filter(r => r.from !== effect.remove.from || r.to !== effect.remove.to);
        }
      }
    },
    getCursor: () => cursor, getValue: () => text, hasFocus: () => true,
    posToOffset: p => text.split("\n").slice(0, p.line).reduce((n, l) => n + l.length + 1, p.ch),
    listSelections: () => [{ anchor: cursor, head: cursor }],
    offsetToPos(offset) {
      const prefix = text.slice(0, offset).split("\n");
      return { line: prefix.length - 1, ch: prefix.at(-1).length };
    },
    transaction({ changes: [{ from, to, text: replacement }], selection }) {
      const offset = p => text.split("\n").slice(0, p.line).reduce((n, l) => n + l.length + 1, p.ch);
      text = text.slice(0, offset(from)) + replacement + text.slice(offset(to));
      cursor = selection.from;
      ranges = []; // Model folds invalidated by the replacement.
      edits++;
    }
  };
  const run = (id, checking = false) => commands[id].editorCheckCallback(checking, editor, { file: { path: "Note.md" } });
  plugin.app = { workspace: { getActiveViewOfType: () => ({ editor, getMode: () => "source" }) } };
  const key = (key, modifiers = {}) => {
    const event = { key, altKey: true, preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...modifiers };
    plugin.keydown(event);
    return event;
  };
  return { run, key, fold, editor, plugin, get folds() { return ranges; }, get edits() { return edits; } };
}

test("swaps complete siblings without touching frontmatter or fenced headings", async () => {
  const prefix = "---\ntitle: Test\n---\n# Root\n";
  const a = "## A\nbody\n```md\n# fake\n```\n### Child\n";
  const b = "## B\ntail\n";
  const f = await fixture(prefix + a + b, 4);
  assert.equal(f.run("down", true), true);
  assert.equal(f.edits, 0);
  assert.equal(f.run("down"), true);
  assert.equal(f.editor.getValue(), prefix + b + a);
  assert.equal(f.editor.getCursor().line, 6);
  assert.equal(f.edits, 1);
  assert.equal(f.run("down"), false);
});

test("shifts a whole subtree but rejects exceeding level six", async () => {
  const f = await fixture("# Root\n## A\n### Child\n## B", 1);
  assert.equal(f.run("shift-right"), true);
  assert.equal(f.editor.getValue(), "# Root\n### A\n#### Child\n## B");
  assert.equal((await fixture("##### A\n###### Child", 0)).run("shift-right"), false);
  assert.equal((await fixture("# A\ntext\n---\n# B", 0)).run("down"), false);
});

test("unshifted horizontal arrows change only the heading even when that changes its subtree", async () => {
  const f = await fixture("## A\n### Child\n## B", 0);
  assert.equal(f.key("ArrowRight").stopped, true);
  assert.equal(f.editor.getValue(), "### A\n### Child\n## B");
  const promoted = await fixture("## A\n## B", 0);
  assert.equal(promoted.run("shift-left"), false);
  assert.equal(promoted.run("left"), true);
  assert.equal(promoted.editor.getValue(), "# A\n## B");
  const mixed = await fixture("Setext heading\n===\n\n## A", 3);
  assert.equal(mixed.run("right"), true);
  assert.equal(mixed.editor.getValue(), "Setext heading\n===\n\n### A");
  assert.equal((await fixture("# A", 0)).run("left"), false);
  assert.equal((await fixture("###### A", 0)).run("right"), false);
});

test("refiles as last child and adjusts descendants", async () => {
  const f = await fixture("# A\n## Child\n# B\nbody\n## Existing\n# C\n", 0);
  assert.equal(f.run("refile"), true);
  const picker = f.plugin.picker;
  assert.deepEqual(picker.getItems().map(h => h.rest.trim()), ["B", "Existing", "C"]);
  picker.onChooseItem(picker.getItems()[0]);
  assert.equal(f.editor.getValue(), "# B\nbody\n## Existing\n## A\n### Child\n# C\n");
});

test("moves columns with alignment and escaped pipes, then inserts a row", async () => {
  const f = await fixture("| A | B |\n| :--- | ---: |\n| one | x\\|y |\n| two | z |\n", 2);
  assert.equal(f.run("right"), true);
  assert.equal(f.editor.getValue(), "| B    | A    |\n| ---: | :--- |\n| x\\|y | one  |\n| z    | two  |\n");
  assert.equal(f.run("shift-down"), true);
  assert.equal(f.editor.getValue().split("\n")[3], "|      |      |");
  assert.equal(f.run("shift-up"), true);
  assert.equal(f.editor.getValue().split("\n")[3], "| z    | two  |");
});

test("swaps a single cell without moving the rest of its row", async () => {
  const f = await fixture("| A | B |\n| --- | --- |\n| 1 | a |\n| 2 | b |", 2);
  assert.equal(f.run("cell-down"), true);
  assert.equal(f.editor.getValue(), "| A   | B   |\n| --- | --- |\n| 2   | a   |\n| 1   | b   |");
});

test("does not rewrite ragged or fenced tables, header rows, or the last column", async () => {
  assert.equal((await fixture("| A | B |\n| --- | --- |\n| x |", 0)).run("align"), false);
  assert.equal((await fixture("```\n| A |\n| --- |\n```", 1)).run("align"), false);
  const f = await fixture("| A |\n| --- |\n| x |", 0);
  assert.equal(f.run("shift-up"), false);
  assert.equal(f.run("shift-left"), false);
});

test("contextual arrows override line swapping only within a supported structure", async () => {
  const f = await fixture("# A\nbody\n# B", 0);
  assert.equal(f.key("ArrowDown").stopped, true);
  assert.equal(f.editor.getValue(), "# B\n# A\nbody");
  assert.equal(f.key("ArrowDown").stopped, true);
  assert.equal(f.edits, 1);
  assert.equal(f.key("ArrowUp", { ctrlKey: true }).stopped, undefined);
  assert.equal((await fixture("> quote", 0)).key("ArrowRight").stopped, undefined);
});

test("moving a folded branch preserves its fold and the nested fold", async () => {
  const f = await fixture("# A\nbody\n## child\nsecret\n# B\ntext", 0);
  f.fold(0, 3);
  f.fold(2, 3);
  assert.equal(f.run("down"), true);
  assert.equal(f.editor.getValue(), "# B\ntext\n# A\nbody\n## child\nsecret");
  assert.deepEqual(f.folds, [{ from: 12, to: 33 }, { from: 26, to: 33 }]);
});

test("refiling into a folded heading keeps the destination closed", async () => {
  const f = await fixture("# A\nsecret\n# B\nbody", 0);
  f.fold(2, 3);
  f.run("refile");
  const picker = f.plugin.picker;
  picker.onChooseItem(picker.getItems()[0]);
  assert.equal(f.editor.getValue(), "# B\nbody\n## A\nsecret");
  assert.deepEqual(f.folds, [{ from: 3, to: 20 }]);
  assert.deepEqual(f.editor.getCursor(), { line: 0, ch: 3 });
});

test("Alt arrows swap whole paragraphs and keep the cursor and blank separators", async () => {
  const original = "# A\nFirst line\nsecond line\n\n\nOther paragraph\n# B\nNext section\n";
  const f = await fixture(original, 2, 4);
  assert.equal(f.key("ArrowDown").stopped, true);
  assert.equal(f.editor.getValue(), "# A\nOther paragraph\n\n\nFirst line\nsecond line\n# B\nNext section\n");
  assert.deepEqual(f.editor.getCursor(), { line: 5, ch: 4 });
  assert.equal(f.key("ArrowDown").stopped, true);
  assert.equal(f.edits, 1);
  assert.equal(f.run("up"), true);
  assert.equal(f.editor.getValue(), original);
});

test("paragraph movement does not cross or split lists, quotes, tables, or code", async () => {
  for (const block of ["- one\nlazy continuation", "> quote\nlazy continuation",
    "| A |\n| --- |\n| B |", "```txt\ncode\n```"]) {
    const f = await fixture("Plain paragraph\n\n" + block + "\n\nMore prose", 0);
    assert.equal(f.run("down"), false);
    assert.equal(f.key("ArrowDown").stopped, true);
    assert.equal(f.edits, 0);
  }
});

test("list item movement takes children and continuation text along", async () => {
  const f = await fixture("- A\n  continuation\n  - child\n\n- B\n\nOutside", 0);
  assert.equal(f.key("ArrowDown").stopped, true);
  assert.equal(f.editor.getValue(), "- B\n\n- A\n  continuation\n  - child\n\nOutside");
  assert.equal(f.run("up"), true);
  assert.equal(f.editor.getCursor().line, 0);
});

test("shifted horizontal arrows relevel the list branch; unshifted arrows protect children", async () => {
  const f = await fixture("- Parent\n- Item\n  - child\n- Next", 1);
  assert.equal(f.run("right"), false);
  assert.equal(f.key("ArrowRight", { shiftKey: true }).stopped, true);
  assert.equal(f.editor.getValue(), "- Parent\n  - Item\n    - child\n- Next");
  assert.equal(f.run("shift-left"), true);
  assert.equal(f.editor.getValue(), "- Parent\n- Item\n  - child\n- Next");
  const leaf = await fixture("- First\n- Leaf", 1);
  assert.equal(leaf.run("right"), true);
  assert.equal(leaf.editor.getValue(), "- First\n  - Leaf");
});

test("shifted vertical arrows move only the current line outside tables", async () => {
  const f = await fixture("# Heading\nbody\n\n", 0, 3);
  assert.equal(f.key("ArrowDown", { shiftKey: true }).stopped, true);
  assert.equal(f.editor.getValue(), "body\n# Heading\n\n");
  assert.deepEqual(f.editor.getCursor(), { line: 1, ch: 3 });
  assert.equal(f.run("shift-up"), true);
  assert.equal(f.run("shift-up"), false);
  assert.equal(f.editor.getValue(), "# Heading\nbody\n\n");
  const table = await fixture("| A |\n| --- |\n| value |", 2);
  assert.equal(table.key("ArrowUp", { shiftKey: true }).stopped, true);
  assert.equal(table.editor.getValue(), "| A   |\n| --- |");
});

test("Tab cycles only the current subtree and shows only direct children in Children mode", async () => {
  const text = "# Root\nintro\n## First\nbody\n### Grandchild\ntext\n## Second\nmore\n# Sibling\nkeep";
  const f = await fixture(text, 0);
  f.fold(8, 9);
  const range = (start, end) => {
    const lines = text.split("\n");
    const offset = i => f.editor.posToOffset({ line: i, ch: lines[i].length });
    return { from: offset(start), to: offset(end) };
  };
  const sibling = range(8, 9);
  assert.equal(f.run("cycle-subtree-folding", true), true);
  assert.deepEqual(f.folds, [sibling]);
  const tab = () => assert.equal(f.key("Tab", { altKey: false }).defaultPrevented, true);
  tab();
  assert.deepEqual(f.folds, [sibling, range(0, 7)]);
  tab();
  assert.deepEqual(f.folds, [sibling, range(0, 1), range(2, 5), range(6, 7)]);
  tab();
  assert.deepEqual(f.folds, [sibling]);
  assert.equal(f.editor.getValue(), text);
  assert.deepEqual(f.editor.getCursor(), { line: 0, ch: 3 });
  assert.equal(f.edits, 0);
});

test("moving a subtree in Children mode preserves its partial heading fold", async () => {
  const f = await fixture("# Root\nintro\n## Child\ndetail\n# Sibling\nkeep", 0);
  f.run("cycle-subtree-folding");
  f.run("cycle-subtree-folding");
  assert.equal(f.run("down"), true);
  assert.deepEqual(f.folds, [{ from: 21, to: 27 }, { from: 36, to: 43 }]);
  f.run("cycle-subtree-folding");
  assert.deepEqual(f.folds, []);
});

test("Tab cycles a mixed list branch without touching its sibling fold", async () => {
  const lines = ["- Parent", "  intro", "  1. Child", "     - [ ] Grandchild",
    "  2. Leaf", "", "- Sibling", "  - Keep folded"];
  const text = lines.join("\n");
  const f = await fixture(text, 0);
  const offset = i => f.editor.posToOffset({ line: i, ch: lines[i].length });
  const range = (a, b) => ({ from: offset(a), to: offset(b) });
  const sibling = range(6, 7);
  const tab = () => assert.equal(f.key("Tab", { altKey: false }).defaultPrevented, true);
  f.fold(6, 7);
  assert.equal(f.run("cycle-subtree-folding", true), true);
  assert.deepEqual(f.folds, [sibling]);
  tab();
  assert.deepEqual(f.folds, [sibling, range(0, 4)]);
  tab();
  assert.deepEqual(f.folds, [sibling, range(0, 1), range(2, 3)]);
  tab();
  assert.deepEqual(f.folds, [sibling]);
  assert.equal(f.editor.getValue(), text);
  assert.deepEqual(f.editor.getCursor(), { line: 0, ch: 3 });
  assert.equal(f.edits, 0);
});

test("Tab toggles continuation text and leaves single-line list items and fenced code alone", async () => {
  const text = "- [ ] Task\n  detail\n- Leaf\n\n```md\n- Not a list\n  - Not a child\n```";
  const f = await fixture(text, 0);
  for (const expected of [1, 0]) {
    assert.equal(f.key("Tab", { altKey: false }).defaultPrevented, true);
    assert.equal(f.folds.length, expected);
  }
  for (const line of [2, 5, 6]) {
    const elsewhere = await fixture(text, line);
    assert.equal(elsewhere.run("cycle-subtree-folding", true), false);
    assert.equal(elsewhere.key("Tab", { altKey: false }).defaultPrevented, undefined);
  }
});

test("Tab toggles leaf headings and leaves tables, body text, and fenced headings alone", async () => {
  const text = "# Leaf\nbody\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```md\n# Not a heading\n```";
  const f = await fixture(text, 0);
  f.fold(0, 9);
  assert.equal(f.key("Tab", { altKey: false }).defaultPrevented, true);
  assert.equal(f.folds.length, 0);
  f.key("Tab", { altKey: false });
  assert.equal(f.folds.length, 1);
  f.plugin.useSubtreeTab = false;
  assert.equal(f.key("Tab", { altKey: false }).defaultPrevented, undefined);
  for (const line of [1, 5, 8]) {
    const elsewhere = await fixture(text, line);
    assert.equal(elsewhere.key("Tab", { altKey: false }).defaultPrevented, undefined);
  }
});

test("Shift-Tab cycles overview, contents, and show all without changing text", async () => {
  const text = "# Root\nintro\n## Child\nsecret\n# Next\nbody";
  const f = await fixture(text, 3, 2);
  const cycle = () => f.key("Tab", { altKey: false, shiftKey: true });
  assert.equal(cycle().stopped, true);
  assert.deepEqual(f.folds, [{ from: 6, to: 28 }, { from: 35, to: 40 }]);
  assert.deepEqual(f.editor.getCursor(), { line: 0, ch: 6 });
  cycle();
  assert.deepEqual(f.folds, [{ from: 35, to: 40 }, { from: 6, to: 12 }, { from: 21, to: 28 }]);
  cycle();
  assert.deepEqual(f.folds, []);
  assert.equal(f.editor.getValue(), text);
  assert.equal(f.edits, 0);
});

test("Shift-Tab leaves the table's key handling alone", async () => {
  const f = await fixture("# Heading\n\n| A |\n| --- |\n| row |", 4);
  assert.equal(f.key("Tab", { altKey: false, shiftKey: true }).stopped, undefined);
  assert.equal(f.run("cycle-document-folding", true), true);
});
