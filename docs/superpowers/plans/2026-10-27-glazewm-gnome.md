# GlazeWM GNOME Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a clean, standalone tiling window manager extension for GNOME Shell 45-50+ implementing GlazeWM's BSP tiling model, proportional resizing, 80% unfocused opacity, and native keybindings.

**Architecture:** Modular GJS ES-module extension consisting of a pure BSP tree engine (`src/tree.js`), layout & monitor manager (`src/tiler.js`), window opacity controller (`src/opacity.js`), and shortcut dispatcher (`src/keybindings.js`), unified in `extension.js`.

**Tech Stack:** JavaScript (ESM, GJS), GNOME Shell 45-50+ APIs, Mutter 18, Clutter, GLib/Gio, Node.js (`node:test` for headless unit testing).

**Spec:** `/home/baechu/projects/glazewm-linux/README.md` and user requirements from GlazeWM migration context.

## Global Constraints
- Target GNOME Shell versions: 45, 46, 47, 48, 49, 50, 51.
- Zero external npm/runtime dependencies (pure GJS + standard GNOME libraries).
- Multi-monitor support via `Main.layoutManager.connect("monitors-changed")`.
- Proportional resize matching GlazeWM (`MIN_TILING_SIZE = 0.05`, sum of siblings conserved at 1.0).
- Unfocused window opacity: 80% (100% for focused window, fullscreen, floating dialogs, overview).
- All tasks must be independently testable.

## Review Focus
- Window with null workspace on secondary monitor (must fallback to active workspace index gracefully).
- Rapid keyboard resize spamming (no race conditions, total width strictly conserved to 1.0).
- Monitor hotplug / resolution change (no orphaned nodes or stale coordinate references).
- Floating dialog exemption (dialogs/transient windows must not enter BSP tree).
- Extension disable lifecycle (all signals disconnected, all opacities restored to 255).

---

### Task 1: Scaffolding, Extension Metadata, and Schema

**Files:**
- Create: `extension/metadata.json`
- Create: `extension/schemas/org.gnome.shell.extensions.glazewm.gschema.xml`
- Create: `Makefile`
- Test: `tests/test-scaffold.js`

**Interfaces:**
- Produces: `extension/metadata.json` declaring `uuid`: `glazewm@erickwinz.github.io`
- Produces: compiled schema `gschemas.compiled` in `extension/schemas/`

- [ ] **Step 1: Write test verifying schema and metadata validity**

```javascript
import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";

test("metadata.json contains valid GNOME 45-51 manifest", () => {
  const metadata = JSON.parse(fs.readFileSync("extension/metadata.json", "utf8"));
  assert.strictEqual(metadata.uuid, "glazewm@erickwinz.github.io");
  assert.ok(metadata["shell-version"].includes("50"));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test-scaffold.js`
Expected: FAIL with "no such file or directory"

- [ ] **Step 3: Implement `metadata.json`, schema, and build script**

Create `extension/metadata.json` and compile GSettings schema via `glib-compile-schemas`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/test-scaffold.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add extension/ tests/test-scaffold.js Makefile
git commit -m "feat(scaffold): initialize extension metadata, schema, and build rules"
```

---

### Task 2: Pure BSP Tree Model with GlazeWM Proportional Resize

**Files:**
- Create: `extension/src/tree.js`
- Test: `tests/test-tree.js`

**Interfaces:**
- Consumes: Node geometry and split orientations (`HSPLIT`, `VSPLIT`).
- Produces: `Tree`, `Node`, `LAYOUT_TYPES`, `resizeTilingNode(targetNode, delta, minSize)`.

- [ ] **Step 1: Write failing tests for BSP tree operations and proportional resize**

```javascript
import test from "node:test";
import assert from "node:assert";
import { Tree, LAYOUT_TYPES, resizeTilingNode } from "../extension/src/tree.js";

test("resizeTilingNode resizes right sibling into left sibling proportionally", () => {
  const tree = new Tree();
  const parent = tree.createNode(null, "CON", "parent", LAYOUT_TYPES.HSPLIT);
  const left = tree.createNode(parent, "WINDOW", "winA");
  const right = tree.createNode(parent, "WINDOW", "winB");

  left.percent = 0.5;
  right.percent = 0.5;

  resizeTilingNode(right, 0.04, 0.05);

  assert.strictEqual(right.percent, 0.54);
  assert.strictEqual(left.percent, 0.46);
  assert.strictEqual(Math.round((left.percent + right.percent) * 100) / 100, 1.0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test-tree.js`
Expected: FAIL with "cannot find module"

- [ ] **Step 3: Implement `extension/src/tree.js`**

Implement BSP tree structure and GlazeWM's `resize_tiling_container` algorithm in pure JavaScript (no DOM/GNOME dependencies so it runs in Node & GJS).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/test-tree.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add extension/src/tree.js tests/test-tree.js
git commit -m "feat(tree): implement pure BSP tree and GlazeWM proportional resize algorithm"
```

---

### Task 3: Layout Calculator, Multi-Monitor & Gap Processing

**Files:**
- Create: `extension/src/tiler.js`
- Test: `tests/test-tiler.js`

**Interfaces:**
- Consumes: `Tree` from `extension/src/tree.js`
- Produces: `computeLayout(containerNode, workArea, gapSize)` returning rectangle maps `{ [windowId]: { x, y, width, height } }`.

- [ ] **Step 1: Write failing test for layout calculations with gaps**

```javascript
import test from "node:test";
import assert from "node:assert";
import { Tree, LAYOUT_TYPES } from "../extension/src/tree.js";
import { computeLayout } from "../extension/src/tiler.js";

test("computeLayout splits workArea with 4px gaps correctly", () => {
  const tree = new Tree();
  const root = tree.createNode(null, "CON", "root", LAYOUT_TYPES.HSPLIT);
  const left = tree.createNode(root, "WINDOW", "win1");
  const right = tree.createNode(root, "WINDOW", "win2");
  left.percent = 0.5;
  right.percent = 0.5;

  const workArea = { x: 0, y: 0, width: 1000, height: 800 };
  const rects = computeLayout(root, workArea, 4);

  assert.ok(rects["win1"].width > 0);
  assert.ok(rects["win2"].x > rects["win1"].x + rects["win1"].width);
  assert.strictEqual(rects["win1"].height, rects["win2"].height);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test-tiler.js`
Expected: FAIL with "cannot find module"

- [ ] **Step 3: Implement `computeLayout` in `extension/src/tiler.js`**

Implement geometric subdivision for HSPLIT and VSPLIT with inner/outer gap padding.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/test-tiler.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add extension/src/tiler.js tests/test-tiler.js
git commit -m "feat(tiler): implement layout geometry calculator and gap processing"
```

---

### Task 4: Window Opacity Controller

**Files:**
- Create: `extension/src/opacity.js`
- Test: `tests/test-opacity.js`

**Interfaces:**
- Consumes: Target opacity values (`active = 255`, `inactive = 204`).
- Produces: `updateWindowOpacity(windows, focusWindow, options)`.

- [ ] **Step 1: Write unit test for opacity state resolution**

```javascript
import test from "node:test";
import assert from "node:assert";
import { resolveWindowOpacity } from "../extension/src/opacity.js";

test("resolveWindowOpacity gives 255 to focused and 204 to unfocused", () => {
  assert.strictEqual(resolveWindowOpacity({ isFocused: true, isFloat: false }), 255);
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isFloat: false }), 204);
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isFloat: true }), 255);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test-opacity.js`
Expected: FAIL

- [ ] **Step 3: Implement `extension/src/opacity.js`**

Implement `resolveWindowOpacity` and GJS helper to apply opacity to `MetaWindowActor` and all child `MetaSurfaceActor` objects.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/test-opacity.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add extension/src/opacity.js tests/test-opacity.js
git commit -m "feat(opacity): implement window opacity resolution and Wayland surface applicator"
```

---

### Task 5: GlazeWM Keybindings & Action Dispatcher

**Files:**
- Create: `extension/src/keybindings.js`
- Test: `tests/test-keybindings.js`

**Interfaces:**
- Consumes: User keybindings map (`Alt+J`, `Alt+L`, `Alt+Shift+J/K/I/L`, `Alt+U/P/I/O`, `Alt+Shift+Space`, `Alt+V`, `Alt+T`, `Alt+F`, `Alt+1..9`).
- Produces: `KeybindingManager` class with `enable()` and `disable()`.

- [ ] **Step 1: Write test for action dispatch mapping**

```javascript
import test from "node:test";
import assert from "node:assert";
import { getActionForKey } from "../extension/src/keybindings.js";

test("getActionForKey maps GlazeWM shortcuts to correct actions", () => {
  assert.strictEqual(getActionForKey("<Alt>j"), "focus-left");
  assert.strictEqual(getActionForKey("<Alt><Shift>j"), "swap-left");
  assert.strictEqual(getActionForKey("<Alt>p"), "resize-width-grow");
  assert.strictEqual(getActionForKey("<Alt>u"), "resize-width-shrink");
  assert.strictEqual(getActionForKey("<Alt><Shift>space"), "toggle-float");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test-keybindings.js`
Expected: FAIL

- [ ] **Step 3: Implement `extension/src/keybindings.js`**

Implement action map and GJS `Main.wm.addKeybinding` / `Main.wm.removeKeybinding` registration.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/test-keybindings.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add extension/src/keybindings.js tests/test-keybindings.js
git commit -m "feat(keybindings): implement GlazeWM keybinding definitions and dispatcher"
```

---

### Task 6: GNOME Shell Extension Entrypoint & Lifecycle

**Files:**
- Create: `extension/extension.js`
- Create: `extension/stylesheet.css`
- Modify: `Makefile`

**Interfaces:**
- Consumes: Modules from Tasks 1-5.
- Produces: Default export class extending `Extension` with clean `enable()` and `disable()`.

- [ ] **Step 1: Write syntax and export check test**

```javascript
import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";

test("extension.js exports default Extension subclass", () => {
  const content = fs.readFileSync("extension/extension.js", "utf8");
  assert.ok(content.includes("export default class GlazeWMExtension"));
  assert.ok(content.includes("enable()"));
  assert.ok(content.includes("disable()"));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test-extension-entry.js`
Expected: FAIL

- [ ] **Step 3: Implement `extension/extension.js`**

Wire tree, tiler, opacity, keybindings, `Main.layoutManager.connect("monitors-changed")`, and `display.connect("notify::focus-window")`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/test-extension-entry.js`
Expected: PASS

- [ ] **Step 5: Verify with `node --check`**

Run: `node --check extension/extension.js`
Expected: Exit code 0 (clean syntax)

- [ ] **Step 6: Commit**

```bash
git add extension/extension.js extension/stylesheet.css tests/test-extension-entry.js Makefile
git commit -m "feat(extension): implement GlazeWM GNOME extension lifecycle entrypoint"
```

---

### Task 7: Full Test Suite, Build Automation & Upstream PR to Main

**Files:**
- Create: `scripts/install-local.sh`
- Modify: `README.md`

**Interfaces:**
- Consumes: Working extension in `extension/`
- Produces: Local installation to `~/.local/share/gnome-shell/extensions/glazewm@erickwinz.github.io` and PR to `main`.

- [ ] **Step 1: Run complete test suite**

Run: `node --test tests/*.js`
Expected: All tests pass.

- [ ] **Step 2: Write install script `scripts/install-local.sh`**

Script copies `extension/` files and compiles schemas into `~/.local/share/gnome-shell/extensions/glazewm@erickwinz.github.io`.

- [ ] **Step 3: Test local installation script**

Run: `bash scripts/install-local.sh`
Expected: Successfully installed into user extensions directory.

- [ ] **Step 4: Commit changes on `develop`**

```bash
git add scripts/ README.md
git commit -m "feat(build): add local installation script and update project documentation"
```

- [ ] **Step 5: Push `develop` and create Pull Request to `main`**

```bash
git push origin develop
gh pr create --base main --head develop --title "feat: initial implementation of GlazeWM GNOME tiling extension" --body "Complete implementation of standalone GlazeWM tiling window manager for GNOME 45-50+."
```
