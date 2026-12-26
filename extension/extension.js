/**
 * GlazeWM GNOME Shell Extension.
 * Standalone tiling window manager providing BSP tiling, proportional resizing,
 * 92% unfocused opacity (235/255), and native keybindings.
 */

import { Extension, InjectionManager } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import GLib from "gi://GLib";
import {
  Tree,
  NODE_TYPES,
  LAYOUT_TYPES,
  resizeTilingNode,
  moveBorder,
  findContainerToResize,
} from "./src/tree.js";
import {
  computeLayout,
  resolveMonitorForWindow,
  resolveWorkspaceIndex,
  isWindowTileable,
  isPictureInPictureWindow,
  resizeFloatingRect,
  moveFloatingRect,
  isPictureInPicturePinCandidate,
} from "./src/tiler.js";
import {
  updateWindowOpacity,
  resetWindowOpacity,
} from "./src/opacity.js";
import { KeybindingManager } from "./src/keybindings.js";

const SHARED_WORKSPACE = "shared-monitors";

export default class GlazeWMExtension extends Extension {
  // Kept across disable(): GNOME reloads us whenever an extension loaded before us stops
  _tree = new Tree();
  _floatingWindowIds = new Set();

  enable() {
    this._settings = this.getSettings("org.gnome.shell.extensions.glazewm");
    this._signals = [];
    this._trackedWindows = new Map();
    this._unmaximizing = new Set();
    this._pipWindows = new Map();
    this._tileIdleId = 0;
    this._lastFocusedNode = null;
    this._activeWorkspace = null;
    this._previousWorkspace = null;
    this._ensureWorkspaces();

    // Initialize Keybindings
    this._keybindings = new KeybindingManager({
      settings: this._settings,
      wm: Main.wm,
      handlers: this._createKeybindingHandlers(),
      shellMode: ShellModeSafe(),
      ignoreAutorepeat: Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
    });
    this._keybindings.enable();

    // Connect GNOME Shell Display & Layout signals
    this._connectSignal(Main.layoutManager, "monitors-changed", () => {
      this._rebuildTree();
      this._queueTileAll();
    });
    const display = global.display;
    this._connectSignal(display, "notify::focus-window", () => {
      const focused = this._getFocusedNode();
      if (focused) {
        this._lastFocusedNode = focused;
      }
      this._queueTileAll();
    });

    if (global.window_manager) {
      this._connectSignal(global.window_manager, "map", (_, actor) => {
        this._watchPipWindow(actor?.meta_window, actor);
        // Not at window-created: its type, parent and size are still unknown there
        this._trackWindow(actor?.meta_window);
        this._queueTileAll();
      });
      // size-change: entering or leaving maximized and fullscreen
      for (const signal of ["minimize", "unminimize", "size-change"]) {
        this._connectSignal(global.window_manager, signal, () => this._queueTileAll());
      }
    }

    this._connectSignal(display, "grab-op-end", (_, metaWindow, op) => {
      this._onGrabEnd(metaWindow, op);
    });
    this._connectSignal(display, "window-entered-monitor", () => {
      this._rebuildTree();
      this._queueTileAll();
    });
    const wsManager = display.get_workspace_manager();
    if (wsManager) {
      this._activeWorkspace = wsManager.get_active_workspace();
      this._previousWorkspace = this._activeWorkspace;

      const onWorkspacesChanged = () => {
        const current = wsManager.get_active_workspace();
        if (current !== this._activeWorkspace) {
          this._previousWorkspace = this._activeWorkspace;
          this._activeWorkspace = current;
        }
        if (!this._getLiveWorkspaces(wsManager).includes(this._previousWorkspace)) {
          this._previousWorkspace = null;
        }
        this._rebuildTree();
        this._queueTileAll();
        this._updateOpacity();
      };
      this._connectSignal(wsManager, "active-workspace-changed", onWorkspacesChanged);
      // Lowering the count emits no workspace-removed; the list is already updated here
      this._connectSignal(wsManager, "notify::n-workspaces", onWorkspacesChanged);
    }

    if (Main.overview) {
      this._connectSignal(Main.overview, "showing", () => {
        this._updateOpacity(true);
      });
      this._connectSignal(Main.overview, "hiding", () => {
        this._updateOpacity(false);
      });
    }

    // Connect settings change signals
    this._connectSignal(this._settings, "changed::gap-size", () => this._queueTileAll());
    this._connectSignal(this._settings, "changed::unfocused-opacity", () => this._updateOpacity());
    this._connectSignal(this._settings, "changed::tiling-enabled", () => {
      if (this._isTilingEnabled()) {
        this._queueTileAll();
      }
    });

    // Watch all clients, including unmapped actors on inactive workspaces.
    this._watchAllPipWindows();

    const isPip = (mw) => isPictureInPictureWindow(mw, this._isSharedWindow(mw));
    this._injections = new InjectionManager();
    this._injections.overrideMethod(Meta.Workspace.prototype, "activate", (activate) => function (timestamp) {
      const { display } = global;
      const list = (type) => display.get_tab_list(type, this);
      const windows = list(Meta.TabList.NORMAL_ALL);
      let next;
      // A sticky PiP is the most recent window on every workspace; never focus it on a switch
      if (!this.active && !display.is_grabbed() && windows.some(isPip)) {
        // Windows that accept focus are in NORMAL or, if they skip the taskbar, in DOCKS
        const focusable = [...list(Meta.TabList.NORMAL), ...list(Meta.TabList.DOCKS)];
        // The lists start with windows of other workspaces that want attention
        next = windows.find((mw) => focusable.includes(mw) && mw.located_on_workspace(this) &&
          mw.showing_on_its_workspace() && !isPip(mw));
      }
      // A swipe passes the time it ended; if the user typed since, GNOME would refuse the focus
      if (next) this.activate_with_focus(next, Math.max(timestamp, display.get_last_user_time()));
      else activate.call(this, timestamp);
    });

    // Initial tiling and opacity pass
    this._rebuildTree();
    this._queueTileAll();
    this._updateOpacity();
  }

  disable() {
    if (this._injections) {
      this._injections.clear();
      this._injections = null;
    }

    // Unbind keybindings immediately
    if (this._keybindings) {
      this._keybindings.disable();
      this._keybindings = null;
    }

    // Disconnect all tracked signals
    for (const { source, id } of this._signals) {
      try {
        source.disconnect(id);
      } catch (err) {
        // Ignore disconnect errors during teardown
      }
    }
    this._signals = [];

    if (this._pipWindows) {
      for (const info of this._pipWindows.values()) {
        this._releasePipWindow(info, true);
      }
      this._pipWindows.clear();
      this._pipWindows = null;
    }

    if (this._trackedWindows) {
      for (const info of this._trackedWindows.values()) {
        try {
          const mw = info.window;
          for (const id of info.signalIds) mw.disconnect(id);
        } catch (err) {}
      }
      this._trackedWindows.clear();
      this._trackedWindows = null;
    }
    if (this._tileIdleId) {
      GLib.source_remove(this._tileIdleId);
      this._tileIdleId = 0;
    }

    // Reset window opacities to 255
    resetWindowOpacity(this._getAllMetaWindows());

    // Clean up state. The layout stays for the next enable(), without holding on to windows
    for (const node of this._tree.getWindows()) node.window = null;
    this._lastFocusedNode = null;
    this._activeWorkspace = null;
    this._previousWorkspace = null;
    this._settings = null;
  }

  _isTilingEnabled() {
    return this._settings ? this._settings.get_boolean("tiling-enabled") : true;
  }
  _getGapSize() {
    return this._settings ? this._settings.get_uint("gap-size") : 4;
  }

  _getUnfocusedOpacity() {
    return this._settings ? this._settings.get_uint("unfocused-opacity") : 235;
  }

  _connectSignal(source, name, handler) {
    if (source && typeof source.connect === "function") {
      const id = source.connect(name, handler);
      this._signals.push({ source, id });
      return id;
    }
    return 0;
  }

  _getMonitorIndices() {
    const numMonitors = global.display?.get_n_monitors?.() ?? Main.layoutManager?.monitors?.length ?? 1;
    return Array.from({ length: Math.max(1, numMonitors) }, (_, i) => i);
  }

  _isSharedMonitor(index) {
    return index >= 0 && Meta.prefs_get_workspaces_only_on_primary() &&
      index !== global.display.get_primary_monitor();
  }

  _isSharedWindow(metaWindow) {
    return this._isSharedMonitor(resolveMonitorForWindow(metaWindow, global.display));
  }

  _isWindowTileable(metaWindow) {
    return isWindowTileable(metaWindow, this._isSharedWindow(metaWindow));
  }

  _getLiveWorkspaces(wsManager = global.display.get_workspace_manager()) {
    return Array.from({ length: wsManager.get_n_workspaces() }, (_, i) => wsManager.get_workspace_by_index(i));
  }

  _ensureWorkspaces() {
    if (!this._tree) return;
    const monitorIndices = this._getMonitorIndices();

    for (const workspace of this._getLiveWorkspaces()) {
      const wsNode = this._getWorkspaceNode(workspace);
      for (const m of monitorIndices) {
        const monId = `mon-${m}`;
        let monNode = wsNode.children.find(
          (c) => c.type === NODE_TYPES.MONITOR && c.id === monId
        );
        if (!monNode) {
          this._tree.createNode(
            wsNode,
            NODE_TYPES.MONITOR,
            monId,
            LAYOUT_TYPES.HSPLIT
          );
        }
      }
    }
  }

  _pruneWorkspaceNodes() {
    const live = new Set(this._getLiveWorkspaces());
    for (const node of [...this._tree.root.children]) {
      if (node.type !== NODE_TYPES.WORKSPACE || node.workspace === SHARED_WORKSPACE) continue;
      if (!live.has(node.workspace)) this._tree.removeNode(node);
    }
  }

  _getWorkspaceNode(workspace) {
    let wsNode = this._tree.findNode(
      (n) => n.type === NODE_TYPES.WORKSPACE && n.workspace === workspace
    );
    if (!wsNode) {
      wsNode = this._tree.createNode(
        this._tree.root, NODE_TYPES.WORKSPACE,
        workspace === SHARED_WORKSPACE ? SHARED_WORKSPACE : "workspace", LAYOUT_TYPES.HSPLIT
      );
      wsNode.workspace = workspace;
    }
    return wsNode;
  }

  _getMonitorNode(workspace, monitorIndex) {
    const wsNode = this._getWorkspaceNode(
      this._isSharedMonitor(monitorIndex) ? SHARED_WORKSPACE : workspace
    );
    const monId = `mon-${monitorIndex}`;
    let monNode = wsNode.children.find(
      (c) => c.type === NODE_TYPES.MONITOR && c.id === monId
    );
    if (!monNode) {
      monNode = this._tree.createNode(
        wsNode,
        NODE_TYPES.MONITOR,
        monId,
        LAYOUT_TYPES.HSPLIT
      );
    }
    return monNode;
  }
  _getAllMetaWindows() {
    const list = [];
    const display = global.display;
    const wsManager = display ? display.get_workspace_manager() : null;

    if (display && wsManager && typeof display.get_tab_list === "function") {
      const numWs = wsManager.get_n_workspaces();
      for (let i = 0; i < numWs; i++) {
        const ws = wsManager.get_workspace_by_index(i);
        if (ws) {
          const wsWindows = display.get_tab_list(Meta.TabList.NORMAL, ws);
          if (wsWindows) {
            for (const w of wsWindows) {
              if (w && !list.includes(w)) {
                list.push(w);
              }
            }
          }
        }
      }
      if (list.length > 0) {
        return list;
      }
    }

    if (typeof global.get_window_actors !== "function") return [];
    return global
      .get_window_actors()
      .map((actor) => actor.meta_window)
      .filter(Boolean);
  }

  _isNativeWaylandWindow(metaWindow) {
    return metaWindow?.get_client_type?.() === Meta.WindowClientType.WAYLAND;
  }

  _watchAllPipWindows() {
    if (!this._pipWindows || typeof global.get_window_actors !== "function") return;
    for (const actor of global.get_window_actors()) {
      if (actor?.meta_window) this._watchPipWindow(actor.meta_window, actor);
    }
  }

  _watchPipWindow(metaWindow, actor = null) {
    if (!this._pipWindows || !this._isNativeWaylandWindow(metaWindow)) return;
    const currentActor = actor ?? metaWindow.get_compositor_private?.();
    if (!currentActor || currentActor.meta_window !== metaWindow) return;

    const winId = String(metaWindow.get_id());
    let info = this._pipWindows.get(winId);
    if (info && info.window !== metaWindow) {
      this._releasePipWindow(info, true);
      info = null;
    }

    if (!info) {
      info = {
        winId,
        window: metaWindow,
        actor: null,
        titleNotifyId: 0,
        unmanagedId: 0,
        mappedNotifyId: 0,
        idleId: 0,
        pinned: false,
        addedFloatingId: false,
      };
      this._pipWindows.set(winId, info);
      info.titleNotifyId = metaWindow.connect("notify::title", () => this._queuePipPin(info));
      info.unmanagedId = metaWindow.connect("unmanaging", () => {
        this._releasePipWindow(info, true);
      });
    }

    if (currentActor !== info.actor) {
      if (info.actor && info.mappedNotifyId) {
        try {
          info.actor.disconnect(info.mappedNotifyId);
        } catch (err) {}
      }
      info.actor = currentActor;
      info.mappedNotifyId = currentActor?.connect("notify::mapped", () => {
        if (currentActor.is_mapped?.()) this._queuePipPin(info);
      }) ?? 0;
    }

    if (isPictureInPicturePinCandidate(metaWindow)) this._queuePipPin(info);
  }

  _queuePipPin(info) {
    if (!this._pipWindows || this._pipWindows.get(info.winId) !== info || info.idleId) return;
    if (info.pinned || !isPictureInPicturePinCandidate(info.window)) return;
    const actor = info.actor;
    if (!actor?.is_mapped?.()) return;

    info.idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
      info.idleId = 0;
      if (!this._pipWindows || this._pipWindows.get(info.winId) !== info) {
        return GLib.SOURCE_REMOVE;
      }

      if (actor !== info.actor) {
        this._queuePipPin(info);
        return GLib.SOURCE_REMOVE;
      }

      const currentActor = info.window.get_compositor_private?.();
      if (currentActor !== actor) {
        if (currentActor?.meta_window === info.window) this._watchPipWindow(info.window, currentActor);
        return GLib.SOURCE_REMOVE;
      }
      if (
        actor.meta_window !== info.window ||
        !actor.is_mapped?.() ||
        !this._isNativeWaylandWindow(info.window) ||
        !isPictureInPicturePinCandidate(info.window)
      ) {
        return GLib.SOURCE_REMOVE;
      }

      const mw = info.window;
      if (!mw.is_above()) mw.make_above();
      if (!mw.is_on_all_workspaces()) mw.stick();
      if (!this._floatingWindowIds.has(info.winId)) {
        this._floatingWindowIds.add(info.winId);
        info.addedFloatingId = true;
      }
      info.pinned = true;
      this._removeWindow(mw);
      this._queueTileAll();
      return GLib.SOURCE_REMOVE;
    });
  }

  _releasePipWindow(info, removeOwnedFloatingId = false) {
    if (info.idleId) {
      GLib.source_remove(info.idleId);
      info.idleId = 0;
    }
    for (const [source, id] of [
      [info.window, info.titleNotifyId],
      [info.window, info.unmanagedId],
      [info.actor, info.mappedNotifyId],
    ]) {
      if (!source || !id) continue;
      try {
        source.disconnect(id);
      } catch (err) {}
    }
    if (removeOwnedFloatingId && info.addedFloatingId) {
      this._floatingWindowIds?.delete(info.winId);
    }
    if (this._pipWindows?.get(info.winId) === info) this._pipWindows.delete(info.winId);
    info.titleNotifyId = 0;
    info.unmanagedId = 0;
    info.mappedNotifyId = 0;
    info.actor = null;
  }

  _ensureWindowTracked(metaWindow) {
    if (!metaWindow || !this._isWindowTileable(metaWindow)) return;
    const winId = String(metaWindow.get_id());
    if (this._trackedWindows?.has(winId)) return;

    const trackedInfo = { signalIds: [], window: metaWindow };

    const forgetWindow = () => {
      for (const id of trackedInfo.signalIds) metaWindow.disconnect(id);
      this._trackedWindows?.delete(winId);
      this._floatingWindowIds.delete(winId);
      this._unmaximizing.delete(winId);
      this._removeWindow(metaWindow);
    };
    const unmanagedId = metaWindow.connect("unmanaged", forgetWindow);
    const unmanagingId = metaWindow.connect("unmanaging", forgetWindow);

    const checkAndHandlePip = () => {
      if (!isPictureInPictureWindow(metaWindow, this._isSharedWindow(metaWindow))) return;
      this._floatingWindowIds.add(winId);
      this._removeWindow(metaWindow);
    };

    const titleNotifyId = metaWindow.connect("notify::title", checkAndHandlePip);
    const aboveNotifyId = metaWindow.connect("notify::above", checkAndHandlePip);
    const onAllWsNotifyId = metaWindow.connect("notify::on-all-workspaces", checkAndHandlePip);

    const wsChangedId = metaWindow.connect("workspace-changed", () => {
      this._rebuildTree();
      const wsManager = global.display?.get_workspace_manager();
      const activeWs = wsManager ? wsManager.get_active_workspace_index() : 0;
      const targetWs = resolveWorkspaceIndex(metaWindow, global.display);
      this._tileWorkspace(activeWs);
      if (targetWs !== activeWs) {
        this._tileWorkspace(targetWs);
      }
    });

    // unmaximize() moves the window only once its client has caught up, after we placed it
    const positionId = metaWindow.connect("position-changed", () => {
      if (this._unmaximizing.delete(winId)) this._queueTileAll();
    });

    trackedInfo.signalIds.push(
      unmanagedId, unmanagingId, wsChangedId, titleNotifyId, aboveNotifyId, onAllWsNotifyId, positionId
    );
    this._trackedWindows?.set(winId, trackedInfo);
  }

  _syncWindowToTree(metaWindow) {
    if (!metaWindow || !this._tree || !this._isWindowTileable(metaWindow)) return;
    const winId = String(metaWindow.get_id());
    if (this._floatingWindowIds.has(winId)) return;

    const monIndex = resolveMonitorForWindow(metaWindow, global.display);
    const monNode = this._getMonitorNode(metaWindow.get_workspace(), monIndex);
    if (!monNode) return;

    let winNode = this._tree.findNodeByWindowId(winId);
    if (!winNode) {
      const refNode =
        this._lastFocusedNode && monNode.contains(this._lastFocusedNode)
          ? this._lastFocusedNode
          : monNode.children.length > 0
          ? monNode.children[monNode.children.length - 1]
          : null;
      winNode = this._tree.insertWindow(monNode, winId, "after", refNode);
      winNode.window = metaWindow;
      this._lastFocusedNode = winNode;
    } else {
      winNode.window = metaWindow;
      if (!monNode.contains(winNode)) {
        const { tiled } = winNode;
        this._tree.removeNode(winNode);
        winNode = this._tree.insertWindow(monNode, winId);
        winNode.window = metaWindow;
        winNode.tiled = tiled;
      }
    }
  }

  _trackWindow(metaWindow) {
    if (!metaWindow || !this._isWindowTileable(metaWindow)) return;
    this._ensureWindowTracked(metaWindow);
    this._syncWindowToTree(metaWindow);
    this._queueTileAll();
  }

  _removeWindow(metaWindow) {
    if (!this._tree || !metaWindow) return;
    const winId = String(metaWindow.get_id());
    const node = this._tree.findNodeByWindowId(winId);
    if (node) {
      if (this._lastFocusedNode === node) {
        this._lastFocusedNode = null;
      }
      this._tree.removeNode(node);
    }
    this._queueTileAll();
  }

  _rebuildTree() {
    if (!this._tree) return;
    // A window without a size is still opening; map tracks it once its type is known
    const allWindows = this._getAllMetaWindows()
      .filter((w) => this._isWindowTileable(w) && w.get_frame_rect().width > 0);
    const activeWinIds = new Set(allWindows.map((w) => String(w.get_id())));

    // Prune stale / closed window nodes
    for (const winNode of this._tree.getWindows()) {
      if (!activeWinIds.has(winNode.id)) {
        this._tree.removeNode(winNode);
      }
    }

    for (const mw of allWindows) {
      this._ensureWindowTracked(mw);
      this._syncWindowToTree(mw);
    }

    this._pruneWorkspaceNodes();
  }
  _getWorkArea(wsIndex, monitorIndex) {
    const display = global.display;
    const wsManager = display ? display.get_workspace_manager() : null;
    const ws = wsManager ? wsManager.get_workspace_by_index(wsIndex) : null;

    if (ws && typeof ws.get_work_area_for_monitor === "function") {
      const wa = ws.get_work_area_for_monitor(monitorIndex);
      if (wa && wa.width > 0 && wa.height > 0) return wa;
    }

    if (Main.layoutManager && typeof Main.layoutManager.getWorkAreaForMonitor === "function") {
      const wa = Main.layoutManager.getWorkAreaForMonitor(monitorIndex);
      if (wa && wa.width > 0 && wa.height > 0) return wa;
    }

    const mon = Main.layoutManager?.monitors?.find((m) => m.index === monitorIndex) ||
                Main.layoutManager?.monitors?.[monitorIndex] ||
                Main.layoutManager?.primaryMonitor;
    if (mon) {
      return { x: mon.x, y: mon.y, width: mon.width, height: mon.height };
    }

    return { x: 0, y: 0, width: 1920, height: 1080 };
  }

  _queueTileAll() {
    if (this._tileIdleId) return;
    this._tileIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
      this._tileIdleId = 0;
      if (this._isTilingEnabled() && this._tree) {
        this._tileAll();
      }
      this._updateOpacity();
      return GLib.SOURCE_REMOVE;
    });
  }
  _tileWorkspace(wsIndex) {
    // Never pull a window out of the user's hand; grab-op-end tiles again
    if (!this._isTilingEnabled() || !this._tree || global.display.is_grabbed?.()) return;

    const gapSize = this._getGapSize();
    const monitorIndices = this._getMonitorIndices();
    const wsManager = global.display.get_workspace_manager();
    const activeWsIndex = wsManager.get_active_workspace_index();
    const workspace = wsManager.get_workspace_by_index(wsIndex);

    for (const m of monitorIndices) {
      const shared = this._isSharedMonitor(m);
      if (shared && wsIndex !== activeWsIndex) continue;
      const monNode = this._getMonitorNode(workspace, m);
      if (!monNode || monNode.children.length === 0) continue;

      const workArea = this._getWorkArea(wsIndex, m);
      const rects = computeLayout(monNode, workArea, gapSize);

      for (const [winId, rect] of Object.entries(rects)) {
        const node = this._tree.findNodeByWindowId(winId);
        const mw = node?.window;
        if (!mw) continue;

        if (typeof mw.is_fullscreen === "function" && mw.is_fullscreen()) continue;

        // Window MUST have a live compositor actor before moving on Wayland
        const actor = typeof mw.get_compositor_private === "function"
          ? mw.get_compositor_private()
          : null;
        if (!actor) continue;

        // Window MUST have valid frame geometry
        if (typeof mw.get_frame_rect === "function") {
          const frameRect = mw.get_frame_rect();
          if (!frameRect || frameRect.width <= 0 || frameRect.height <= 0) continue;
        }

        // Only a window that opens maximized is made to tile; later on it was the user's wish
        const isMaximized = mw.maximized_horizontally && mw.maximized_vertically;
        if (isMaximized && node.tiled) continue;
        node.tiled = true;

        try {
          // One direction only: dropped at a screen edge, where GNOME tiles it to half the screen
          const unmaximize = mw.maximized_horizontally || mw.maximized_vertically;
          if (unmaximize) unmaximizeWindow(mw);
          if (actor && typeof actor.remove_all_transitions === "function") {
            actor.remove_all_transitions();
          }
          // No move_frame first: the window would jump at its old size, maybe onto the next monitor
          if (typeof mw.move_resize_frame === "function") {
            mw.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
          }
          if (unmaximize) this._unmaximizing.add(winId);
        } catch (err) {
          // Guard against any transient Mutter window state changes
        }
      }
    }
  }

  /** A tile moved or resized with the mouse changes the layout, instead of being put back. */
  _onGrabEnd(metaWindow, op) {
    const node = metaWindow && this._tree?.findNodeByWindowId(String(metaWindow.get_id()));
    if (node?.isShown() && this._isTilingEnabled()) {
      const gap = this._getGapSize();
      const workArea = this._getWorkArea(
        resolveWorkspaceIndex(metaWindow, global.display),
        resolveMonitorForWindow(metaWindow, global.display)
      );
      const rects = computeLayout(node.parent, workArea, gap);
      const tiles = node.parent.children.filter((c) => c.isShown());

      const { MOVING, MOVING_UNCONSTRAINED, KEYBOARD_MOVING } = Meta.GrabOp;
      if ([MOVING, MOVING_UNCONSTRAINED, KEYBOARD_MOVING].includes(op)) {
        const [x, y] = global.get_pointer();
        const target = tiles.find(({ id }) => {
          const r = rects[id];
          return x >= r.x - gap && x < r.x + r.width + gap && y >= r.y - gap && y < r.y + r.height + gap;
        });
        if (target) this._tree.swapNodes(node, target);
      } else {
        const [start, size] = node.parent.layout === LAYOUT_TYPES.HSPLIT ? ["x", "width"] : ["y", "height"];
        const frame = metaWindow.get_frame_rect();
        const tile = rects[node.id];
        const neighbour = tiles[tiles.indexOf(node) + (frame[start] === tile[start] ? 1 : -1)];
        if (neighbour) moveBorder(node, neighbour, node.percent * (frame[size] / tile[size] - 1));
      }
    }
    this._queueTileAll();
  }

  _tileAll() {
    const wsManager = global.display?.get_workspace_manager();
    const activeWsIndex = wsManager ? wsManager.get_active_workspace_index() : 0;
    this._tileWorkspace(activeWsIndex);
  }

  _updateOpacity(isOverviewActive = false) {
    if (!this._settings) return;
    const inactiveOpacity = this._getUnfocusedOpacity();
    const focusMw = global.display?.focus_window || null;
    const allWindows = this._getAllMetaWindows();

    const floatingMwSet = new Set();
    for (const mw of allWindows) {
      if (this._floatingWindowIds.has(String(mw.get_id())) || isPictureInPictureWindow(mw, this._isSharedWindow(mw))) {
        floatingMwSet.add(mw);
      }
    }

    updateWindowOpacity(allWindows, focusMw, {
      inactiveOpacity,
      isOverviewActive,
      floatingSet: floatingMwSet,
    });
  }

  _createKeybindingHandlers() {
    return {
      "focus-left": () => this._directionalFocus(-1),
      "focus-right": () => this._directionalFocus(1),
      "swap-left": () => this._directionalSwap("left"),
      "swap-right": () => this._directionalSwap("right"),
      "swap-up": () => this._directionalSwap("up"),
      "swap-down": () => this._directionalSwap("down"),

      "resize-width-grow": () => this._resizeFocused(0.05, true),
      "resize-width-shrink": () => this._resizeFocused(-0.05, true),
      "resize-height-grow": () => this._resizeFocused(0.05, false),
      "resize-height-shrink": () => this._resizeFocused(-0.05, false),
      "toggle-float": () => this._toggleFloatingFocused(),
      "toggle-split-direction": () => this._toggleSplitDirection(),
      "toggle-tiling": () => this._toggleTiling(),
      "toggle-fullscreen": () => this._toggleFullscreenFocused(),
      "toggle-minimize": () => this._toggleMinimizeFocused(),
      "close-window": () => this._closeFocused(),

      "toggle-recent-workspace": () => this._previousWorkspace?.activate(global.get_current_time()),

      ...Array.from({ length: 9 }).reduce((acc, _, idx) => {
        acc[`switch-workspace-${idx + 1}`] = () => this._switchToWorkspace(idx);
        acc[`move-to-workspace-${idx + 1}`] = () => this._moveFocusedToWorkspace(idx);
        return acc;
      }, {}),
    };
  }

  _getFocusedNode() {
    const mw = global.display?.focus_window;
    if (!mw || !this._tree) return null;
    return this._tree.findNodeByWindowId(String(mw.get_id()));
  }

  _directionalFocus(direction) {
    const node = this._getFocusedNode();
    if (!node || !node.parent) return;

    const siblings = node.parent.children.filter((c) => c.isShown());
    const idx = siblings.indexOf(node);
    const targetIdx = idx + direction;

    if (targetIdx >= 0 && targetIdx < siblings.length) {
      const target = siblings[targetIdx];
      const win = target.type === NODE_TYPES.WINDOW ? target.window : this._tree.getWindows(target)[0]?.window;
      if (win && typeof win.activate === "function") {
        win.activate(global.get_current_time());
      }
    }
  }

  _directionalSwap(direction) {
    const mw = global.display?.focus_window;
    if (mw && this._floatingWindowIds.has(String(mw.get_id()))) {
      this._moveFloatingWindow(mw, direction);
      return;
    }

    const node = this._getFocusedNode();
    if (!node || !node.parent) return;

    const siblings = node.parent.children.filter((c) => c.isShown());
    const idx = siblings.indexOf(node);
    const targetIdx = idx + (direction === "left" || direction === "up" ? -1 : 1);

    if (targetIdx >= 0 && targetIdx < siblings.length) {
      const target = siblings[targetIdx];
      this._tree.swapNodes(node, target);
      this._queueTileAll();
    }
  }

  _moveFloatingWindow(mw, direction) {
    if (typeof mw.get_frame_rect !== "function") return;
    const rect = mw.get_frame_rect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    const wsIdx = resolveWorkspaceIndex(mw, global.display);
    const monIdx = resolveMonitorForWindow(mw, global.display);
    const next = moveFloatingRect(rect, direction, this._getWorkArea(wsIdx, monIdx));

    try {
      if (typeof mw.move_frame === "function") {
        mw.move_frame(true, next.x, next.y);
      }
    } catch (err) {}
  }

  _resizeFloatingWindow(mw, delta, isWidth) {
    if (typeof mw.get_frame_rect !== "function") return;
    const rect = mw.get_frame_rect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    const wsIdx = resolveWorkspaceIndex(mw, global.display);
    const monIdx = resolveMonitorForWindow(mw, global.display);
    const next = resizeFloatingRect(rect, delta, isWidth, this._getWorkArea(wsIdx, monIdx));

    try {
      if (typeof mw.move_frame === "function") {
        mw.move_frame(true, next.x, next.y);
      }
      if (typeof mw.move_resize_frame === "function") {
        mw.move_resize_frame(true, next.x, next.y, next.width, next.height);
      }
    } catch (err) {}
  }

  _resizeFocused(delta, isWidth) {
    const mw = global.display?.focus_window;
    if (mw && this._floatingWindowIds.has(String(mw.get_id()))) {
      this._resizeFloatingWindow(mw, delta, isWidth);
      return;
    }

    const node = this._getFocusedNode();
    if (!node) return;

    const target = findContainerToResize(node, isWidth);
    if (target) {
      resizeTilingNode(target, delta, 0.05);
      this._queueTileAll();
    }
  }

  _toggleFloatingFocused() {
    const mw = global.display?.focus_window;
    if (!mw || !this._isWindowTileable(mw)) return;

    const winId = String(mw.get_id());
    const wsIdx = resolveWorkspaceIndex(mw, global.display);
    const isCurrentlyTiled = Boolean(this._tree?.findNodeByWindowId(winId)) && !this._floatingWindowIds.has(winId);

    if (isCurrentlyTiled) {
      // Float and center window
      this._floatingWindowIds.add(winId);
      this._removeWindow(mw);
      try {
        const monIdx = resolveMonitorForWindow(mw, global.display);
        const workArea = this._getWorkArea(wsIdx, monIdx);
        const floatWidth = Math.min(1100, Math.round(workArea.width * 0.65));
        const floatHeight = Math.min(750, Math.round(workArea.height * 0.75));
        const floatX = workArea.x + Math.round((workArea.width - floatWidth) / 2);
        const floatY = workArea.y + Math.round((workArea.height - floatHeight) / 2);
        if (mw.maximized_horizontally && mw.maximized_vertically) {
          unmaximizeWindow(mw);
        }
        if (typeof mw.move_frame === "function") {
          mw.move_frame(true, floatX, floatY);
        }
        if (typeof mw.move_resize_frame === "function") {
          mw.move_resize_frame(true, floatX, floatY, floatWidth, floatHeight);
        }
      } catch (err) {}
      this._tileWorkspace(wsIdx);
    } else {
      // Return window to tiling grid immediately
      this._floatingWindowIds.delete(winId);
      this._ensureWindowTracked(mw);
      this._syncWindowToTree(mw);
      this._tileWorkspace(wsIdx);
    }
    this._updateOpacity();
  }

  _toggleSplitDirection() {
    const node = this._getFocusedNode();
    if (!node || !node.parent) return;

    const parent = node.parent;
    parent.layout =
      parent.layout === LAYOUT_TYPES.HSPLIT
        ? LAYOUT_TYPES.VSPLIT
        : LAYOUT_TYPES.HSPLIT;
    this._queueTileAll();
  }
  _toggleTiling() {
    if (!this._settings) return;
    const current = this._settings.get_boolean("tiling-enabled");
    this._settings.set_boolean("tiling-enabled", !current);
  }

  _toggleFullscreenFocused() {
    const mw = global.display?.focus_window;
    if (!mw) return;
    if (typeof mw.is_fullscreen === "function" && mw.is_fullscreen()) {
      mw.unmake_fullscreen();
    } else if (typeof mw.make_fullscreen === "function") {
      mw.make_fullscreen();
    }
    this._queueTileAll();
    this._updateOpacity();
  }

  _toggleMinimizeFocused() {
    const mw = global.display?.focus_window;
    if (mw && typeof mw.minimize === "function") {
      mw.minimize();
    }
  }

  _closeFocused() {
    const mw = global.display?.focus_window;
    if (mw && typeof mw.delete === "function") {
      mw.delete(global.get_current_time());
    }
  }

  _switchToWorkspace(index) {
    const wsManager = global.display?.get_workspace_manager();
    if (!wsManager) return;
    const ws = wsManager.get_workspace_by_index(index);
    if (ws && typeof ws.activate === "function") {
      ws.activate(global.get_current_time());
    }
  }

  _moveFocusedToWorkspace(targetWsIndex) {
    const mw = global.display?.focus_window;
    if (!mw) return;

    const wsManager = global.display?.get_workspace_manager();
    if (!wsManager) return;

    const targetWs = wsManager.get_workspace_by_index(targetWsIndex);
    if (!targetWs || wsManager.get_active_workspace_index() === targetWsIndex) return;
    if (mw.is_always_on_all_workspaces?.()) return;
    if (this._isSharedWindow(mw)) return;

    // @ts-expect-error the Shell type declares its UI Workspace widget for a Meta.Workspace
    Main.wm.actionMoveWindow(mw, targetWs);
  }
}

function unmaximizeWindow(mw) {
  if (typeof mw.is_maximized === "function") mw.unmaximize();
  else mw.unmaximize(Meta.MaximizeFlags.BOTH);
}

function ShellModeSafe() {
  if (typeof Shell !== "undefined" && Shell?.ActionMode) {
    return Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;
  }
  return 3;
}
