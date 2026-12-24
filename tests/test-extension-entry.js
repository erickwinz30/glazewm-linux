import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import vm from "node:vm";
import {
  isPictureInPicturePinCandidate,
  isPictureInPictureWindow,
  isWindowTileable,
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
    const { id, title, above = false, sticky = false } = options;
    this.id = String(id);
    this.title = title;
    this.clientType = Object.hasOwn(options, "clientType") ? options.clientType : 0;
    this.above = above;
    this.onAllWorkspaces = sticky;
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
  get_monitor() { return 0; }
  is_alive() { return true; }
  is_override_redirect() { return false; }
  is_above() { return this.above; }
  is_on_all_workspaces() { return this.onAllWorkspaces; }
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

function makeHarness(windows = []) {
  const glib = new FakeGLib();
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
  display.get_n_monitors = () => 1;
  display.get_primary_monitor = () => 0;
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
  const context = {
    Extension: class {
      getSettings() { return settings; }
    },
    Main: main,
    Meta: { WindowClientType: { WAYLAND: 0 }, TabList: { NORMAL: 0 } },
    Shell: { ActionMode: { NORMAL: 1, OVERVIEW: 2 } },
    GLib: glib,
    Tree: FakeTree,
    NODE_TYPES: { CON: "con", WORKSPACE: "workspace", MONITOR: "monitor", WINDOW: "window" },
    LAYOUT_TYPES: { HSPLIT: "hsplit", VSPLIT: "vsplit" },
    resizeTilingNode() {},
    findContainerToResize() { return null; },
    computeLayout() { return {}; },
    resolveMonitorForWindow() { return 0; },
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
  return { extension, actors, display, global: globalObject, glib };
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
