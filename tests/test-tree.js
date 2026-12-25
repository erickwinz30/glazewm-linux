import test from "node:test";
import assert from "node:assert";
import { Tree, Node, NODE_TYPES, LAYOUT_TYPES, resizeTilingNode, moveBorder, findContainerToResize } from "../extension/src/tree.js";

test("Node creation and tree hierarchy", () => {
  const tree = new Tree();
  const root = tree.createNode(null, NODE_TYPES.ROOT, "root");
  assert.strictEqual(root.type, NODE_TYPES.ROOT);
  assert.strictEqual(root.children.length, 0);

  const ws = tree.createNode(root, NODE_TYPES.WORKSPACE, "ws-1");
  assert.strictEqual(ws.parent, root);
  assert.strictEqual(root.children.length, 1);
  assert.strictEqual(root.children[0], ws);

  const win = tree.createNode(ws, NODE_TYPES.WINDOW, "win-1");
  assert.strictEqual(win.parent, ws);
  assert.strictEqual(ws.children.length, 1);
  assert.strictEqual(tree.findNodeByWindowId("win-1"), win);
});

test("Tree insert and remove window", () => {
  const tree = new Tree();
  const ws = tree.createNode(null, NODE_TYPES.WORKSPACE, "ws-1", LAYOUT_TYPES.HSPLIT);
  const winA = tree.insertWindow(ws, "winA");
  assert.strictEqual(ws.children.length, 1);
  assert.strictEqual(winA.percent, 1.0);

  const winB = tree.insertWindow(ws, "winB");
  assert.strictEqual(ws.children.length, 2);
  assert.strictEqual(Math.round((winA.percent + winB.percent) * 100) / 100, 1.0);

  tree.removeNode(winA);
  assert.strictEqual(ws.children.length, 1);
  assert.strictEqual(ws.children[0].id, "winB");
  assert.strictEqual(ws.children[0].percent, 1.0);
  assert.strictEqual(tree.findNodeByWindowId("winA"), null);
});

test("findContainerToResize finds ancestor with matching layout and siblings", () => {
  const tree = new Tree();
  const ws = tree.createNode(null, NODE_TYPES.WORKSPACE, "ws-1");
  const hCon = tree.createNode(ws, NODE_TYPES.CON, "hCon", LAYOUT_TYPES.HSPLIT);
  const vCon = tree.createNode(hCon, NODE_TYPES.CON, "vCon", LAYOUT_TYPES.VSPLIT);
  const win1 = tree.createNode(vCon, NODE_TYPES.WINDOW, "win1");
  const win2 = tree.createNode(vCon, NODE_TYPES.WINDOW, "win2");
  const win3 = tree.createNode(hCon, NODE_TYPES.WINDOW, "win3");

  // Win1 in vCon: for height resize (isWidthResize = false), vCon has HSPLIT? No, VSPLIT. Win1 has sibling win2 in vCon.
  // So for height resize, vCon is matching orientation and win1 has siblings.
  const heightTarget = findContainerToResize(win1, false);
  assert.strictEqual(heightTarget, win1);

  // For width resize (isWidthResize = true), vCon is VSPLIT, so climb to vCon's parent (hCon).
  // In hCon (HSPLIT), vCon has sibling win3.
  const widthTarget = findContainerToResize(win1, true);
  // win3 has no vertical siblings (only horizontal in hCon), so height resize returns null
  assert.strictEqual(findContainerToResize(win3, false), null);
  assert.strictEqual(widthTarget, vCon);
});

test("resizeTilingNode resizes right sibling into left sibling proportionally", () => {
  const tree = new Tree();
  const parent = tree.createNode(null, NODE_TYPES.CON, "parent", LAYOUT_TYPES.HSPLIT);
  const left = tree.createNode(parent, NODE_TYPES.WINDOW, "winA");
  const right = tree.createNode(parent, NODE_TYPES.WINDOW, "winB");

  left.percent = 0.5;
  right.percent = 0.5;

  resizeTilingNode(right, 0.04, 0.05);

  assert.strictEqual(Math.round(right.percent * 100) / 100, 0.54);
  assert.strictEqual(Math.round(left.percent * 100) / 100, 0.46);
  assert.strictEqual(Math.round((left.percent + right.percent) * 100) / 100, 1.0);
});

test("resizeTilingNode clamps to minSize and does not exceed max target size", () => {
  const tree = new Tree();
  const parent = tree.createNode(null, NODE_TYPES.CON, "parent", LAYOUT_TYPES.HSPLIT);
  const left = tree.createNode(parent, NODE_TYPES.WINDOW, "winA");
  const right = tree.createNode(parent, NODE_TYPES.WINDOW, "winB");

  left.percent = 0.5;
  right.percent = 0.5;

  // Attempt to shrink right node past minSize (0.05)
  resizeTilingNode(right, -0.6, 0.05);
  assert.strictEqual(Math.round(right.percent * 100) / 100, 0.05);
  assert.strictEqual(Math.round(left.percent * 100) / 100, 0.95);
  assert.strictEqual(Math.round((left.percent + right.percent) * 100) / 100, 1.0);

  // Attempt to grow right node past max size (1.0 - 0.05 = 0.95)
  resizeTilingNode(right, 1.5, 0.05);
  assert.strictEqual(Math.round(right.percent * 100) / 100, 0.95);
  assert.strictEqual(Math.round(left.percent * 100) / 100, 0.05);
  assert.strictEqual(Math.round((left.percent + right.percent) * 100) / 100, 1.0);
});

test("resizeTilingNode distributes delta across multiple siblings proportionally", () => {
  const tree = new Tree();
  const parent = tree.createNode(null, NODE_TYPES.CON, "parent", LAYOUT_TYPES.HSPLIT);
  const win1 = tree.createNode(parent, NODE_TYPES.WINDOW, "win1");
  const win2 = tree.createNode(parent, NODE_TYPES.WINDOW, "win2");
  const win3 = tree.createNode(parent, NODE_TYPES.WINDOW, "win3");

  win1.percent = 0.2;
  win2.percent = 0.4;
  win3.percent = 0.4;

  // win1 grows by 0.1 -> delta taken from win2 and win3 proportionally
  resizeTilingNode(win1, 0.1, 0.05);

  assert.strictEqual(Math.round(win1.percent * 100) / 100, 0.3);
  const sum = win1.percent + win2.percent + win3.percent;
  assert.strictEqual(Math.round(sum * 100) / 100, 1.0);
  assert.ok(win2.percent < 0.4);
  assert.ok(win3.percent < 0.4);
});

test("swapNodes swaps positions of two nodes in tree and preserves slot percents", () => {
  const tree = new Tree();
  const parent = tree.createNode(null, NODE_TYPES.CON, "parent", LAYOUT_TYPES.HSPLIT);
  const win1 = tree.createNode(parent, NODE_TYPES.WINDOW, "win1");
  const win2 = tree.createNode(parent, NODE_TYPES.WINDOW, "win2");
  win1.percent = 0.7;
  win2.percent = 0.3;

  assert.strictEqual(parent.children[0], win1);
  assert.strictEqual(parent.children[1], win2);

  tree.swapNodes(win1, win2);

  assert.strictEqual(parent.children[0], win2);
  assert.strictEqual(parent.children[1], win1);
  assert.strictEqual(win2.percent, 0.7);
  assert.strictEqual(win1.percent, 0.3);
});

test("Multi-monitor tree allocation and window re-parenting", () => {
  const tree = new Tree();
  const ws = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const mon0 = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);
  const mon1 = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-1", LAYOUT_TYPES.HSPLIT);

  const winA = tree.insertWindow(mon0, "winA");
  const winB = tree.insertWindow(mon1, "winB");

  assert.strictEqual(mon0.children.length, 1);
  assert.strictEqual(mon1.children.length, 1);
  assert.strictEqual(winA.parent, mon0);
  assert.strictEqual(winB.parent, mon1);

  // Simulate moving winB from monitor 1 to monitor 0
  tree.removeNode(winB);
  assert.strictEqual(mon1.children.length, 0);
  const winBNew = tree.insertWindow(mon0, "winB");
  assert.strictEqual(mon0.children.length, 2);
  assert.strictEqual(Math.round((winA.percent + winBNew.percent) * 100) / 100, 1.0);
});

test("Continuous rightward vertical-column tiling (1 -> 2 -> 3 -> 4 windows)", () => {
  const tree = new Tree();
  const ws = tree.createNode(tree.root, NODE_TYPES.WORKSPACE, "ws-0");
  const mon = tree.createNode(ws, NODE_TYPES.MONITOR, "mon-0", LAYOUT_TYPES.HSPLIT);

  // 1st window: full monitor
  const win1 = tree.insertWindow(mon, "win1");
  assert.strictEqual(mon.children.length, 1);
  assert.strictEqual(win1.percent, 1.0);

  // 2nd window: tiles to the right
  const win2 = tree.insertWindow(mon, "win2", "after", win1);
  assert.strictEqual(mon.children.length, 2);
  assert.strictEqual(mon.children[0], win1);
  assert.strictEqual(mon.children[1], win2);
  assert.strictEqual(win1.percent, 0.5);
  assert.strictEqual(win2.percent, 0.5);
  // 3rd window: tiles to the right with equal 33.3% shares
  const win3 = tree.insertWindow(mon, "win3", "after", win2);
  assert.strictEqual(mon.children.length, 3);
  assert.strictEqual(mon.children[0], win1);
  assert.strictEqual(mon.children[1], win2);
  assert.strictEqual(mon.children[2], win3);
  assert.strictEqual(Math.round(win1.percent * 100) / 100, 0.33);
  assert.strictEqual(Math.round(win2.percent * 100) / 100, 0.33);
  assert.strictEqual(Math.round(win3.percent * 100) / 100, 0.33);
  assert.strictEqual(Math.round((win1.percent + win2.percent + win3.percent) * 100) / 100, 1.0);

  // 4th window: tiles to the right with equal 25% shares
  const win4 = tree.insertWindow(mon, "win4", "after", win3);
  assert.strictEqual(mon.children.length, 4);
  assert.strictEqual(mon.children[0], win1);
  assert.strictEqual(mon.children[1], win2);
  assert.strictEqual(mon.children[2], win3);
  assert.strictEqual(mon.children[3], win4);
  assert.strictEqual(win1.percent, 0.25);
  assert.strictEqual(win2.percent, 0.25);
  assert.strictEqual(win3.percent, 0.25);
  assert.strictEqual(win4.percent, 0.25);
  tree.removeNode(win3);
  assert.strictEqual(mon.children.length, 3);
  assert.strictEqual(Math.round((win1.percent + win2.percent + win4.percent) * 100) / 100, 1.0);
});

const round = (nodes) => nodes.map((n) => Math.round(n.percent * 1000) / 1000);

test("a minimized window keeps its share while the visible ones trade theirs", () => {
  const tree = new Tree();
  const row = tree.createNode(null, NODE_TYPES.CON, "row", LAYOUT_TYPES.HSPLIT);
  const [a, b, c] = ["a", "b", "c"].map((id) => tree.insertWindow(row, id));
  [a.percent, b.percent, c.percent] = [0.3, 0.4, 0.3];
  b.window = { minimized: true };

  resizeTilingNode(a, 0.05); // 5% of the visible 0.6
  assert.deepStrictEqual(round([a, b, c]), [0.33, 0.4, 0.27]);

  resizeTilingNode(a, 1);
  assert.deepStrictEqual(round([a, b, c]), [0.57, 0.4, 0.03]);

  c.window = { minimized: true };
  assert.strictEqual(findContainerToResize(a, true), null);
  resizeTilingNode(a, 0.05);
  assert.deepStrictEqual(round([a, b, c]), [0.57, 0.4, 0.03]);
});

test("moveBorder trades between two neighbours only, down to the minimum", () => {
  const tree = new Tree();
  const row = tree.createNode(null, NODE_TYPES.CON, "row", LAYOUT_TYPES.HSPLIT);
  const [a, b, c] = ["a", "b", "c"].map((id) => tree.insertWindow(row, id));
  [a.percent, b.percent, c.percent] = [0.3, 0.4, 0.3];

  moveBorder(b, c, 0.1);
  assert.deepStrictEqual(round([a, b, c]), [0.3, 0.5, 0.2]);
  moveBorder(b, a, 1);
  assert.deepStrictEqual(round([a, b, c]), [0.05, 0.75, 0.2]);
  moveBorder(b, c, -1);
  assert.deepStrictEqual(round([a, b, c]), [0.05, 0.05, 0.9]);
});

test("resizing never leaves a window without a share, also next to a minimized one", () => {
  const tree = new Tree();
  const row = tree.createNode(null, NODE_TYPES.CON, "row", LAYOUT_TYPES.HSPLIT);
  const nodes = ["a", "b", "c", "d"].map((id) => tree.insertWindow(row, id));
  const [a, b, c, d] = nodes;
  a.window = { minimized: true };

  [a.percent, b.percent, c.percent, d.percent] = [0.55, 0.15, 0.15, 0.15];
  resizeTilingNode(b, 1); // c and d are at the minimum now
  for (const minimized of [true, false]) {
    a.window = { minimized };
    moveBorder(c, d, 0.01);
    assert.ok(nodes.every((n) => n.percent > 0), `shares: ${nodes.map((n) => n.percent)}`);
  }

  // Small shares, but a third of the screen each: the mouse must still move the border
  a.window = { minimized: true };
  [a.percent, b.percent, c.percent, d.percent] = [0.85, 0.05, 0.05, 0.05];
  moveBorder(b, c, 0.02);
  assert.deepStrictEqual(round(nodes), [0.85, 0.07, 0.03, 0.05]);
});

test("a tile that is already tiny does not turn a resize around", () => {
  const tree = new Tree();
  const row = tree.createNode(null, NODE_TYPES.CON, "row", LAYOUT_TYPES.HSPLIT);
  const nodes = ["a", "b", "c", "d"].map((id) => tree.insertWindow(row, id));
  const [a, b, c] = nodes;
  const set = (...shares) => nodes.forEach((n, i) => { n.percent = shares[i]; });

  // What remains after growing b while a big window was minimized
  set(0.75, 0.225, 0.0125, 0.0125);
  resizeTilingNode(a, 0.05);
  assert.deepStrictEqual(round(nodes), [0.8, 0.175, 0.013, 0.013]);

  set(0.5, 0.35, 0.025, 0.125);
  moveBorder(b, c, 0.01); // c has nothing left to give
  assert.deepStrictEqual(round(nodes), [0.5, 0.35, 0.025, 0.125]);
});
