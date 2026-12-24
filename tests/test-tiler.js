import test from "node:test";
import assert from "node:assert";
import { Tree, NODE_TYPES, LAYOUT_TYPES } from "../extension/src/tree.js";
import {
  computeLayout,
  resolveWorkspaceIndex,
  isWindowTileable,
  isPictureInPictureWindow,
  isPictureInPicturePinCandidate,
} from "../extension/src/tiler.js";

test("computeLayout splits workArea with 4px gaps correctly", () => {
  const tree = new Tree();
  const root = tree.createNode(null, NODE_TYPES.CON, "root", LAYOUT_TYPES.HSPLIT);
  const left = tree.createNode(root, NODE_TYPES.WINDOW, "win1");
  const right = tree.createNode(root, NODE_TYPES.WINDOW, "win2");
  left.percent = 0.5;
  right.percent = 0.5;

  const workArea = { x: 0, y: 0, width: 1000, height: 800 };
  const rects = computeLayout(root, workArea, 4);

  assert.ok(rects["win1"].width > 0);
  assert.ok(rects["win2"].x > rects["win1"].x + rects["win1"].width);
  assert.strictEqual(rects["win1"].height, rects["win2"].height);

  // Exact gap verification
  assert.strictEqual(rects["win1"].x, 4);
  assert.strictEqual(rects["win1"].y, 4);
  assert.strictEqual(rects["win2"].x - (rects["win1"].x + rects["win1"].width), 4);
  assert.strictEqual(workArea.width - (rects["win2"].x + rects["win2"].width), 4);
});

test("computeLayout with single window occupies full work area minus outer gaps", () => {
  const tree = new Tree();
  const root = tree.createNode(null, NODE_TYPES.CON, "root", LAYOUT_TYPES.HSPLIT);
  const win = tree.createNode(root, NODE_TYPES.WINDOW, "solo");
  win.percent = 1.0;

  const workArea = { x: 100, y: 50, width: 1920, height: 1080 };
  const rects = computeLayout(root, workArea, 4);

  assert.deepStrictEqual(rects["solo"], {
    x: 104,
    y: 54,
    width: 1912,
    height: 1072,
  });
});

test("computeLayout supports nested containers (HSPLIT and VSPLIT)", () => {
  const tree = new Tree();
  const root = tree.createNode(null, NODE_TYPES.CON, "root", LAYOUT_TYPES.HSPLIT);
  const left = tree.createNode(root, NODE_TYPES.WINDOW, "leftWin");
  const rightCon = tree.createNode(root, NODE_TYPES.CON, "rightCon", LAYOUT_TYPES.VSPLIT);
  const topWin = tree.createNode(rightCon, NODE_TYPES.WINDOW, "topWin");
  const bottomWin = tree.createNode(rightCon, NODE_TYPES.WINDOW, "bottomWin");

  left.percent = 0.5;
  rightCon.percent = 0.5;
  topWin.percent = 0.5;
  bottomWin.percent = 0.5;

  const workArea = { x: 0, y: 0, width: 1000, height: 800 };
  const rects = computeLayout(root, workArea, 4);

  assert.ok(rects["leftWin"]);
  assert.ok(rects["topWin"]);
  assert.ok(rects["bottomWin"]);

  // topWin and bottomWin should share the same x-coordinate and width
  assert.strictEqual(rects["topWin"].x, rects["bottomWin"].x);
  assert.strictEqual(rects["topWin"].width, rects["bottomWin"].width);
  // bottomWin should be below topWin with 4px gap
  assert.strictEqual(rects["bottomWin"].y - (rects["topWin"].y + rects["topWin"].height), 4);
});

test("resolveWorkspaceIndex falls back to active workspace if window workspace is null", () => {
  const mockDisplay = {
    get_workspace_manager: () => ({
      get_active_workspace_index: () => 3,
    }),
  };

  const winWithWs = {
    get_workspace: () => ({
      index: () => 1,
    }),
  };

  const winNullWs = {
    get_workspace: () => null,
  };

  assert.strictEqual(resolveWorkspaceIndex(winWithWs, mockDisplay), 1);
  assert.strictEqual(resolveWorkspaceIndex(winNullWs, mockDisplay), 3);
});

test("isWindowTileable filters out dialogs and transients", () => {
  const normalWin = {
    is_override_redirect: () => false,
    window_type: 0, // Meta.WindowType.NORMAL
    get_transient_for: () => null,
  };

  const gjsNormalWin = {
    is_override_redirect: () => false,
    get_window_type: () => 0,
    window_type: () => 0,
    get_transient_for: () => null,
  };

  const dialogWin = {
    is_override_redirect: () => false,
    get_window_type: () => 1,
    get_transient_for: () => null,
  };

  const transientWin = {
    is_override_redirect: () => false,
    get_window_type: () => 0,
    get_transient_for: () => ({}),
  };

  assert.strictEqual(isWindowTileable(normalWin), true);
  assert.strictEqual(isWindowTileable(gjsNormalWin), true);
  assert.strictEqual(isWindowTileable(dialogWin), false);
  assert.strictEqual(isWindowTileable(transientWin), false);
});

test("isPictureInPictureWindow detects PiP windows and excludes them from tiling", () => {
  const chromePip = {
    is_override_redirect: () => false,
    get_window_type: () => 0,
    get_transient_for: () => null,
    get_title: () => "Picture in picture",
  };

  const firefoxPip = {
    is_override_redirect: () => false,
    get_window_type: () => 0,
    get_transient_for: () => null,
    get_title: () => "Picture-in-Picture",
  };

  const rolePip = {
    is_override_redirect: () => false,
    get_window_type: () => 0,
    get_transient_for: () => null,
    get_title: () => "Video Stream",
    get_role: () => "PictureInPicture",
  };

  const pipAble = {
    is_override_redirect: () => false,
    get_window_type: () => 0,
    get_transient_for: () => null,
    is_above: () => true,
    is_on_all_workspaces: () => true,
    _isPipAble: true,
  };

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

  assert.strictEqual(isPictureInPictureWindow(chromePip), true);
  assert.strictEqual(isPictureInPictureWindow(firefoxPip), true);
  assert.strictEqual(isPictureInPictureWindow(rolePip), true);
  assert.strictEqual(isPictureInPictureWindow(pipAble), true);
  assert.strictEqual(isPictureInPictureWindow(youtubeTab), false);

  assert.strictEqual(isWindowTileable(chromePip), false);
  assert.strictEqual(isWindowTileable(firefoxPip), false);
  assert.strictEqual(isWindowTileable(rolePip), false);
  assert.strictEqual(isWindowTileable(pipAble), false);
  assert.strictEqual(isWindowTileable(youtubeTab), true);
});

test("isPictureInPicturePinCandidate requires exact normalized title or role", () => {
  const makeWindow = (title, extra = {}) => ({
    get_title: () => title,
    ...extra,
  });
  const chromePip = makeWindow(" Picture   in picture ");
  const firefoxPip = makeWindow("Picture-in-Picture");
  const rolePip = makeWindow("Video Stream", { get_role: () => " PictureInPicture " });
  const noTitle = makeWindow(null);
  const pipArticle = makeWindow("Picture in picture: browser support and controls");
  const browserSuffixedPip = makeWindow("Picture in picture - Google Chrome");
  const barePip = makeWindow("PiP");
  const geometryAndFlagsOnly = makeWindow("Calculator", {
    is_above: () => true,
    get_frame_rect: () => ({ width: 320, height: 180 }),
    _isPipAble: true,
  });

  assert.strictEqual(isPictureInPicturePinCandidate(chromePip), true);
  assert.strictEqual(isPictureInPicturePinCandidate(firefoxPip), true);
  assert.strictEqual(isPictureInPicturePinCandidate(rolePip), true);
  assert.strictEqual(isPictureInPicturePinCandidate(noTitle), false);
  assert.strictEqual(isPictureInPicturePinCandidate(pipArticle), false);
  assert.strictEqual(isPictureInPicturePinCandidate(browserSuffixedPip), false);
  assert.strictEqual(isPictureInPicturePinCandidate(barePip), false);
  assert.strictEqual(isPictureInPicturePinCandidate(geometryAndFlagsOnly), false);
});

test("computeLayout gives the room of minimized windows to the others", () => {
  const tree = new Tree();
  const row = tree.createNode(null, NODE_TYPES.CON, "row", LAYOUT_TYPES.HSPLIT);
  const [a, b, c] = ["a", "b", "c"].map((id) => tree.insertWindow(row, id));
  b.window = { minimized: true };
  const widths = () => Object.values(computeLayout(row, { x: 0, y: 0, width: 900, height: 600 }, 0)).map((r) => r.width);

  assert.deepStrictEqual(widths(), [450, 450]);
  b.window = { minimized: false };
  assert.deepStrictEqual(widths(), [300, 300, 300]);
  for (const node of [a, b, c]) node.window = { minimized: true };
  assert.deepStrictEqual(widths(), []);
});

test("monitor-imposed stickiness does not hide windows on a shared monitor", () => {
  const makeWindow = (overrides = {}) => ({
    is_override_redirect: () => false,
    get_window_type: () => 0,
    get_transient_for: () => null,
    get_title: () => "Editor",
    is_above: () => false,
    is_on_all_workspaces: () => true,
    is_always_on_all_workspaces: () => false,
    is_skip_taskbar: () => false,
    get_frame_rect: () => ({ width: 800, height: 600 }),
    ...overrides,
  });

  const normal = makeWindow();
  const calculator = makeWindow({
    get_title: () => "Calculator",
    is_above: () => true,
    get_frame_rect: () => ({ width: 320, height: 180 }),
  });
  const alwaysSticky = makeWindow({ is_always_on_all_workspaces: () => true });
  const titlePip = makeWindow({ get_title: () => "Picture-in-Picture" });
  const rolePip = makeWindow({ get_title: () => "Video", get_role: () => "PictureInPicture" });
  const transient = makeWindow({ get_transient_for: () => ({}) });
  const skipTaskbar = makeWindow({ is_skip_taskbar: () => true });

  assert.strictEqual(isWindowTileable(normal), false);
  assert.strictEqual(isWindowTileable(normal, true), true);
  assert.strictEqual(isPictureInPictureWindow(calculator), true);
  assert.strictEqual(isPictureInPictureWindow(calculator, true), false);
  assert.strictEqual(isWindowTileable(calculator), false);
  assert.strictEqual(isWindowTileable(calculator, true), true);
  for (const excluded of [alwaysSticky, titlePip, rolePip, transient, skipTaskbar]) {
    assert.strictEqual(isWindowTileable(excluded, false), false);
    assert.strictEqual(isWindowTileable(excluded, true), false);
  }
});

test("a page that mentions picture in picture is an ordinary window", () => {
  for (const title of [
    "How to use Picture in Picture - Google Chrome",
    "Picture-in-Picture API - MDN — Mozilla Firefox",
    "Picture in picture - Google Search - Google Chrome",
  ]) {
    assert.strictEqual(isPictureInPictureWindow({ get_title: () => title }), false, title);
  }
  for (const title of ["Picture in picture", "Picture-in-Picture", "Meeting - PiP", "PiP"]) {
    assert.strictEqual(isPictureInPictureWindow({ get_title: () => title }), true, title);
  }
});
