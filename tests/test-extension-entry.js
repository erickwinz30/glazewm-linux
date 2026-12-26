import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import vm from "node:vm";
import {
  isPictureInPicturePinCandidate,
  isPictureInPictureWindow,
  isWindowTileable,
  resolveMonitorForWindow,
  resolveWorkspaceIndex,
} from "../extension/src/tiler.js";
import {
  Tree as RealTree,
  NODE_TYPES as REAL_NODE_TYPES,
  LAYOUT_TYPES as REAL_LAYOUT_TYPES,
} from "../extension/src/tree.js";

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
    const { id, title, above = false, sticky = false, monitor = 0, minimized = false, elsewhere = false, skipTaskbar = false, focusable = true, workspace = null } = options;
    this.id = String(id);
    this.title = title;
    this.workspace = workspace ?? { index: () => 0 };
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
  get_workspace() { return this.workspace; }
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
    node.contains = (target) => {
      for (let current = target; current; current = current.parent) {
        if (current === node) return true;
      }
      return false;
    };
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

function makeHarness(windows = [], {
  sharing = false,
  primaryMonitor = 0,
  computeLayout = () => ({}),
  workspaceCount = 1,
  realTree = false,
} = {}) {
  const glib = new FakeGLib();
  const metaPrefs = { sharing };
  const actors = windows.map(({ window, mapped }) => {
    const actor = new FakeActor(window, mapped);
    window.actor = actor;
    return actor;
  });
  const workspaceManager = new SignalSource();
  const workspaceState = { workspaces: [], activeIndex: 0 };
  const activateWorkspace = (workspace) => {
    const index = workspaceState.workspaces.indexOf(workspace);
    if (index < 0) return;
    const changed = workspaceState.activeIndex !== index;
    workspaceState.activeIndex = index;
    if (changed) workspaceManager.emit("active-workspace-changed");
  };
  const createWorkspace = () => {
    const workspace = {
      activateCalls: [],
      index() { return workspaceState.workspaces.indexOf(workspace); },
      get_work_area_for_monitor: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
      activate(timestamp) {
        workspace.activateCalls.push(timestamp);
        activateWorkspace(workspace);
      },
    };
    return workspace;
  };
  for (let i = 0; i < workspaceCount; i++) workspaceState.workspaces.push(createWorkspace());
  workspaceManager.get_active_workspace_index = () => workspaceState.activeIndex;
  workspaceManager.get_active_workspace = () => workspaceState.workspaces[workspaceState.activeIndex] ?? null;
  workspaceManager.get_n_workspaces = () => workspaceState.workspaces.length;
  workspaceManager.get_workspace_by_index = (index) => workspaceState.workspaces[index] ?? null;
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
    Tree: realTree ? RealTree : FakeTree,
    NODE_TYPES: realTree
      ? REAL_NODE_TYPES
      : { CON: "con", WORKSPACE: "workspace", MONITOR: "monitor", WINDOW: "window" },
    LAYOUT_TYPES: realTree ? REAL_LAYOUT_TYPES : { HSPLIT: "hsplit", VSPLIT: "vsplit" },
    resizeTilingNode() {},
    findContainerToResize() { return null; },
    computeLayout,
    resolveMonitorForWindow,
    resolveWorkspaceIndex,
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
  return { extension, actors, display, global: globalObject, glib, metaPrefs, meta, originalActivate, workspaceManager, workspaceState, createWorkspace, activateWorkspace };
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
  const wsNode = {
    type: "workspace",
    id: "ws-0",
    workspace: extension._tree.root.children.find((node) => node.type === "workspace")?.workspace,
    children: [monNode],
  };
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

function layoutHarness({ workspaceCount = 2 } = {}) {
  const harness = makeHarness([], { workspaceCount, realTree: true });
  const windows = [];
  harness.display.get_tab_list = (tabList, ws) => {
    if (tabList !== harness.meta.TabList.NORMAL) return [];
    return ws ? windows.filter((window) => window.workspace === ws) : windows;
  };
  const open = (id, workspace) => {
    const window = new FakeWindow({ id, title: id });
    window.workspace = workspace;
    window.actor = new FakeActor(window, true);
    harness.actors.push(window.actor);
    windows.push(window);
    return window;
  };
  const closeWindow = (window) => {
    const index = windows.indexOf(window);
    if (index >= 0) windows.splice(index, 1);
    const actorIndex = harness.actors.indexOf(window.actor);
    if (actorIndex >= 0) harness.actors.splice(actorIndex, 1);
  };
  const rebuild = () => {
    harness.extension._rebuildTree();
    harness.glib.runAll();
  };
  const workspaceNode = (workspace) => harness.extension._tree.root.children.find(
    (node) => node.type === REAL_NODE_TYPES.WORKSPACE && node.workspace === workspace
  );
  const windowNode = (window) => harness.extension._tree.findNodeByWindowId(String(window.get_id()));
  return { ...harness, windows, open, closeWindow, rebuild, workspaceNode, windowNode };
}

test("removing workspaces keeps surviving workspace nodes and layout state", () => {
  const h = layoutHarness({ workspaceCount: 3 });
  const [w0, w1, w2] = h.workspaceState.workspaces;
  const a = h.open("10", w0);
  const b = h.open("11", w0);
  const c = h.open("20", w2);
  const d = h.open("21", w2);
  h.rebuild();

  const aNode = h.windowNode(a);
  const bNode = h.windowNode(b);
  const cNode = h.windowNode(c);
  const dNode = h.windowNode(d);
  const w0Node = h.workspaceNode(w0);
  const w1Node = h.workspaceNode(w1);
  const w2Node = h.workspaceNode(w2);
  assert.ok(aNode && bNode && cNode && dNode);
  assert.ok(w0Node && w1Node && w2Node);

  aNode.percent = 0.7;
  bNode.percent = 0.3;
  aNode.tiled = true;
  bNode.tiled = true;
  cNode.percent = 0.6;
  dNode.percent = 0.4;
  cNode.tiled = true;
  dNode.tiled = true;
  cNode.parent.layout = REAL_LAYOUT_TYPES.VSPLIT;

  h.workspaceState.workspaces.splice(1, 1);
  h.workspaceManager.emit("notify::n-workspaces");
  h.glib.runAll();

  assert.strictEqual(h.workspaceNode(w1), undefined);
  assert.strictEqual(h.workspaceNode(w0), w0Node);
  assert.strictEqual(h.workspaceNode(w2), w2Node);
  assert.strictEqual(h.windowNode(a), aNode);
  assert.strictEqual(h.windowNode(b), bNode);
  assert.strictEqual(h.windowNode(c), cNode);
  assert.strictEqual(h.windowNode(d), dNode);
  assert.deepStrictEqual(
    [aNode.percent, bNode.percent, aNode.tiled, bNode.tiled, aNode.parent.children],
    [0.7, 0.3, true, true, [aNode, bNode]]
  );
  assert.deepStrictEqual(
    [cNode.percent, dNode.percent, cNode.tiled, dNode.tiled, cNode.parent.layout, cNode.parent.children],
    [0.6, 0.4, true, true, REAL_LAYOUT_TYPES.VSPLIT, [cNode, dNode]]
  );

  h.closeWindow(a);
  h.closeWindow(b);
  h.workspaceState.workspaces.splice(0, 1);
  h.workspaceState.activeIndex = 0;
  h.workspaceManager.emit("active-workspace-changed");
  h.workspaceManager.emit("notify::n-workspaces");
  h.glib.runAll();

  assert.strictEqual(h.workspaceNode(w0), undefined);
  assert.strictEqual(h.workspaceNode(w2), w2Node);
  assert.strictEqual(h.windowNode(a), null);
  assert.strictEqual(h.windowNode(b), null);
  assert.strictEqual(h.windowNode(c), cNode);
  assert.deepStrictEqual(
    [cNode.percent, dNode.percent, cNode.tiled, dNode.tiled, cNode.parent.layout],
    [0.6, 0.4, true, true, REAL_LAYOUT_TYPES.VSPLIT]
  );

  const w3 = h.createWorkspace();
  h.workspaceState.workspaces.push(w3);
  const e = h.open("30", w3);
  h.rebuild();
  const w3Node = h.workspaceNode(w3);
  assert.ok(w3Node);
  assert.strictEqual(h.windowNode(e).parent.parent, w3Node);
  assert.strictEqual(h.workspaceNode(w2), w2Node);
});

test("reordering workspaces keeps layouts without an active workspace change", () => {
  const h = layoutHarness({ workspaceCount: 3 });
  const [w0, w1, w2] = h.workspaceState.workspaces;
  const a1 = h.open("30", w0);
  const a2 = h.open("31", w0);
  const b1 = h.open("40", w1);
  const b2 = h.open("41", w1);
  h.rebuild();

  const a1Node = h.windowNode(a1);
  const a2Node = h.windowNode(a2);
  const b1Node = h.windowNode(b1);
  const b2Node = h.windowNode(b2);
  const w0Node = h.workspaceNode(w0);
  const w1Node = h.workspaceNode(w1);
  assert.ok(a1Node && a2Node && b1Node && b2Node);
  assert.ok(w0Node && w1Node);
  a1Node.percent = 0.7;
  a2Node.percent = 0.3;
  a1Node.tiled = true;
  a2Node.tiled = true;
  b1Node.percent = 0.6;
  b2Node.percent = 0.4;
  b1Node.tiled = true;
  b2Node.tiled = true;
  b1Node.parent.layout = REAL_LAYOUT_TYPES.VSPLIT;

  h.workspaceState.workspaces.splice(0, 3, w0, w2, w1);
  assert.strictEqual(h.workspaceState.workspaces[h.workspaceState.activeIndex], w0);
  h.workspaceManager.emit("workspaces-reordered");
  h.glib.runAll();
  h.rebuild();

  assert.strictEqual(h.workspaceState.workspaces.indexOf(w1), 2);
  assert.strictEqual(h.workspaceNode(w0), w0Node);
  assert.strictEqual(h.workspaceNode(w1), w1Node);
  assert.strictEqual(h.windowNode(a1), a1Node);
  assert.strictEqual(h.windowNode(b1), b1Node);
  assert.deepStrictEqual([a1Node.percent, a2Node.percent, a1Node.tiled], [0.7, 0.3, true]);
  assert.deepStrictEqual(
    [b1Node.percent, b2Node.percent, b1Node.tiled, b2Node.tiled, b1Node.parent.layout, b1Node.parent.children],
    [0.6, 0.4, true, true, REAL_LAYOUT_TYPES.VSPLIT, [b1Node, b2Node]]
  );
});

test("toggle-recent-workspace follows workspace objects across removal shifts", () => {
  const h = layoutHarness({ workspaceCount: 4 });
  const [w0, w1, w2, w3] = h.workspaceState.workspaces;
  const recent = () => h.extension._createKeybindingHandlers()["toggle-recent-workspace"]();

  w1.activate(10);
  w2.activate(11);
  assert.strictEqual(h.workspaceState.workspaces[h.workspaceState.activeIndex], w2);
  recent();
  assert.strictEqual(h.workspaceState.workspaces[h.workspaceState.activeIndex], w1);
  recent();
  assert.strictEqual(h.workspaceState.workspaces[h.workspaceState.activeIndex], w2);

  h.workspaceState.workspaces.splice(0, 1);
  h.workspaceState.activeIndex = h.workspaceState.workspaces.indexOf(w2);
  h.workspaceManager.emit("active-workspace-changed");
  h.workspaceManager.emit("notify::n-workspaces");
  h.glib.runAll();

  recent();
  assert.strictEqual(h.workspaceState.workspaces[h.workspaceState.activeIndex], w1);

  w3.activate(12);
  assert.strictEqual(h.workspaceState.workspaces[h.workspaceState.activeIndex], w3);
  recent();
  assert.strictEqual(h.workspaceState.workspaces[h.workspaceState.activeIndex], w1);
});

test("toggle-recent-workspace does nothing when the recent or active workspace is gone", () => {
  const h = layoutHarness({ workspaceCount: 4 });
  const [w0, w1, w2, w3] = h.workspaceState.workspaces;
  const recent = () => h.extension._createKeybindingHandlers()["toggle-recent-workspace"]();

  w2.activate(0);
  w1.activate(1);
  h.workspaceState.workspaces.splice(2, 1);
  h.workspaceState.activeIndex = h.workspaceState.workspaces.indexOf(w1);
  h.workspaceManager.emit("active-workspace-changed");
  h.workspaceManager.emit("notify::n-workspaces");
  h.glib.runAll();

  recent();
  assert.strictEqual(h.workspaceState.workspaces[h.workspaceState.activeIndex], w1);

  const h2 = layoutHarness({ workspaceCount: 3 });
  const [x0, x1, x2] = h2.workspaceState.workspaces;
  const recent2 = () => h2.extension._createKeybindingHandlers()["toggle-recent-workspace"]();
  x1.activate(0);
  x2.activate(1);
  h2.workspaceState.workspaces.splice(2, 1);
  h2.workspaceState.activeIndex = h2.workspaceState.workspaces.indexOf(x1);
  h2.workspaceManager.emit("active-workspace-changed");
  h2.workspaceManager.emit("notify::n-workspaces");
  const x3 = h2.createWorkspace();
  h2.workspaceState.workspaces.push(x3);
  h2.workspaceManager.emit("notify::n-workspaces");
  h2.glib.runAll();

  recent2();
  assert.strictEqual(h2.workspaceState.workspaces[h2.workspaceState.activeIndex], x1);
});

test("toggle-recent-workspace clears the recent workspace when only the count drops", () => {
  const h = layoutHarness({ workspaceCount: 4 });
  const [w0, , , w3] = h.workspaceState.workspaces;
  const recent = () => h.extension._createKeybindingHandlers()["toggle-recent-workspace"]();
  w3.activate(0);
  w0.activate(1);
  assert.strictEqual(h.extension._previousWorkspace, w3);

  h.workspaceState.workspaces.splice(2);
  h.workspaceManager.emit("notify::n-workspaces");
  h.glib.runAll();

  assert.strictEqual(h.extension._previousWorkspace, null);
  w3.activateCalls.length = 0;
  recent();
  assert.deepStrictEqual(w3.activateCalls, []);
  assert.strictEqual(h.workspaceState.activeIndex, 0);
});

test("disable/enable keeps layout when a workspace is removed while disabled and drops window refs", () => {
  const h = layoutHarness({ workspaceCount: 2 });
  const [w0, w1] = h.workspaceState.workspaces;
  const a = h.open("50", w0);
  const b = h.open("51", w0);
  const c = h.open("60", w1);
  const d = h.open("61", w1);
  h.rebuild();

  const aNode = h.windowNode(a);
  const bNode = h.windowNode(b);
  const cNode = h.windowNode(c);
  const dNode = h.windowNode(d);
  const w0Node = h.workspaceNode(w0);
  const w1Node = h.workspaceNode(w1);
  assert.ok(aNode && bNode && cNode && dNode && w0Node && w1Node);
  aNode.tiled = true;
  bNode.tiled = true;
  cNode.percent = 0.6;
  dNode.percent = 0.4;
  cNode.tiled = true;
  dNode.tiled = true;
  cNode.parent.layout = REAL_LAYOUT_TYPES.VSPLIT;
  w1.activate(0);

  h.extension.disable();
  assert.strictEqual(h.extension._tree.getWindows().every((node) => node.window === null), true);
  assert.strictEqual(h.extension._lastFocusedNode, null);

  h.closeWindow(a);
  h.closeWindow(b);
  h.workspaceState.workspaces.splice(0, 1);
  h.workspaceState.activeIndex = 0;
  h.extension.enable();
  h.glib.runAll();

  assert.strictEqual(h.workspaceNode(w0), undefined);
  assert.strictEqual(h.workspaceNode(w1), w1Node);
  assert.strictEqual(h.windowNode(a), null);
  assert.strictEqual(h.windowNode(b), null);
  assert.strictEqual(h.windowNode(c), cNode);
  assert.strictEqual(h.windowNode(d), dNode);
  assert.strictEqual(cNode.window, c);
  assert.strictEqual(dNode.window, d);
  assert.deepStrictEqual(
    [cNode.percent, dNode.percent, cNode.tiled, dNode.tiled, cNode.parent.layout, cNode.parent.children],
    [0.6, 0.4, true, true, REAL_LAYOUT_TYPES.VSPLIT, [cNode, dNode]]
  );
  assert.strictEqual(h.extension._tree.getWindows().length, 2);
});

test("removing a workspace after a window moved away keeps that window's tile state", () => {
  const h = layoutHarness({ workspaceCount: 2 });
  const [w0, w1] = h.workspaceState.workspaces;
  const a = h.open("70", w0);
  const b = h.open("71", w0);
  const c = h.open("72", w1);
  h.rebuild();

  const aNode = h.windowNode(a);
  const bNode = h.windowNode(b);
  const cNode = h.windowNode(c);
  assert.ok(aNode && bNode && cNode);
  aNode.percent = 0.7;
  bNode.percent = 0.3;
  aNode.tiled = true;
  bNode.tiled = true;
  cNode.tiled = true;

  a.workspace = w1;
  h.closeWindow(b);
  h.workspaceState.workspaces.splice(0, 1);
  h.workspaceState.activeIndex = 0;
  h.workspaceManager.emit("active-workspace-changed");
  h.workspaceManager.emit("notify::n-workspaces");
  h.glib.runAll();

  const movedA = h.windowNode(a);
  assert.ok(movedA);
  assert.strictEqual(h.windowNode(b), null);
  assert.strictEqual(h.workspaceNode(w0), undefined);
  assert.strictEqual(movedA.tiled, true);
  assert.strictEqual(movedA.parent.parent, h.workspaceNode(w1));
  assert.strictEqual(h.extension._tree.getWindows().filter((node) => node.id === String(a.get_id())).length, 1);
  assert.strictEqual(h.windowNode(c), cNode);
  assert.deepStrictEqual([cNode.percent, movedA.percent], [0.5, 0.5]);
});
