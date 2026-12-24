/**
 * GlazeWM GNOME Shell Extension.
 * Standalone tiling window manager providing BSP tiling, proportional resizing,
 * 80% unfocused opacity, and native keybindings.
 */

import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import GLib from "gi://GLib";
import {
  Tree,
  NODE_TYPES,
  LAYOUT_TYPES,
  resizeTilingNode,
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

export default class GlazeWMExtension extends Extension {
  enable() {
    this._settings = this.getSettings("org.gnome.shell.extensions.glazewm");
    this._signals = [];
    this._trackedWindows = new Map();
    this._pipWindows = new Map();
    this._floatingWindowIds = new Set();
    this._tileIdleId = 0;
    this._lastFocusedNode = null;
    this._previousWorkspaceIndex = 0;
    this._activeWorkspaceIndex = 0;
    // Initialize BSP Tree
    this._tree = new Tree();
    this._ensureWorkspaces();

    // Initialize Keybindings
    this._keybindings = new KeybindingManager({
      settings: this._settings,
      wm: Main.wm,
      handlers: this._createKeybindingHandlers(),
      shellMode: ShellModeSafe(),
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
      this._updateOpacity();
    });

    if (global.window_manager) {
      this._connectSignal(global.window_manager, "map", (_, actor) => {
        this._watchPipWindow(actor?.meta_window, actor);
        this._queueTileAll();
      });
    }

    if (Main.wm) {
      this._connectSignal(Main.wm, "minimize", () => {
        this._queueTileAll();
      });
      this._connectSignal(Main.wm, "unminimize", () => {
        this._queueTileAll();
      });
    }

    this._connectSignal(display, "window-created", (_, metaWindow) => {
      this._trackWindow(metaWindow);
    });
    this._connectSignal(display, "window-entered-monitor", (_, monitorIndex, metaWindow) => {
      if (!metaWindow || !isWindowTileable(metaWindow)) return;
      this._rebuildTree();
      this._queueTileAll();
    });
    const wsManager = display.get_workspace_manager();
    if (wsManager) {
      this._activeWorkspaceIndex = wsManager.get_active_workspace_index();
      this._previousWorkspaceIndex = this._activeWorkspaceIndex;

      this._connectSignal(wsManager, "active-workspace-changed", () => {
        const current = wsManager.get_active_workspace_index();
        if (current !== this._activeWorkspaceIndex) {
          this._previousWorkspaceIndex = this._activeWorkspaceIndex;
          this._activeWorkspaceIndex = current;
        }
        this._rebuildTree();
        const primaryMonIdx = global.display?.get_primary_monitor?.() ?? this._getMonitorIndices()[0] ?? 0;
        const monNode = this._getMonitorNode(current, primaryMonIdx);
        if (monNode) {
          const wins = this._tree.getWindows(monNode);
          const firstWin = wins[0]?.window;
          if (firstWin && (typeof firstWin.is_alive !== "function" || firstWin.is_alive())) {
            if (typeof firstWin.activate === "function") {
              firstWin.activate(global.get_current_time());
            }
          }
        }
        this._queueTileAll();
        this._updateOpacity();
      });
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

    // Initial tiling and opacity pass
    this._rebuildTree();
    this._queueTileAll();
    this._updateOpacity();
  }

  disable() {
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
        this._releasePipWindow(info);
      }
      this._pipWindows.clear();
      this._pipWindows = null;
    }

    if (this._trackedWindows) {
      for (const [winId, info] of this._trackedWindows) {
        try {
          const mw = info.window;
          if (info.unmanagedId) mw.disconnect(info.unmanagedId);
          if (info.sizeChangedId) mw.disconnect(info.sizeChangedId);
          if (info.wsChangedId) mw.disconnect(info.wsChangedId);
          if (info.titleNotifyId) mw.disconnect(info.titleNotifyId);
          if (info.aboveNotifyId) mw.disconnect(info.aboveNotifyId);
          if (info.onAllWsNotifyId) mw.disconnect(info.onAllWsNotifyId);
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

    // Clean up tree and state
    this._floatingWindowIds.clear();
    this._lastFocusedNode = null;
    this._tree = null;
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

  _ensureWorkspaces() {
    if (!this._tree) return;
    const numWorkspaces = 9;
    const monitorIndices = this._getMonitorIndices();

    for (let i = 0; i < numWorkspaces; i++) {
      const wsId = `ws-${i}`;
      let wsNode = this._tree.findNode(
        (n) => n.type === NODE_TYPES.WORKSPACE && n.id === wsId
      );
      if (!wsNode) {
        wsNode = this._tree.createNode(
          this._tree.root,
          NODE_TYPES.WORKSPACE,
          wsId,
          LAYOUT_TYPES.HSPLIT
        );
      }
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

  _getWorkspaceNode(workspaceIndex) {
    this._ensureWorkspaces();
    const wsId = `ws-${workspaceIndex}`;
    return this._tree.findNode(
      (n) => n.type === NODE_TYPES.WORKSPACE && n.id === wsId
    );
  }

  _getMonitorNode(workspaceIndex, monitorIndex) {
    this._ensureWorkspaces();
    const wsNode = this._getWorkspaceNode(workspaceIndex);
    if (!wsNode) return null;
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
                if (typeof w.is_alive === "function" && !w.is_alive()) continue;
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
      .filter((mw) => Boolean(mw) && (typeof mw.is_alive !== "function" || mw.is_alive()));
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
    if (!metaWindow || !isWindowTileable(metaWindow)) return;
    const winId = String(metaWindow.get_id());
    if (this._trackedWindows?.has(winId)) return;

    let sizeChangedId = 0;
    let wsChangedId = 0;
    let titleNotifyId = 0;
    let aboveNotifyId = 0;
    let onAllWsNotifyId = 0;
    const trackedInfo = {
      unmanagedId: 0,
      sizeChangedId: 0,
      wsChangedId: 0,
      titleNotifyId: 0,
      aboveNotifyId: 0,
      onAllWsNotifyId: 0,
      addedFloatingId: false,
      window: metaWindow,
    };

    const unmanagedId = metaWindow.connect("unmanaged", () => {
      metaWindow.disconnect(unmanagedId);
      if (sizeChangedId) metaWindow.disconnect(sizeChangedId);
      if (wsChangedId) metaWindow.disconnect(wsChangedId);
      if (titleNotifyId) metaWindow.disconnect(titleNotifyId);
      if (aboveNotifyId) metaWindow.disconnect(aboveNotifyId);
      if (onAllWsNotifyId) metaWindow.disconnect(onAllWsNotifyId);
      this._trackedWindows?.delete(winId);
      if (trackedInfo.addedFloatingId) this._floatingWindowIds?.delete(winId);
      this._removeWindow(metaWindow);
    });

    const checkAndHandlePip = () => {
      if (!isPictureInPictureWindow(metaWindow)) return;
      if (titleNotifyId) { metaWindow.disconnect(titleNotifyId); titleNotifyId = 0; }
      if (aboveNotifyId) { metaWindow.disconnect(aboveNotifyId); aboveNotifyId = 0; }
      if (onAllWsNotifyId) { metaWindow.disconnect(onAllWsNotifyId); onAllWsNotifyId = 0; }
      if (!this._floatingWindowIds?.has(winId)) {
        this._floatingWindowIds?.add(winId);
        trackedInfo.addedFloatingId = true;
      }
      this._removeWindow(metaWindow);
      this._queueTileAll();
    };

    titleNotifyId = metaWindow.connect("notify::title", checkAndHandlePip);
    aboveNotifyId = metaWindow.connect("notify::above", checkAndHandlePip);
    onAllWsNotifyId = metaWindow.connect("notify::on-all-workspaces", checkAndHandlePip);

    sizeChangedId = metaWindow.connect("size-changed", () => {
      if (typeof metaWindow.get_frame_rect === "function") {
        const r = metaWindow.get_frame_rect();
        if (r && r.width > 0 && r.height > 0) {
          if (sizeChangedId) {
            metaWindow.disconnect(sizeChangedId);
            sizeChangedId = 0;
          }
          this._queueTileAll();
        }
      }
    });

    wsChangedId = metaWindow.connect("workspace-changed", () => {
      this._rebuildTree();
      const wsManager = global.display?.get_workspace_manager();
      const activeWs = wsManager ? wsManager.get_active_workspace_index() : 0;
      const targetWs = resolveWorkspaceIndex(metaWindow, global.display);
      this._tileWorkspace(activeWs);
      if (targetWs !== activeWs) {
        this._tileWorkspace(targetWs);
      }
    });

    Object.assign(trackedInfo, {
      unmanagedId,
      sizeChangedId,
      wsChangedId,
      titleNotifyId,
      aboveNotifyId,
      onAllWsNotifyId,
    });
    this._trackedWindows?.set(winId, trackedInfo);
  }

  _syncWindowToTree(metaWindow) {
    if (!metaWindow || !this._tree || !isWindowTileable(metaWindow)) return;
    const winId = String(metaWindow.get_id());
    if (this._floatingWindowIds.has(winId)) return;

    const wsIndex = resolveWorkspaceIndex(metaWindow, global.display);
    const monIndex = resolveMonitorForWindow(metaWindow, global.display);
    const monNode = this._getMonitorNode(wsIndex, monIndex);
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
        this._tree.removeNode(winNode);
        winNode = this._tree.insertWindow(monNode, winId);
        winNode.window = metaWindow;
      }
    }
  }

  _trackWindow(metaWindow) {
    if (!metaWindow || !isWindowTileable(metaWindow)) return;
    this._ensureWindowTracked(metaWindow);
    this._syncWindowToTree(metaWindow);
    this._queueTileAll();
  }

  _onWindowCreated(metaWindow) {
    this._trackWindow(metaWindow);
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
      if (this._isTilingEnabled()) {
        this._queueTileAll();
      }
    }
    this._updateOpacity();
  }

  _rebuildTree() {
    if (!this._tree) return;
    const allWindows = this._getAllMetaWindows().filter(isWindowTileable);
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
    if (!this._isTilingEnabled() || !this._tree) return;

    const gapSize = this._getGapSize();
    const monitorIndices = this._getMonitorIndices();

    for (const m of monitorIndices) {
      const monNode = this._getMonitorNode(wsIndex, m);
      if (!monNode || monNode.children.length === 0) continue;

      const workArea = this._getWorkArea(wsIndex, m);
      const rects = computeLayout(monNode, workArea, gapSize);

      for (const [winId, rect] of Object.entries(rects)) {
        const node = this._tree.findNodeByWindowId(winId);
        const mw = node?.window;
        if (!mw) continue;

        // Skip windows that are dead, minimized, or fullscreen
        if (typeof mw.is_alive === "function" && !mw.is_alive()) continue;
        if (typeof mw.is_minimized === "function" && mw.is_minimized()) continue;
        if (mw.minimized) continue;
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

        try {
          if (typeof mw.is_maximized === "function" && mw.is_maximized()) {
            mw.unmaximize();
          }
          if (actor && typeof actor.remove_all_transitions === "function") {
            actor.remove_all_transitions();
          }
          if (typeof mw.move_frame === "function") {
            mw.move_frame(true, rect.x, rect.y);
          }
          if (typeof mw.move_resize_frame === "function") {
            mw.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
          }
        } catch (err) {
          // Guard against any transient Mutter window state changes
        }
      }
    }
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
      if (this._floatingWindowIds.has(String(mw.get_id()))) {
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

      "toggle-recent-workspace": () => this._switchToWorkspace(this._previousWorkspaceIndex),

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
    if (typeof mw.is_alive === "function" && !mw.is_alive()) return null;
    return this._tree.findNodeByWindowId(String(mw.get_id()));
  }

  _directionalFocus(direction) {
    const node = this._getFocusedNode();
    if (!node || !node.parent) return;

    const siblings = node.parent.children;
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

    const siblings = node.parent.children;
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
    if (!mw || !isWindowTileable(mw)) return;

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
        if (typeof mw.is_maximized === "function" && mw.is_maximized()) {
          mw.unmaximize();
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

    const currentWsIndex = wsManager.get_active_workspace_index();
    const targetWs = wsManager.get_workspace_by_index(targetWsIndex);
    if (!targetWs || typeof mw.change_workspace !== "function") return;

    mw.change_workspace(targetWs);

    const winId = String(mw.get_id());
    const oldNode = this._tree.findNodeByWindowId(winId);
    if (oldNode) {
      this._tree.removeNode(oldNode);
    }

    const monIndex = resolveMonitorForWindow(mw, global.display);
    const targetMonNode = this._getMonitorNode(targetWsIndex, monIndex);
    if (targetMonNode) {
      const newNode = this._tree.insertWindow(targetMonNode, winId);
      newNode.window = mw;
    }

    // Focus remaining window on current workspace so it's not left empty/unfocused
    const currentMonNode = this._getMonitorNode(currentWsIndex, monIndex);
    if (currentMonNode) {
      const remainingWins = this._tree.getWindows(currentMonNode);
      const nextFocus = remainingWins[0]?.window;
      if (nextFocus && (typeof nextFocus.is_alive !== "function" || nextFocus.is_alive())) {
        if (typeof nextFocus.activate === "function") {
          nextFocus.activate(global.get_current_time());
        }
      }
    }
    // Retile both source workspace and destination workspace
    this._tileWorkspace(currentWsIndex);
    this._tileWorkspace(targetWsIndex);
    this._updateOpacity();
  }
}

function ShellModeSafe() {
  if (typeof Shell !== "undefined" && Shell?.ActionMode) {
    return Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;
  }
  return 3;
}
