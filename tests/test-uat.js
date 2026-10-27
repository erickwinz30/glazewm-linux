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
