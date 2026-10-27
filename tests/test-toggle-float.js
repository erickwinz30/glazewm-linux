import test from "node:test";
import assert from "node:assert";
import { Tree, NODE_TYPES, LAYOUT_TYPES } from "../extension/src/tree.js";
import { computeLayout, isWindowTileable } from "../extension/src/tiler.js";

test("Toggle floating lifecycle: tiled -> floating -> tiled again", () => {
  const tree = new Tree();
  const ws = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const monNode = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);
  const floatingWindowIds = new Set();
  const workArea = { x: 0, y: 32, width: 1920, height: 1048 };

  const mw = {
    get_id: () => 12345,
    get_title: () => "Test App",
    is_override_redirect: () => false,
    get_window_type: () => 0,
    get_transient_for: () => null,
    is_alive: () => true,
    is_minimized: () => false,
    is_fullscreen: () => false,
  };

  // Step 1: Window starts tiled
  const winId = String(mw.get_id());
  let node = tree.insertWindow(monNode, winId);
  node.window = mw;

  let rects = computeLayout(monNode, workArea, 4);
  assert.strictEqual(rects[winId].width, 1912);
  assert.strictEqual(rects[winId].height, 1040);
  assert.strictEqual(floatingWindowIds.has(winId), false);

  // Step 2: User presses Alt+Shift+Space to FLOAT
  floatingWindowIds.add(winId);
  tree.removeNode(node);
  rects = computeLayout(monNode, workArea, 4);
  assert.strictEqual(rects[winId], undefined);
  assert.strictEqual(floatingWindowIds.has(winId), true);

  // Step 3: User presses Alt+Shift+Space to TILE AGAIN
  floatingWindowIds.delete(winId);
  assert.strictEqual(floatingWindowIds.has(winId), false);

  // Sync to tree
  node = tree.findNodeByWindowId(winId);
  if (!node) {
    node = tree.insertWindow(monNode, winId);
    node.window = mw;
  }
  rects = computeLayout(monNode, workArea, 4);
  assert.strictEqual(rects[winId].width, 1912);
  assert.strictEqual(rects[winId].height, 1040);
});
