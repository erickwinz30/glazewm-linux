import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import vm from "node:vm";
import {
  isPictureInPicturePinCandidate,
  isPictureInPictureWindow,
  isWindowTileable,
  resolveMonitorForWindow,
} from "../extension/src/tiler.js";

const extensionSource = fs.readFileSync(new URL("../extension/extension.js", import.meta.url), "utf8")
  .replace(/^import[\s\S]*?;\s*/gm, "")
  .replace("export default class GlazeWMExtension", "class GlazeWMExtension")
  + "\nglobalThis.GlazeWMExtension = GlazeWMExtension;";

class SignalSource {
  constructor() {
    this.nextSignalId = 1;
    this.listeners = new Map();
  }

  connect(name, callback) {
    const id = this.nextSignalId++;
    this.listeners.set(id, { name, callback });
    return id;
  }

  disconnect(id) {
    this.listeners.delete(id);
  }

  emit(name, ...args) {
    for (const { name: signalName, callback } of [...this.listeners.values()]) {
      if (signalName === name) callback(this, ...args);
    }
  }

  listenerCount(name) {
    return [...this.listeners.values()].filter((listener) => listener.name === name).length;
  }
}

class FakeActor extends SignalSource {
  constructor(metaWindow, mapped) {
    super();
    this.meta_window = metaWindow;
    this.mapped = mapped;
  }

  is_mapped() {
    return this.mapped;
  }
}

class FakeWindow extends SignalSource {
  constructor(options) {
    super();
    const { id, title, above = false, sticky = false, monitor = 0, minimized = false, elsewhere = false, skipTaskbar = false, focusable = true } = options;
    this.id = String(id);
    this.title = title;
    this.clientType = Object.hasOwn(options, "clientType") ? options.clientType : 0;
    this.above = above;
    this.onAllWorkspaces = sticky;
    this.monitor = monitor;
    this.minimized = minimized;
    this.elsewhere = elsewhere;
    this.skipTaskbar = skipTaskbar;
    this.focusable = focusable;
    this.makeAboveCalls = 0;
    this.stickCalls = 0;
    this.actor = null;
    this.frameRect = options.frameRect ?? { width: 320, height: 180 };
  }

  get_id() { return this.id; }
  get_title() { return this.title; }
  get_client_type() { return this.clientType; }
  get_window_type() { return 0; }
  get_transient_for() { return null; }
  get_role() { return null; }
  get_compositor_private() { return this.actor; }
  get_frame_rect() { return this.frameRect; }
  get_workspace() { return { index: () => 0 }; }
  get_monitor() { return this.monitor; }
  is_alive() { return true; }
  is_override_redirect() { return false; }
  is_above() { return this.above; }
  is_on_all_workspaces() { return this.onAllWorkspaces; }
  located_on_workspace() { return !this.elsewhere; }
  showing_on_its_workspace() { return !this.minimized; }
  make_above() { this.makeAboveCalls++; this.above = true; }
  stick() { this.stickCalls++; this.onAllWorkspaces = true; }
}

class FakeTree {
  constructor() {
    this.root = { type: "root", id: "root", children: [] };
  }

  createNode(parent, type, id, layout) {
    const node = { parent, type, id, layout, children: [] };
    parent.children.push(node);
    return node;
  }

  findNode() { return null; }
  getWindows() { return []; }
  findNodeByWindowId() { return null; }
  removeNode() {}
  insertWindow(parent, id) {
    const node = this.createNode(parent, "window", id);
    return node;
  }
  swapNodes() {}
}

class FakeGLib {
  constructor() {
    this.PRIORITY_DEFAULT = 0;
    this.SOURCE_REMOVE = 0;
    this.nextSourceId = 1;
    this.sources = new Map();
  }

  idle_add(_priority, callback) {
    const id = this.nextSourceId++;
    this.sources.set(id, callback);
    return id;
  }

  source_remove(id) {
    this.sources.delete(id);
  }

  runAll() {
    while (this.sources.size > 0) {
      const [id, callback] = this.sources.entries().next().value;
      this.sources.delete(id);
      callback();
    }
  }
}

class FakeInjectionManager {
  constructor() {
    this.overrides = [];
  }

  overrideMethod(prototype, name, createOverride) {
    const original = prototype[name];
    const override = createOverride(original);
    prototype[name] = override;
    this.overrides.push({ prototype, name, original, override });
  }

  clear() {
    for (const { prototype, name, original, override } of this.overrides.reverse()) {
      if (prototype[name] === override) prototype[name] = original;
    }
    this.overrides = [];
  }
}

function makeHarness(windows = [], { sharing = false, primaryMonitor = 0, computeLayout = () => ({}) } = {}) {
  const glib = new FakeGLib();
  const metaPrefs = { sharing };
  const actors = windows.map(({ window, mapped }) => {
    const actor = new FakeActor(window, mapped);
    window.actor = actor;
    return actor;
  });
  const workspaceManager = new SignalSource();
  workspaceManager.get_active_workspace_index = () => 0;
  workspaceManager.get_n_workspaces = () => 1;
  workspaceManager.get_workspace_by_index = () => ({
    index: () => 0,
    get_work_area_for_monitor: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
  });
  const display = new SignalSource();
  display.get_workspace_manager = () => workspaceManager;
  display.get_tab_list = () => [];
  display.is_grabbed = () => false;
  display.get_last_user_time = () => 0;
  display.get_n_monitors = () => 1;
  display.get_primary_monitor = () => primaryMonitor;
  display.focus_window = null;

  const settings = new SignalSource();
  settings.get_boolean = () => true;
  settings.get_uint = () => 4;
  settings.set_boolean = () => {};

  const main = {
    layoutManager: Object.assign(new SignalSource(), {
      monitors: [{ index: 0, x: 0, y: 0, width: 1920, height: 1080 }],
      primaryMonitor: { index: 0, x: 0, y: 0, width: 1920, height: 1080 },
      getWorkAreaForMonitor: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    }),
    wm: new SignalSource(),
    overview: Object.assign(new SignalSource(), {}),
  };
  const globalObject = {
    display,
    window_manager: new SignalSource(),
    getWindowActorsCalls: 0,
    get_window_actors() {
      this.getWindowActorsCalls++;
      return actors;
    },
    get_current_time: () => 0,
  };
  const meta = {
    WindowClientType: { WAYLAND: 0 },
    TabList: { NORMAL: 0, DOCKS: 1, NORMAL_ALL: 3 },
    KeyBindingFlags: { IGNORE_AUTOREPEAT: 4 },
    MaximizeFlags: { BOTH: 4 },
    prefs_get_workspaces_only_on_primary: () => metaPrefs.sharing,
    Workspace: class {
      constructor() {
        this.active = false;
        this.activateCalls = [];
        this.focusCalls = [];
      }
      activate(timestamp) { this.activateCalls.push(timestamp); }
      activate_with_focus(window, timestamp) { this.focusCalls.push([window, timestamp]); }
    },
  };
  const originalActivate = meta.Workspace.prototype.activate;
  const context = {
    Extension: class {
      getSettings() { return settings; }
    },
    InjectionManager: FakeInjectionManager,
    Main: main,
    Meta: meta,
    Shell: { ActionMode: { NORMAL: 1, OVERVIEW: 2 } },
    GLib: glib,
    Tree: FakeTree,
    NODE_TYPES: { CON: "con", WORKSPACE: "workspace", MONITOR: "monitor", WINDOW: "window" },
    LAYOUT_TYPES: { HSPLIT: "hsplit", VSPLIT: "vsplit" },
    resizeTilingNode() {},
    findContainerToResize() { return null; },
    computeLayout,
    resolveMonitorForWindow,
    resolveWorkspaceIndex() { return 0; },
    isPictureInPicturePinCandidate,
    isWindowTileable,
    isPictureInPictureWindow,
    updateWindowOpacity() {},
    resetWindowOpacity() {},
    KeybindingManager: class {
      enable() {}
      disable() {}
    },
    global: globalObject,
  };
  vm.runInNewContext(extensionSource, context);
  const extension = new context.GlazeWMExtension();
  extension.enable();
  return { extension, actors, display, global: globalObject, glib, metaPrefs, meta, originalActivate };
}

function makePip(id, title = "Picture in picture", flags = {}) {
  return new FakeWindow({ id, title, ...flags });
}

test("extension.js exports default Extension subclass", () => {
  const content = extensionSource;
  assert.ok(content.includes("class GlazeWMExtension extends Extension"));
  assert.ok(content.includes("enable()"));
  assert.ok(content.includes("disable()"));
  assert.ok(content.includes("monitors-changed"));
  assert.ok(content.includes("notify::focus-window"));
  assert.ok(content.includes("this._signals = []"));
  assert.ok(content.includes("this._trackedWindows = new Map()"));
  assert.ok(content.includes("_trackWindow(metaWindow)"));
  assert.ok(content.includes("resetWindowOpacity"));
});

test("mapped native Wayland PiP gets only missing flags once", () => {
  for (const above of [false, true]) {
    for (const sticky of [false, true]) {
      const window = makePip(`${above}-${sticky}`, "Picture-in-Picture", { above, sticky });
      const { actors, extension, glib } = makeHarness([{ window, mapped: true }]);

      assert.strictEqual(window.listenerCount("notify::title"), 1);
      assert.strictEqual(actors[0].listenerCount("notify::mapped"), 1);
      glib.runAll();

      assert.strictEqual(window.makeAboveCalls, above ? 0 : 1);
      assert.strictEqual(window.stickCalls, sticky ? 0 : 1);
      assert.strictEqual(extension._floatingWindowIds.has(window.id), true);
    }
  }
});

test("XWayland Ask and unknown clients never register or pin", () => {
  for (const clientType of [1, undefined]) {
    for (const above of [false, true]) {
      for (const sticky of [false, true]) {
        const window = makePip(`${clientType}-${above}-${sticky}`, "Picture in picture", {
          clientType,
          above,
          sticky,
        });
        const { actors, extension, glib } = makeHarness([{ window, mapped: true }]);

        glib.runAll();
        assert.strictEqual(window.listenerCount("notify::title"), 0);
        assert.strictEqual(actors[0].listenerCount("notify::mapped"), 0);
        assert.strictEqual(window.makeAboveCalls, 0);
        assert.strictEqual(window.stickCalls, 0);
        assert.strictEqual(extension._floatingWindowIds.has(window.id), false);
      }
    }
  }
});

test("startup, map and duplicate title notifications coalesce per window", () => {
  const window = makePip("late-title", "Loading page");
  const { actors, extension, global, glib } = makeHarness([{ window, mapped: true }]);
  const actor = actors[0];
  const initialPending = glib.sources.size;

  window.title = "Picture in picture";
  window.emit("notify::title");
  window.emit("notify::title");
  actor.emit("notify::mapped");
  global.window_manager.emit("map", actor);

  assert.strictEqual(window.listenerCount("notify::title"), 2); // one for pinning, one for tiling
  assert.strictEqual(actor.listenerCount("notify::mapped"), 1);
  assert.strictEqual(glib.sources.size, initialPending + 1);
  glib.runAll();
  assert.strictEqual(window.makeAboveCalls, 1);
  assert.strictEqual(window.stickCalls, 1);
  assert.strictEqual(extension._floatingWindowIds.has(window.id), true);
});

test("a new window is watched and tracked at map, when its title and type are known", () => {
  const { actors, display, global, glib } = makeHarness();
  const window = makePip("created-window", "");
  const actor = new FakeActor(window, true);
  window.actor = actor;
  actors.push(actor);
  display.emit("window-created", window); // looks like an ordinary window until map
  glib.runAll();

  assert.strictEqual(window.listeners.size, 0);
  assert.strictEqual(actor.listenerCount("notify::mapped"), 0);

  window.title = "Picture in picture";
  global.window_manager.emit("map", actor);
  assert.strictEqual(window.listenerCount("notify::title"), 1);
  assert.strictEqual(actor.listenerCount("notify::mapped"), 1);
  glib.runAll();
  assert.strictEqual(window.makeAboveCalls, 1);
  assert.strictEqual(window.stickCalls, 1);
});

test("map watches only its actor without enumerating all window actors", () => {
  const firstWindow = makePip("map-first", "Loading page");
  const secondWindow = makePip("map-second", "Loading page");
  const { actors, global, glib } = makeHarness([
    { window: firstWindow, mapped: true },
    { window: secondWindow, mapped: true },
  ]);
  const enumerationCount = global.getWindowActorsCalls;
  const thirdWindow = makePip("map-third", "Loading page");
  const thirdActor = new FakeActor(thirdWindow, true);
  thirdWindow.actor = thirdActor;
  actors.push(thirdActor);

  global.window_manager.emit("map", thirdActor);

  assert.strictEqual(global.getWindowActorsCalls, enumerationCount);
  assert.strictEqual(firstWindow.listenerCount("notify::title"), 2);
  assert.strictEqual(secondWindow.listenerCount("notify::title"), 2);
  assert.strictEqual(thirdWindow.listenerCount("notify::title"), 2);
  assert.strictEqual(glib.sources.size, 1);
});

test("late XWayland title and flag changes still exclude windows from tiling without pinning", () => {
  const { actors, extension, global, glib } = makeHarness();
  const titleWindow = new FakeWindow({ id: "xwayland-title", title: "Browser tab", clientType: 1 });
  const titleActor = new FakeActor(titleWindow, true);
  titleWindow.actor = titleActor;
  actors.push(titleActor);
  global.window_manager.emit("map", titleActor);
  titleWindow.title = "Picture in picture";
  titleWindow.emit("notify::title");
  glib.runAll();

  const flagWindow = new FakeWindow({ id: "xwayland-flags", title: "Browser tab", clientType: 1 });
  const flagActor = new FakeActor(flagWindow, true);
  flagWindow.actor = flagActor;
  actors.push(flagActor);
  global.window_manager.emit("map", flagActor);
  flagWindow.above = true;
  flagWindow.emit("notify::above");
  flagWindow.onAllWorkspaces = true;
  flagWindow.emit("notify::on-all-workspaces");

  assert.strictEqual(isWindowTileable(titleWindow), false);
  assert.strictEqual(isWindowTileable(flagWindow), false);
  assert.strictEqual(extension._floatingWindowIds.has(titleWindow.id), true);
  assert.strictEqual(extension._floatingWindowIds.has(flagWindow.id), true);
  assert.strictEqual(titleWindow.makeAboveCalls, 0);
  assert.strictEqual(titleWindow.stickCalls, 0);
  assert.strictEqual(flagWindow.makeAboveCalls, 0);
  assert.strictEqual(flagWindow.stickCalls, 0);
});

test("late above on a shared monitor window does not make it PiP", () => {
  const cases = [
    { sharing: true, primaryMonitor: 0, monitor: 1, shared: true },
    { sharing: true, primaryMonitor: 1, monitor: 0, shared: true },
    { sharing: true, primaryMonitor: 0, monitor: 0, shared: false },
    { sharing: true, primaryMonitor: 1, monitor: 1, shared: false },
    { sharing: false, primaryMonitor: 0, monitor: 1, shared: false },
  ];
  for (const { sharing, primaryMonitor, monitor, shared } of cases) {
    const window = new FakeWindow({
      id: `late-above-${primaryMonitor}-${monitor}-${sharing}`,
      title: "Calculator",
      monitor,
    });
    const harness = makeHarness([], { primaryMonitor });
    const actor = new FakeActor(window, true);
    window.actor = actor;
    harness.actors.push(actor);
    harness.global.window_manager.emit("map", actor);
    harness.glib.runAll();

    window.onAllWorkspaces = true;
    harness.metaPrefs.sharing = sharing;
    window.above = true;
    window.emit("notify::above");

    assert.strictEqual(
      harness.extension._floatingWindowIds.has(window.id),
      !shared,
      JSON.stringify({ sharing, primaryMonitor, monitor })
    );
  }
});

test("a window still pinned when it returns from a shared monitor gives up its tile", () => {
  const window = new FakeWindow({ id: "returning-pin", title: "Editor", sticky: true, monitor: 1, frameRect: { width: 800, height: 600 } });
  const { extension, display } = makeHarness([{ window, mapped: true }], { sharing: true });
  const node = useTiledTree(extension, window);
  window.monitor = 0;
  display.emit("window-entered-monitor", 0, window); // the only signal: its sticky bit does not change
  assert.strictEqual(node.parent, null);
});

test("unmapped startup actor pins after mapped notification alone", () => {
  const window = makePip("inactive-workspace");
  const { actors, glib } = makeHarness([{ window, mapped: false }]);
  const actor = actors[0];

  assert.strictEqual(window.listenerCount("notify::title"), 1);
  assert.strictEqual(actor.listenerCount("notify::mapped"), 1);
  glib.runAll();
  assert.strictEqual(window.makeAboveCalls, 0);
  assert.strictEqual(window.stickCalls, 0);

  actor.mapped = true;
  actor.emit("notify::mapped");
  glib.runAll();
  assert.strictEqual(window.makeAboveCalls, 1);
  assert.strictEqual(window.stickCalls, 1);
});

test("actor unmapped before idle waits for mapped notification alone", () => {
  const window = makePip("unmap-before-idle");
  const { actors, glib } = makeHarness([{ window, mapped: true }]);
  const actor = actors[0];
  actor.mapped = false;
  glib.runAll();

  assert.strictEqual(window.makeAboveCalls, 0);
  assert.strictEqual(window.stickCalls, 0);
  actor.mapped = true;
  actor.emit("notify::mapped");
  glib.runAll();
  assert.strictEqual(window.makeAboveCalls, 1);
  assert.strictEqual(window.stickCalls, 1);
});

test("idle retries with current compositor actor after actor replacement", () => {
  const window = makePip("actor-replaced");
  const { actors, glib } = makeHarness([{ window, mapped: true }]);
  const currentActor = new FakeActor(window, true);
  window.actor = currentActor;
  actors.push(currentActor);

  glib.runAll();

  assert.strictEqual(window.makeAboveCalls, 1);
  assert.strictEqual(window.stickCalls, 1);
  assert.strictEqual(currentActor.listenerCount("notify::mapped"), 1);
});

test("window unmanaging before idle cancels pending pin and listeners", () => {
  const window = makePip("closed-before-idle");
  const { actors, glib } = makeHarness([{ window, mapped: true }]);
  window.emit("unmanaging");
  glib.runAll();

  assert.strictEqual(window.makeAboveCalls, 0);
  assert.strictEqual(window.stickCalls, 0);
  assert.strictEqual(window.listenerCount("notify::title"), 0);
  assert.strictEqual(actors[0].listenerCount("notify::mapped"), 0);
});

test("disable before idle cancels pending pin and disconnects listeners", () => {
  const window = makePip("disable-before-idle");
  const { actors, extension, glib } = makeHarness([{ window, mapped: true }]);
  extension.disable();
  glib.runAll();

  assert.strictEqual(window.makeAboveCalls, 0);
  assert.strictEqual(window.stickCalls, 0);
  assert.strictEqual(window.listenerCount("notify::title"), 0);
  assert.strictEqual(actors[0].listenerCount("notify::mapped"), 0);
  assert.strictEqual(extension._pipWindows, null);
});

test("unmanaging releases PiP-owned floating IDs and preserves existing ones", () => {
  const owned = makePip("owned");
  const existing = makePip("existing");
  const { extension, glib } = makeHarness([
    { window: owned, mapped: true },
    { window: existing, mapped: true },
  ]);
  extension._floatingWindowIds.add(existing.id);
  glib.runAll();
  assert.strictEqual(extension._floatingWindowIds.has(owned.id), true);
  assert.strictEqual(extension._floatingWindowIds.has(existing.id), true);

  owned.emit("unmanaging");
  existing.emit("unmanaging");
  assert.strictEqual(extension._floatingWindowIds.has(owned.id), false);
  assert.strictEqual(extension._floatingWindowIds.has(existing.id), true);
  assert.strictEqual(extension._pipWindows.size, 0);
});

test("disable drops every window listener once and keeps the layout for the next enable", () => {
  const window = makePip("kept", "Editor");
  const { extension } = makeHarness([{ window, mapped: true }]);
  extension._floatingWindowIds.add(window.id);
  const tree = extension._tree;
  const ids = [];
  const disconnect = window.disconnect.bind(window);
  window.disconnect = (id) => { ids.push(id); disconnect(id); };

  extension.disable();
  assert.strictEqual(window.listeners.size, 0);
  assert.strictEqual(new Set(ids).size, ids.length);

  extension.enable();
  assert.strictEqual(extension._tree, tree);
  assert.strictEqual(extension._floatingWindowIds.has(window.id), true);
});

test("closing a window the user floated forgets it", () => {
  const window = makePip("floated", "Editor");
  const { extension } = makeHarness([{ window, mapped: true }]);
  extension._floatingWindowIds.add(window.id);
  window.emit("unmanaged");
  assert.strictEqual(extension._floatingWindowIds.size, 0);
});

function makeMaximizeWindow(id, { legacy, maxH = false, maxV = false, isMaximized } = {}) {
  const window = new FakeWindow({ id, title: "Max", frameRect: { width: 360, height: 240 } });
  window.maximized_horizontally = maxH;
  window.maximized_vertically = maxV;
  window.unmaximizeCalls = [];
  window.placements = [];
  window.moveCalls = [];
  if (!legacy) window.is_maximized = isMaximized ?? (() => window.maximized_horizontally && window.maximized_vertically);
  window.unmaximize = (...args) => {
    window.unmaximizeCalls.push(args);
    if (legacy && (args.length !== 1 || args[0] !== 4)) throw new TypeError("legacy unmaximize needs directions");
    if (!legacy && args.length !== 0) throw new TypeError("modern unmaximize takes no arguments");
  };
  window.move_resize_frame = (...args) => { window.placements.push(args); };
  window.move_frame = (...args) => { window.moveCalls.push(args); };
  return window;
}

function useTiledTree(extension, window) {
  const winId = String(window.get_id());
  const winNode = {
    type: "window", id: winId, window, tiled: false, parent: null, children: [],
    isShown: () => true,
  };
  const monNode = {
    type: "monitor", id: "mon-0", children: [winNode],
    contains: (node) => node === winNode,
  };
  winNode.parent = monNode;
  const wsNode = { type: "workspace", id: "ws-0", children: [monNode] };
  extension._tree = {
    root: { type: "root", children: [wsNode] },
    findNode(fn) { return fn(wsNode) ? wsNode : null; },
    findNodeByWindowId(id) { return id === winId ? winNode : null; },
    getWindows() { return [winNode]; },
    removeNode(node) { node.parent = null; },
    insertWindow() { throw new Error("unexpected insert"); },
    createNode() { throw new Error("unexpected create"); },
  };
  return winNode;
}

test("tiling uses the version-appropriate unmaximize for either maximized axis", () => {
  for (const legacy of [true, false]) {
    for (const [maxH, maxV] of [[true, false], [false, true], [true, true]]) {
      const window = makeMaximizeWindow(`tile-${legacy}-${maxH}-${maxV}`, { legacy, maxH, maxV });
      const harness = makeHarness([{ window, mapped: true }], {
        computeLayout: () => ({ [window.id]: { x: 4, y: 36, width: 800, height: 600 } }),
      });
      const winNode = useTiledTree(harness.extension, window);

      harness.extension._tileWorkspace(0);

      assert.deepStrictEqual(window.unmaximizeCalls, [legacy ? [4] : []], JSON.stringify({ legacy, maxH, maxV }));
      assert.deepStrictEqual(window.placements, [[true, 4, 36, 800, 600]]);
      assert.strictEqual(winNode.tiled, true);
      assert.strictEqual(harness.extension._unmaximizing.has(window.id), true);

      window.emit("position-changed");
      assert.strictEqual(harness.extension._unmaximizing.has(window.id), false);

      window.maximized_horizontally = true;
      window.maximized_vertically = true;
      harness.extension._tileWorkspace(0);
      assert.strictEqual(window.unmaximizeCalls.length, 1);
      assert.strictEqual(window.placements.length, 1);
    }
  }
});

test("tiling leaves unmaximized and later user-maximized tiles alone", () => {
  for (const legacy of [true, false]) {
    const plain = makeMaximizeWindow(`plain-${legacy}`, { legacy });
    const plainHarness = makeHarness([{ window: plain, mapped: true }], {
      computeLayout: () => ({ [plain.id]: { x: 4, y: 36, width: 800, height: 600 } }),
    });
    useTiledTree(plainHarness.extension, plain);
    plainHarness.extension._tileWorkspace(0);

    assert.deepStrictEqual(plain.unmaximizeCalls, []);
    assert.deepStrictEqual(plain.placements, [[true, 4, 36, 800, 600]]);
    assert.strictEqual(plainHarness.extension._unmaximizing.has(plain.id), false);

    const later = makeMaximizeWindow(`later-${legacy}`, { legacy });
    const laterHarness = makeHarness([{ window: later, mapped: true }], {
      computeLayout: () => ({ [later.id]: { x: 4, y: 36, width: 800, height: 600 } }),
    });
    const node = useTiledTree(laterHarness.extension, later);
    laterHarness.extension._tileWorkspace(0);
    later.maximized_horizontally = true;
    later.maximized_vertically = true;
    laterHarness.extension._tileWorkspace(0);

    assert.deepStrictEqual(later.unmaximizeCalls, []);
    assert.strictEqual(later.placements.length, 1);
    assert.strictEqual(node.tiled, true);
  }
});

test("floating unmaximizes only a fully maximized window with the right signature", () => {
  const cases = [
    { legacy: true, maxH: true, maxV: true, isMaximized: undefined, want: [[4]] },
    { legacy: false, maxH: true, maxV: true, isMaximized: undefined, want: [[]] },
    { legacy: true, maxH: true, maxV: false, isMaximized: undefined, want: [] },
    { legacy: false, maxH: true, maxV: false, isMaximized: () => true, want: [] },
  ];
  for (const { legacy, maxH, maxV, isMaximized, want } of cases) {
    const window = makeMaximizeWindow(`float-${legacy}-${maxH}-${maxV}`, { legacy, maxH, maxV, isMaximized });
    const { extension, display } = makeHarness([{ window, mapped: true }]);
    extension._tree.findNodeByWindowId = (id) => (id === window.id ? { type: "window", id } : null);
    display.focus_window = window;

    extension._toggleFloatingFocused();

    assert.deepStrictEqual(window.unmaximizeCalls, want, JSON.stringify({ legacy, maxH, maxV }));
    assert.deepStrictEqual(window.moveCalls, [[true, 410, 165]]);
    assert.deepStrictEqual(window.placements, [[true, 410, 165, 1100, 750]]);
    assert.strictEqual(extension._floatingWindowIds.has(window.id), true);
  }
});

function workspaceHarness({ active = false } = {}) {
  const harness = makeHarness();
  const workspace = new harness.meta.Workspace();
  workspace.active = active;
  const setWindows = (windows) => {
    harness.display.get_tab_list = (tabList, ws) => {
      assert.strictEqual(ws, workspace);
      const { NORMAL_ALL, DOCKS } = harness.meta.TabList;
      return windows.filter((w) => tabList === NORMAL_ALL || (w.focusable && w.skipTaskbar === (tabList === DOCKS)));
    };
  };
  return { ...harness, workspace, setWindows };
}

test("workspace activation focuses the last used normal window instead of a PiP", () => {
  const { workspace, setWindows } = workspaceHarness();
  const pip = makePip("focus-pip");
  const first = new FakeWindow({ id: "first", title: "A" });
  const second = new FakeWindow({ id: "second", title: "B" });
  setWindows([pip, first, second]);

  workspace.activate(42);

  assert.deepStrictEqual(workspace.activateCalls, []);
  assert.deepStrictEqual(workspace.focusCalls, [[first, 42]]);
});

test("workspace activation leaves GNOME to choose when active, without a PiP or only a PiP", () => {
  const cases = [
    { active: true, windows: () => [makePip("active-pip"), new FakeWindow({ id: "active", title: "A" })] },
    { active: false, windows: () => [new FakeWindow({ id: "plain-a", title: "A" }), new FakeWindow({ id: "plain-b", title: "B" })] },
    { active: false, windows: () => [makePip("only-pip")] },
  ];
  for (const { active, windows } of cases) {
    const { workspace, setWindows } = workspaceHarness({ active });
    setWindows(windows());
    workspace.activate(7);
    assert.deepStrictEqual(workspace.activateCalls, [7], JSON.stringify({ active }));
    assert.deepStrictEqual(workspace.focusCalls, [], JSON.stringify({ active }));
  }
});

test("workspace activation skips minimized windows and falls back when none is usable", () => {
  const harness = workspaceHarness();
  const pip = makePip("skip-pip");
  const minimized = new FakeWindow({ id: "skip-minimized", title: "A", minimized: true });
  const usable = new FakeWindow({ id: "skip-usable", title: "B" });
  harness.setWindows([pip, minimized, usable]);
  harness.workspace.activate(11);
  assert.deepStrictEqual(harness.workspace.focusCalls, [[usable, 11]]);
  assert.strictEqual(minimized.minimized, true);

  const onlyMinimized = new FakeWindow({ id: "only-minimized", title: "A", minimized: true });
  harness.setWindows([pip, onlyMinimized]);
  harness.workspace.focusCalls = [];
  harness.workspace.activate(12);
  assert.deepStrictEqual(harness.workspace.focusCalls, []);
  assert.deepStrictEqual(harness.workspace.activateCalls, [12]);
});

test("workspace activation picks a window that skips the taskbar but not one that refuses focus", () => {
  const { workspace, setWindows } = workspaceHarness();
  const pip = makePip("list-pip", undefined, { skipTaskbar: true });
  const refuses = new FakeWindow({ id: "refuses", title: "A", focusable: false });
  const skips = new FakeWindow({ id: "skips", title: "B", skipTaskbar: true });
  setWindows([pip, refuses, skips, new FakeWindow({ id: "normal", title: "C" })]);
  workspace.activate(1);
  setWindows([pip, refuses, skips]);
  workspace.activate(2);
  assert.deepStrictEqual(workspace.focusCalls, [[skips, 1], [skips, 2]]);
});

test("workspace activation ignores windows of other workspaces, keeps a drag and never sends an old time", () => {
  const { workspace, display, setWindows } = workspaceHarness();
  const elsewhere = new FakeWindow({ id: "elsewhere", title: "A", elsewhere: true });
  const here = new FakeWindow({ id: "here", title: "B" });
  setWindows([elsewhere, makePip("edge-pip"), here]);
  display.get_last_user_time = () => 50;
  workspace.activate(42);
  workspace.activate(0);
  workspace.activate(60);
  assert.deepStrictEqual(workspace.focusCalls, [[here, 50], [here, 50], [here, 60]]);

  display.is_grabbed = () => true;
  workspace.activate(42);
  assert.strictEqual(workspace.focusCalls.length, 3);
  assert.deepStrictEqual(workspace.activateCalls, [42]);
});

test("disable restores the workspace activate method across repeated enable and disable", () => {
  const { extension, meta, originalActivate } = makeHarness();
  assert.notStrictEqual(meta.Workspace.prototype.activate, originalActivate);
  extension.disable();
  assert.strictEqual(meta.Workspace.prototype.activate, originalActivate);
  extension.enable();
  assert.notStrictEqual(meta.Workspace.prototype.activate, originalActivate);
  extension.disable();
  assert.strictEqual(meta.Workspace.prototype.activate, originalActivate);
});
