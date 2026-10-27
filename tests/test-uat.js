import test from "node:test";
import assert from "node:assert";
import { Tree, Node, NODE_TYPES, LAYOUT_TYPES, resizeTilingNode, findContainerToResize } from "../extension/src/tree.js";
import { computeLayout, resolveWorkspaceIndex, resolveMonitorForWindow, isWindowTileable, isPictureInPictureWindow } from "../extension/src/tiler.js";
import { resolveWindowOpacity, updateWindowOpacity } from "../extension/src/opacity.js";

test("UAT Scenario 1: Single window fills entire monitor workarea with outer gaps", () => {
  const tree = new Tree();
  const ws = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const mon = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);
  const win1 = tree.insertWindow(mon, "win1");

  const workArea = { x: 0, y: 32, width: 1920, height: 1048 };
  const rects = computeLayout(mon, workArea, 4);

  assert.strictEqual(Object.keys(rects).length, 1);
  assert.deepStrictEqual(rects["win1"], {
    x: 4,
    y: 36,
    width: 1912,
    height: 1040,
  });
});

test("UAT Scenario 2: Rightward column tiling (1 -> 2 -> 3 -> 4 windows)", () => {
  const tree = new Tree();
  const ws = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const mon = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);
  const workArea = { x: 0, y: 0, width: 1000, height: 800 };

  // 1 window
  const w1 = tree.insertWindow(mon, "w1");
  let r = computeLayout(mon, workArea, 0);
  assert.strictEqual(r["w1"].width, 1000);

  // 2 windows: equal 500 / 500
  const w2 = tree.insertWindow(mon, "w2", "after", w1);
  r = computeLayout(mon, workArea, 0);
  assert.strictEqual(r["w1"].width, 500);
  assert.strictEqual(r["w2"].width, 500);

  // 3 windows: rightward insertion, 333 / 333 / 334
  const w3 = tree.insertWindow(mon, "w3", "after", w2);
  r = computeLayout(mon, workArea, 0);
  assert.strictEqual(r["w1"].width + r["w2"].width + r["w3"].width, 1000);
  assert.ok(r["w1"].x < r["w2"].x);
  assert.ok(r["w2"].x < r["w3"].x);

  // 4 windows: 250 each
  const w4 = tree.insertWindow(mon, "w4", "after", w3);
  r = computeLayout(mon, workArea, 0);
  assert.strictEqual(r["w1"].width + r["w2"].width + r["w3"].width + r["w4"].width, 1000);
  assert.strictEqual(r["w1"].width, 250);
  assert.strictEqual(r["w2"].width, 250);
  assert.strictEqual(r["w3"].width, 250);
  assert.strictEqual(r["w4"].width, 250);
});

test("UAT Scenario 3: Closing windows dynamically expands remaining windows to 100%", () => {
  const tree = new Tree();
  const ws = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const mon = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);
  const workArea = { x: 0, y: 0, width: 1200, height: 900 };

  const w1 = tree.insertWindow(mon, "w1");
  const w2 = tree.insertWindow(mon, "w2", "after", w1);
  const w3 = tree.insertWindow(mon, "w3", "after", w2);

  // Close middle window w2
  tree.removeNode(w2);
  assert.strictEqual(mon.children.length, 2);

  const r = computeLayout(mon, workArea, 0);
  assert.strictEqual(r["w1"].width, 600);
  assert.strictEqual(r["w3"].width, 600);
  assert.strictEqual(r["w1"].width + r["w3"].width, 1200);

  // Close w1 -> w3 occupies 100%
  tree.removeNode(w1);
  assert.strictEqual(mon.children.length, 1);
  const rSolo = computeLayout(mon, workArea, 0);
  assert.strictEqual(rSolo["w3"].width, 1200);
});

test("UAT Scenario 4: Window swapping preserves slot widths and exchanges positions", () => {
  const tree = new Tree();
  const ws = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const mon = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);
  const left = tree.insertWindow(mon, "left");
  const right = tree.insertWindow(mon, "right", "after", left);

  left.percent = 0.7;
  right.percent = 0.3;

  const workArea = { x: 0, y: 0, width: 1000, height: 500 };
  const before = computeLayout(mon, workArea, 0);
  assert.strictEqual(before["left"].width, 700);
  assert.strictEqual(before["right"].width, 300);

  tree.swapNodes(left, right);

  const after = computeLayout(mon, workArea, 0);
  assert.strictEqual(after["right"].x, 0);
  assert.strictEqual(after["right"].width, 700);
  assert.strictEqual(after["left"].x, 700);
  assert.strictEqual(after["left"].width, 300);
});

test("UAT Scenario 5: YouTube main browser tabs tile normally while PiP floating windows are excluded", () => {
  const youtubeTab = {
    is_override_redirect: () => false,
    get_window_type: () => 0,
    get_transient_for: () => null,
    get_title: () => "Never Gonna Give You Up - YouTube - Google Chrome",
    is_above: () => false,
    is_on_all_workspaces: () => false,
    _isPipAble: true,
    get_frame_rect: () => ({ width: 1920, height: 1040 }),
  };

  const chromePipWindow = {
    is_override_redirect: () => false,
    get_window_type: () => 0,
    get_transient_for: () => null,
    get_title: () => "Picture in picture",
    is_above: () => true,
    is_on_all_workspaces: () => true,
    get_frame_rect: () => ({ width: 400, height: 225 }),
  };

  // Main YouTube browser window must tile
  assert.strictEqual(isPictureInPictureWindow(youtubeTab), false);
  assert.strictEqual(isWindowTileable(youtubeTab), true);

  // Compact PiP window must NOT tile
  assert.strictEqual(isPictureInPictureWindow(chromePipWindow), true);
  assert.strictEqual(isWindowTileable(chromePipWindow), false);
});

test("UAT Scenario 6: Disjoint and multi-monitor tree allocation", () => {
  const tree = new Tree();
  const ws = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const mon0 = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);
  const mon1 = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-1", LAYOUT_TYPES.HSPLIT);

  const winMon0 = tree.insertWindow(mon0, "winMon0");
  const winMon1 = tree.insertWindow(mon1, "winMon1");

  const r0 = computeLayout(mon0, { x: 0, y: 0, width: 1920, height: 1080 }, 4);
  const r1 = computeLayout(mon1, { x: 1920, y: 0, width: 2560, height: 1440 }, 4);

  assert.strictEqual(r0["winMon0"].width, 1912);
  assert.strictEqual(r1["winMon1"].x, 1924);
  assert.strictEqual(r1["winMon1"].width, 2552);
});

test("UAT Scenario 7: Unfocused opacity applies 235 (92%) and focused/floating/fullscreen stays 255 (100%)", () => {
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isFloat: false }, 235), 235);
  assert.strictEqual(resolveWindowOpacity({ isFocused: true, isFloat: false }, 235), 255);
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isFloat: true }, 235), 255);
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isFullscreen: true }, 235), 255);
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isOverviewActive: true }, 235), 255);
});

test("UAT Scenario 8: Toggling window between tiled and floating retiles dynamically", () => {
  const tree = new Tree();
  const ws = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const mon = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);
  const workArea = { x: 0, y: 0, width: 1000, height: 1000 };

  const w1 = tree.insertWindow(mon, "w1");
  const w2 = tree.insertWindow(mon, "w2", "after", w1);

  // Both tiled: 500 / 500
  let r = computeLayout(mon, workArea, 0);
  assert.strictEqual(r["w1"].width, 500);
  assert.strictEqual(r["w2"].width, 500);

  // Float w2 -> w1 expands to full 1000
  tree.removeNode(w2);
  r = computeLayout(mon, workArea, 0);
  assert.strictEqual(r["w1"].width, 1000);
  assert.strictEqual(r["w2"], undefined);

  // Unfloat w2 -> re-inserts and splits 500 / 500 again
  const w2New = tree.insertWindow(mon, "w2", "after", w1);
  r = computeLayout(mon, workArea, 0);
  assert.strictEqual(r["w1"].width, 500);
  assert.strictEqual(r["w2"].width, 500);
});

test("UAT Scenario 9: Proportional resizing algorithm matches GlazeWM algorithm", () => {
  const tree = new Tree();
  const parent = tree.createNode(null, NODE_TYPES.CON, "parent", LAYOUT_TYPES.HSPLIT);
  const win1 = tree.createNode(parent, NODE_TYPES.WINDOW, "win1");
  const win2 = tree.createNode(parent, NODE_TYPES.WINDOW, "win2");
  win1.percent = 0.5;
  win2.percent = 0.5;

  // Grow win1 by 0.05 (5%) -> win1: 0.55, win2: 0.45
  resizeTilingNode(win1, 0.05, 0.05);
  assert.strictEqual(Math.round(win1.percent * 100) / 100, 0.55);
  assert.strictEqual(Math.round(win2.percent * 100) / 100, 0.45);
  assert.strictEqual(Math.round((win1.percent + win2.percent) * 100) / 100, 1.0);

  // Shrink win1 by 0.10 -> win1: 0.45, win2: 0.55
  resizeTilingNode(win1, -0.10, 0.05);
  assert.strictEqual(Math.round(win1.percent * 100) / 100, 0.45);
  assert.strictEqual(Math.round(win2.percent * 100) / 100, 0.55);
  assert.strictEqual(Math.round((win1.percent + win2.percent) * 100) / 100, 1.0);
});

test("UAT Scenario 10: Keybindings mapping strictly aligns with personal_keybinds_preferences.yaml", () => {
  import("../extension/src/keybindings.js").then(({ getActionForKey, DEFAULT_KEYBINDINGS }) => {
    // Focus
    assert.strictEqual(getActionForKey("<Alt>j"), "focus-left");
    assert.strictEqual(getActionForKey("<Alt>l"), "focus-right");

    // Move / Swap
    assert.strictEqual(getActionForKey("<Alt><Shift>j"), "swap-left");
    assert.strictEqual(getActionForKey("<Alt><Shift>l"), "swap-right");
    assert.strictEqual(getActionForKey("<Alt><Shift>i"), "swap-up");
    assert.strictEqual(getActionForKey("<Alt><Shift>k"), "swap-down");

    // Resize
    assert.strictEqual(getActionForKey("<Alt>u"), "resize-width-shrink");
    assert.strictEqual(getActionForKey("<Alt>p"), "resize-width-grow");
    assert.strictEqual(getActionForKey("<Alt>i"), "resize-height-shrink");
    assert.strictEqual(getActionForKey("<Alt>o"), "resize-height-grow");

    // State Toggles
    assert.strictEqual(getActionForKey("<Alt><Shift>space"), "toggle-float");
    assert.strictEqual(getActionForKey("<Alt>v"), "toggle-split-direction");
    assert.strictEqual(getActionForKey("<Alt>f"), "toggle-fullscreen");
    assert.strictEqual(getActionForKey("<Alt>m"), "toggle-minimize");
    assert.strictEqual(getActionForKey("<Alt><Shift>q"), "close-window");

    // Recent workspace
    assert.strictEqual(getActionForKey("<Alt>y"), "toggle-recent-workspace");

    // Workspaces 1..9
    for (let i = 1; i <= 9; i++) {
      assert.strictEqual(getActionForKey(`<Alt>${i}`), `switch-workspace-${i}`);
      assert.strictEqual(getActionForKey(`<Alt><Shift>${i}`), `move-to-workspace-${i}`);
    }

    // No clashing: <Alt>t is NOT registered by GlazeWM (free for recent-workspace cycle)
    assert.strictEqual(getActionForKey("<Alt>t"), null);
  });
});

test("UAT Scenario 11: Moving window between workspaces updates both workspaces cleanly", () => {
  const tree = new Tree();
  const ws0 = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const mon0 = tree.createNode(ws0, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);

  const ws1 = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-1");
  const mon1 = tree.createNode(ws1, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);

  const w1 = tree.insertWindow(mon0, "w1");
  const w2 = tree.insertWindow(mon0, "w2", "after", w1);

  // ws-0 has 2 windows
  assert.strictEqual(mon0.children.length, 2);
  assert.strictEqual(mon1.children.length, 0);

  // Move w2 from ws-0 to ws-1
  tree.removeNode(w2);
  const w2OnWs1 = tree.insertWindow(mon1, "w2");

  // Both workspaces have 1 window taking 100%
  assert.strictEqual(mon0.children.length, 1);
  assert.strictEqual(mon1.children.length, 1);

  const workArea = { x: 0, y: 0, width: 1000, height: 1000 };
  const r0 = computeLayout(mon0, workArea, 0);
  const r1 = computeLayout(mon1, workArea, 0);

  assert.strictEqual(r0["w1"].width, 1000);
  assert.strictEqual(r1["w2"].width, 1000);
});
