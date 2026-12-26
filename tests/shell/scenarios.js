// One entry per behaviour. Run all with `make test-shell`, one with `tests/shell/run.sh <name>`.
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Meta from "gi://Meta";
import {
  check, close, drag, extension, focus, goTo, hold, opacity, open, press, rect, row, settle, start, stop, tell, win, windows,
} from "./harness.js";

const scenarios = {
  async close() {
    for (const name of ["A", "B", "C"]) await open(name);
    await check("new windows share the row equally", () => row("A", "B", "C"), "A 33 | B 33 | C 33");
    await close("B");
    await check("closing a window hands its space to the others", () => row("A", "C"), "A 50 | C 50");
    await close("C");
    await check("the last window fills the monitor", () => row("A"), "A 100");
  },

  async dialogs() {
    await open("Main");
    await open("Other");
    await press("alt", "p");
    await open("Modal", { parent: "Main", modal: true, w: 300, h: 150 });
    await check("a modal dialog leaves the layout alone", () => row("Main", "Other"), "Main 45 | Other 55");
    await close("Modal");
    await open("Tool", { parent: "Main", w: 300, h: 150 });
    await check("so does a dialog that is not modal", () => row("Main", "Other"), "Main 45 | Other 55");
    await check("and it keeps its own size", () => rect("Tool").split(" ")[1], "300x150");
  },

  async minimize() {
    for (const name of ["A", "B", "C"]) await open(name);
    await goTo("A");
    win("B").minimize();
    await check("minimizing an unfocused window closes the gap", () => row("A", "C"), "A 50 | C 50");
    await press("alt", "l");
    await check("Alt+L skips the minimized window", () => [focus(), win("B").minimized], ["C", true]);
    await press("alt", "u");
    await check("resizing only trades space with visible windows", () => row("A", "C"), "A 55 | C 45");
    await press("alt", "shift", "j");
    await check("so does swapping", () => row("A", "C"), "C 55 | A 45");
    win("B").unminimize();
    await check("a restored window gets its place and size back", () => row("A", "B", "C"), "C 37 | B 33 | A 30");
  },

  async minimizeKeepsSizes() {
    for (const name of ["A", "B", "C"]) await open(name);
    win("B").minimize();
    await settle();
    win("B").unminimize();
    await check("minimize and restore changes nothing", () => row("A", "B", "C"), "A 33 | B 33 | C 33");
  },

  async switchWorkspace() {
    for (const name of ["A", "B", "C"]) await open(name);
    await goTo("B");
    await press("alt", "2");
    await check("Alt+2 shows workspace 2", () => global.workspace_manager.get_active_workspace_index(), 1);
    await press("alt", "1");
    await check("focus returns to the last used window", focus, "B");
    win("A").minimize();
    await goTo("C");
    await press("alt", "2");
    await press("alt", "1");
    await check("a minimized window stays minimized", () => [win("A").minimized, focus()], [true, "C"]);
  },

  async mouseResize() {
    for (const name of ["A", "B", "C"]) await open(name);
    await goTo("B");
    await drag(2, [800, 360], [900, 360]);
    await check("the border stays where the mouse let go", () => row("A", "B", "C"), "A 33 | B 41 | C 25");
    await drag(2, [450, 360], [400, 360]);
    await check("on the left side too", () => row("A", "B", "C"), "A 29 | B 45 | C 25");
    await goTo("C");
    await check("sizes survive a focus change", () => row("A", "B", "C"), "A 29 | B 45 | C 25");
    await close("C");
    await press("alt", "v");
    await goTo("A");
    await drag(2, [640, 290], [640, 190]); // A is 266 high here: its 29 : 45 share of 676
    await check("and it works in a column", () => [rect("A"), rect("B")], ["4,36 1272x166", "4,206 1272x510"]);
  },

  async mouseDrag() {
    await open("A");
    await open("B");
    await drag(1, [300, 400], [900, 400]);
    await check("dropping a tile on another swaps them", () => row("A", "B"), "B 50 | A 50");
    await drag(1, [900, 400], [960, 450]);
    await check("dropping it over its own place snaps back", () => row("A", "B"), "B 50 | A 50");
    await drag(1, [900, 400], [0, 400]);
    await check("dropping it at the screen edge makes it the first tile", () => row("A", "B"), "A 50 | B 50");
    await drag(1, [300, 400], [1900, 400], () =>
      check("it follows the mouse until then", () => rect("A"), "1604,36 634x680"));
    await check("dropping it on the other monitor tiles it there", () => [row("B"), row("A")], ["B 100", "A 100"]);
  },

  async dragToMaximize() {
    await open("A");
    await open("B");
    await drag(1, [300, 400], [300, 0]);
    await goTo("B");
    await check("a tile dropped at the top edge is maximized", () => win("A").is_maximized(), true);
    await tell("unmaximize", "A");
    await check("and goes back to its tile", () => row("A", "B"), "A 50 | B 50");
  },

  async pageTitle() {
    const title = "How to use Picture in Picture - Google Chrome";
    await open("A");
    await open("B");
    await tell("retitle", "B", { title });
    await check("a page about PiP does not untile the browser", () => row("A", title), `A 50 | ${title} 50`);
  },

  async maximize() {
    await open("A");
    await open("B");
    await goTo("A");
    await tell("maximize", "A");
    await goTo("B");
    await check("a maximized window stays maximized when focus moves", () => win("A").is_maximized(), true);
    win("A").move_to_monitor(1);
    await check("and when it changes monitor", () => [win("A").get_monitor(), win("A").is_maximized()], [1, true]);
    win("A").move_to_monitor(0);
    await settle();
    await tell("unmaximize", "A");
    await check("and goes back to a tile", () => row("A", "B"), "B 50 | A 50");
    await open("C", { maximized: true });
    await check("a window that opens maximized is tiled", () => row("A", "B", "C"), "B 33 | C 33 | A 33");
    await goTo("C");
    await tell("maximize", "C");
    await check("a client maximized after tiling stays maximized", () => win("C").is_maximized(), true);
    await press("alt", "shift", "space");
    await check("floating a focused maximized client unmaximizes and centers it", () => [
      win("C").is_maximized(),
      rect("C"),
      focus(),
      row("A", "B"),
    ], [false, "224,118 832x516", "C", "B 50 | A 50"]);
  },

  async fullscreen() {
    for (const name of ["A", "B", "C"]) await open(name);
    await tell("fullscreen", "C");
    await check("the app is fullscreen", () => win("C").is_fullscreen(), true);
    await close("B");
    await tell("unfullscreen", "C");
    await check("leaving fullscreen fits the current layout", () => row("A", "C"), "A 50 | C 50");
  },

  async shortcuts() {
    const wm = new Gio.Settings({ schema_id: "org.gnome.desktop.wm.keybindings" });
    wm.set_value("toggle-fullscreen", new GLib.Variant("as", []));
    wm.set_value("move-to-workspace-2", new GLib.Variant("as", []));
    await settle();

    await open("A");
    await open("B");
    await goTo("B");
    await press("alt", "f");
    await check("Alt+F makes the focused window fullscreen", () => win("B").is_fullscreen(), true);
    await press("alt", "f");
    await check("Alt+F leaves fullscreen again", () => win("B").is_fullscreen(), false);
    await press("alt", "shift", "2");
    await check("Alt+Shift+2 moves the focused window and follows it", () => [
      global.workspace_manager.get_active_workspace_index(),
      win("B").get_workspace().index(),
      focus(),
      row("B"),
    ], [1, 1, "B", "B 100"]);
    await press("alt", "1");
    await check("the source workspace still fills its monitor", () => [focus(), row("A")], ["A", "A 100"]);

    await press("alt", "2");
    await goTo("B");
    await press("alt", "shift", "space");
    await check("B is floating", () => extension._floatingWindowIds.has(String(win("B").get_id())), true);
    const floatingRect = rect("B");
    await press("alt", "shift", "1");
    await check("moving a floating window back follows it without tiling it", () => [
      global.workspace_manager.get_active_workspace_index(),
      win("B").get_workspace().index(),
      focus(),
      extension._floatingWindowIds.has(String(win("B").get_id())),
      Boolean(extension._tree.findNodeByWindowId(String(win("B").get_id()))),
      rect("B"),
      row("A"),
    ], [0, 0, "B", true, false, floatingRect, "A 100"]);

    wm.set_value("toggle-fullscreen", new GLib.Variant("as", ["<Alt>f"]));
    wm.set_value("move-to-workspace-2", new GLib.Variant("as", ["<Alt><Shift>2"]));
    await settle();
    await press("alt", "f");
    await check("Alt+F toggles fullscreen with both bindings present", () => win("B").is_fullscreen(), true);
    await press("alt", "f");
    await check("Alt+F toggles it back with both bindings present", () => win("B").is_fullscreen(), false);
    await press("alt", "shift", "2");
    await check("Alt+Shift+2 still moves and focuses the window", () => [
      global.workspace_manager.get_active_workspace_index(),
      win("B").get_workspace().index(),
      focus(),
      extension._floatingWindowIds.has(String(win("B").get_id())),
    ], [1, 1, "B", true]);

    await press("alt", "1");
    await goTo("A");
    extension.disable();
    await settle();
    await press("alt", "f");
    await check("GNOME's fullscreen binding works while GlazeWM is disabled", () => win("A").is_fullscreen(), true);
    await press("alt", "f");
    await check("and toggles back while GlazeWM is disabled", () => win("A").is_fullscreen(), false);
    await press("alt", "shift", "2");
    await check("GNOME's move binding works while GlazeWM is disabled", () => [
      global.workspace_manager.get_active_workspace_index(),
      win("A").get_workspace().index(),
      focus(),
    ], [1, 1, "A"]);
  },

  async holdKeys() {
    new Gio.Settings({ schema_id: "org.gnome.desktop.wm.keybindings" })
      .set_value("close", new GLib.Variant("as", []));
    await settle();
    for (const name of ["A", "B", "C"]) await open(name);
    await goTo("B");
    const share = (title) => {
      const area = global.workspace_manager.get_active_workspace().get_work_area_for_monitor(win(title).get_monitor());
      return win(title).get_frame_rect().width / (area.width - 4 * 4);
    };
    const before = share("B");
    await hold(1200, "alt", "p");
    await check("holding Alt+P repeats the resize", () => share("B") - before > 0.07, true);
    await hold(1200, "alt", "shift", "q");
    await check("holding Alt+Shift+Q closes only the focused window", () => [
      Boolean(win("B")),
      windows().length,
    ], [false, 2]);
    const next = focus();
    await press("alt", "shift", "q");
    await check("a fresh press closes one more window", () => [Boolean(win(next)), windows().length], [false, 1]);
  },

  async sharedMonitor() {
    new Gio.Settings({ schema_id: "org.gnome.mutter" })
      .set_value("workspaces-only-on-primary", new GLib.Variant("b", true));
    await settle();

    await open("A");
    await open("B");
    win("A").move_to_monitor(1);
    await settle();
    win("B").move_to_monitor(1);
    await settle();
    await check("windows on the shared monitor report sticky", () => [
      win("A").get_monitor(), win("B").get_monitor(),
      win("A").is_on_all_workspaces(), win("B").is_on_all_workspaces(),
    ], [1, 1, true, true]);

    const node = (title) => extension._tree.findNodeByWindowId(String(win(title).get_id()));
    const parent = node("A")?.parent;
    const state = () => {
      const a = node("A");
      const b = node("B");
      if (!a || !b) return null;
      return [
        rect("A"), rect("B"), row("A", "B"),
        Math.round(a.percent * 100), Math.round(b.percent * 100),
        a.parent === parent && b.parent === parent,
        a.parent.children.indexOf(a) < a.parent.children.indexOf(b),
      ];
    };
    const area = global.workspace_manager.get_active_workspace().get_work_area_for_monitor(1);
    const usable = area.width - 3 * 4;
    const left = Math.round(usable * 0.5);
    const right = usable - left;
    await check("both tile on the shared monitor", () => [
      global.workspace_manager.get_active_workspace_index(),
      row("A", "B"),
      rect("A"), rect("B"),
      Math.round(node("A")?.percent * 100), Math.round(node("B")?.percent * 100),
      node("A")?.parent?.id,
      node("B")?.parent === node("A")?.parent,
      node("A")?.parent?.parent?.id,
    ], [
      0, "A 50 | B 50",
      `${area.x + 4},${area.y + 4} ${left}x${area.height - 8}`,
      `${area.x + 4 + left + 4},${area.y + 4} ${right}x${area.height - 8}`,
      50, 50, "mon-1", true, "shared-monitors",
    ]);

    await goTo("A");
    await press("alt", "p");
    await check("the shared row resizes to an unequal split", () => [
      row("A", "B"),
      Math.round(node("A")?.percent * 100),
      Math.round(node("B")?.percent * 100),
    ], ["A 55 | B 45", 55, 45]);
    await press("alt", "shift", "l");
    await check("the shared row swaps windows", () => row("A", "B"), "B 55 | A 45");

    const edited = state();
    await press("alt", "2");
    await check("shared layout survives switching to workspace 2", () => [
      global.workspace_manager.get_active_workspace_index(),
      state(),
    ], [1, edited]);
    await press("alt", "1");
    await check("shared layout survives switching back to workspace 1", () => [
      global.workspace_manager.get_active_workspace_index(),
      state(),
    ], [0, edited]);

    await open("Base");
    await open("Pin");
    win("Pin").stick();
    await open("Picture in picture", { w: 320, h: 180 });
    await press("alt", "2");
    await press("alt", "1");
    await check("a pinned window and a real PiP occupy no tiles on the primary", () => [
      row("Base"),
      Boolean(extension._tree.findNodeByWindowId(String(win("Base").get_id()))),
      Boolean(extension._tree.findNodeByWindowId(String(win("Pin").get_id()))),
      Boolean(extension._tree.findNodeByWindowId(String(win("Picture in picture").get_id()))),
      win("Pin").is_on_all_workspaces(),
      win("Picture in picture").is_above(),
      win("Picture in picture").is_on_all_workspaces(),
    ], ["Base 100", true, false, false, true, true, true]);

    win("Pin").move_to_monitor(1);
    await check("the pinned window gets a tile on the shared monitor", () => [
      win("Pin").get_monitor(),
      Boolean(extension._tree.findNodeByWindowId(String(win("Pin").get_id()))),
      !row("A", "B", "Pin").startsWith("not a full row"),
    ], [1, true, true]);
    win("Pin").move_frame(true, 50, 50); // GNOME drops the pin here, so it is an ordinary window again
    await check("back on the primary it joins the row there", () => [
      win("Pin").is_on_all_workspaces(),
      row("Base", "Pin"),
    ], [false, "Base 50 | Pin 50"]);

    await close("A");
    await check("the remaining window on the shared monitor fills it", () => row("B"), "B 100");
  },

  async recentWorkspace() {
    const mgr = global.workspace_manager;
    const ws = (i) => mgr.get_workspace_by_index(i);
    const list = () => [...Array(mgr.get_n_workspaces()).keys()].map(ws);
    new Gio.Settings({ schema_id: "org.gnome.mutter" })
      .set_value("dynamic-workspaces", new GLib.Variant("b", true));
    await settle();

    await open("A");
    await open("B");
    win("B").change_workspace(ws(1));
    await settle();
    await open("C");
    win("C").change_workspace(ws(2));
    await check("three workspaces hold one window each", () => [
      mgr.get_n_workspaces(),
      list().map((w) => global.display.get_tab_list(Meta.TabList.NORMAL, w).map((x) => x.get_title()).join(",")),
    ], [4, ["A", "B", "C", ""]]);
    const first = ws(0), second = ws(1), third = ws(2);

    second.activate(global.get_current_time());
    await settle();
    third.activate(global.get_current_time());
    await settle();
    await press("alt", "y");
    await check("Alt+Y returns to the previous workspace", () => mgr.get_active_workspace() === second, true);
    await press("alt", "y");
    await check("and toggles between the two", () => mgr.get_active_workspace() === third, true);

    await close("A");
    await check("closing A removes the first workspace and shifts the others", () => {
      const workspaces = list();
      return [
        mgr.get_n_workspaces(),
        workspaces.includes(first),
        workspaces.includes(second),
        second.index(),
        third.index(),
        mgr.get_active_workspace() === third,
      ];
    }, [3, false, true, 0, 1, true]);
    await press("alt", "y");
    await check("the recent shortcut follows the shifted workspace", () => mgr.get_active_workspace() === second, true);
    await press("alt", "y");
    await check("toggling back returns to the other shifted workspace", () => mgr.get_active_workspace() === third, true);
    second.activate(global.get_current_time());
    await settle();
    await check("a direct switch lands on the shifted second workspace", () => [
      mgr.get_active_workspace() === second,
      second.index(),
    ], [true, 0]);
    await press("alt", "y");
    await check("after the active workspace shifted and we switched, recent is the workspace just left", () => [
      mgr.get_active_workspace() === third,
      third.index(),
    ], [true, 1]);
    await press("alt", "y");
    await check("toggling again returns to the shifted recent workspace", () => mgr.get_active_workspace() === second, true);
  },

  async recentWorkspaceRemoved() {
    const mgr = global.workspace_manager;
    const ws = (i) => mgr.get_workspace_by_index(i);
    const list = () => [...Array(mgr.get_n_workspaces()).keys()].map(ws);
    new Gio.Settings({ schema_id: "org.gnome.mutter" })
      .set_value("dynamic-workspaces", new GLib.Variant("b", true));
    await settle();

    await open("A");
    await open("B");
    win("B").change_workspace(ws(1));
    await settle();
    await check("two workspaces hold one window each", () => [
      mgr.get_n_workspaces(),
      win("A").get_workspace().index(),
      win("B").get_workspace().index(),
    ], [3, 0, 1]);
    const first = ws(0), second = ws(1), trailing = ws(2);

    trailing.activate(global.get_current_time());
    await settle();
    second.activate(global.get_current_time());
    await settle();
    await check("the empty trailing workspace is recent and the second is active", () => [
      mgr.get_active_workspace() === second,
      mgr.get_active_workspace_index(),
    ], [true, 1]);

    mgr.remove_workspace(trailing, global.get_current_time());
    await check("the recent empty workspace is removed and replaced", () => {
      const workspaces = list();
      return [
        mgr.get_n_workspaces(),
        workspaces.includes(trailing),
        workspaces.includes(second),
        mgr.get_active_workspace() === second,
        mgr.get_active_workspace_index(),
      ];
    }, [3, false, true, true, 1]);
    await press("alt", "y");
    await check("the recent shortcut does nothing when its workspace is gone", () => [
      mgr.get_active_workspace() === second,
      mgr.get_active_workspace_index(),
    ], [true, 1]);

    first.activate(global.get_current_time());
    await settle();
    second.activate(global.get_current_time());
    await settle();
    await check("the first workspace becomes recent while the second is active", () => [
      mgr.get_active_workspace() === second,
      first.index(),
    ], [true, 0]);
    await close("A");
    await check("closing A removes the recent first workspace", () => {
      const workspaces = list();
      return [
        workspaces.includes(first),
        workspaces.includes(second),
        second.index(),
        mgr.get_active_workspace() === second,
      ];
    }, [false, true, 0, true]);
    await press("alt", "y");
    await check("the recent shortcut does nothing after the recent workspace was closed away", () => [
      mgr.get_active_workspace() === second,
      mgr.get_active_workspace_index(),
    ], [true, 0]);
  },

  async recentWorkspaceActiveRemoval() {
    const mgr = global.workspace_manager;
    const ws = (i) => mgr.get_workspace_by_index(i);
    const list = () => [...Array(mgr.get_n_workspaces()).keys()].map(ws);
    new Gio.Settings({ schema_id: "org.gnome.mutter" })
      .set_value("dynamic-workspaces", new GLib.Variant("b", true));
    await settle();

    await open("A");
    await open("B");
    win("B").change_workspace(ws(1));
    await check("two workspaces hold one window each", () => [mgr.get_n_workspaces(), win("A").get_workspace().index(), win("B").get_workspace().index()], [3, 0, 1]);
    const first = ws(0), second = ws(1), empty = ws(2);

    second.activate(global.get_current_time());
    await settle();
    empty.activate(global.get_current_time());
    await settle();
    await check("the empty workspace is active", () => mgr.get_active_workspace() === empty, true);

    mgr.remove_workspace(empty, global.get_current_time());
    await check("removing the active workspace switches to another live one", () => {
      const workspaces = list();
      return [workspaces.includes(empty), mgr.get_active_workspace() === second, workspaces.includes(first), workspaces.includes(second)];
    }, [false, true, true, true]);
    await press("alt", "y");
    await check("the recent shortcut does nothing after the active workspace is removed", () => [
      mgr.get_active_workspace() === second,
      mgr.get_active_workspace_index(),
    ], [true, 1]);
  },

  async recentWorkspaceCountDrop() {
    const mgr = global.workspace_manager;
    const ws = (i) => mgr.get_workspace_by_index(i);
    const mutter = new Gio.Settings({ schema_id: "org.gnome.mutter" });
    mutter.set_value("dynamic-workspaces", new GLib.Variant("b", false));
    mutter.set_value("workspaces-only-on-primary", new GLib.Variant("b", true));
    const wm = new Gio.Settings({ schema_id: "org.gnome.desktop.wm.preferences" });
    wm.set_int("num-workspaces", 4);
    await settle();

    await open("A");
    win("A").move_to_monitor(1);
    await settle();
    await check("a sticky second-monitor window tiles there", () => [
      win("A").get_monitor(),
      win("A").is_on_all_workspaces(),
      row("A"),
    ], [1, true, "A 100"]);

    const removed = ws(3);
    removed.activate(global.get_current_time());
    await settle();
    await check("visiting workspace 4 activates it", () => [
      mgr.get_active_workspace_index(),
      removed.index(),
    ], [3, 3]);
    ws(0).activate(global.get_current_time());
    await settle();
    await check("returning to workspace 1 makes workspace 4 recent", () => [
      mgr.get_active_workspace_index(),
      mgr.get_workspace_by_index(3) === removed,
    ], [0, true]);

    wm.set_int("num-workspaces", 2);
    await check("lowering the workspace count removes the recent workspace", () => [
      mgr.get_n_workspaces(),
      mgr.get_active_workspace_index(),
    ], [2, 0]);
    await press("alt", "y");
    await check("the shell is still alive after Alt+Y", () => [
      global.display.get_n_monitors(),
      win("A").get_monitor(),
      mgr.get_active_workspace_index(),
      mgr.get_n_workspaces(),
    ], [2, 1, 0, 2]);
    await check("the second-monitor window is still tiled", () => [
      row("A"),
      Boolean(extension._tree.findNodeByWindowId(String(win("A").get_id()))),
    ], ["A 100", true]);
  },

  async workspaceReorder() {
    const mgr = global.workspace_manager;
    const ws = (i) => mgr.get_workspace_by_index(i);
    for (const name of ["A", "B", "C", "D", "E", "F"]) await open(name);
    win("C").change_workspace(ws(1));
    win("D").change_workspace(ws(1));
    win("E").change_workspace(ws(2));
    win("F").change_workspace(ws(2));
    await settle();

    await goTo("A");
    for (let i = 0; i < 4; i++) await press("alt", "p");
    await check("workspace 1 is split 70/30", () => row("A", "B"), "A 70 | B 30");
    ws(1).activate(global.get_current_time());
    await settle();
    await goTo("C");
    for (let i = 0; i < 2; i++) await press("alt", "p");
    await check("workspace 2 is split 60/40", () => row("C", "D"), "C 60 | D 40");
    ws(2).activate(global.get_current_time());
    await settle();
    await goTo("E");
    await press("alt", "v");
    await check("workspace 3 is stacked vertically", () => {
      const e = win("E").get_frame_rect();
      const f = win("F").get_frame_rect();
      return [e.x === f.x, e.width === f.width, e.y !== f.y];
    }, [true, true, true]);
    const vertical = [rect("E"), rect("F")];

    ws(0).activate(global.get_current_time());
    await settle();
    const first = ws(0), second = ws(1), third = ws(2);
    let activeChanges = 0;
    const signalId = mgr.connect("active-workspace-changed", () => activeChanges++);
    mgr.reorder_workspace(second, 2);
    await settle();
    mgr.disconnect(signalId);
    await check("reordering an inactive workspace leaves the active one alone", () => [
      activeChanges,
      mgr.get_active_workspace_index(),
      mgr.get_active_workspace() === first,
      ws(1) === third,
      ws(2) === second,
    ], [0, 0, true, true, true]);
    await check("the active row keeps its layout after the reorder", () => row("A", "B"), "A 70 | B 30");

    ws(1).activate(global.get_current_time());
    await settle();
    await check("the moved-up workspace keeps its vertical layout", () => [rect("E"), rect("F")], vertical);
    ws(2).activate(global.get_current_time());
    await settle();
    await check("the moved-down workspace keeps its 60/40 row", () => row("C", "D"), "C 60 | D 40");
    ws(0).activate(global.get_current_time());
    await settle();
    await check("and the first workspace still has 70/30", () => row("A", "B"), "A 70 | B 30");

    mgr.reorder_workspace(first, 1);
    await settle();
    await check("reordering the active workspace moves the active index", () => [
      mgr.get_active_workspace_index(),
      mgr.get_active_workspace() === first,
      ws(1) === first,
    ], [1, true, true]);
    ws(0).activate(global.get_current_time());
    await settle();
    await check("its windows keep the layout on its new index", () => row("A", "B"), "A 70 | B 30");
  },

  async sharedMonitorDynamic() {
    const mgr = global.workspace_manager;
    const ws = (i) => mgr.get_workspace_by_index(i);
    const list = () => [...Array(mgr.get_n_workspaces()).keys()].map(ws);
    const settings = new Gio.Settings({ schema_id: "org.gnome.mutter" });
    settings.set_value("workspaces-only-on-primary", new GLib.Variant("b", true));
    settings.set_value("dynamic-workspaces", new GLib.Variant("b", true));
    await settle();

    await open("A");
    await open("B");
    win("A").move_to_monitor(1);
    await settle();
    win("B").move_to_monitor(1);
    await settle();
    await check("A and B share the second monitor on every workspace", () => [
      win("A").get_monitor(), win("B").get_monitor(),
      win("A").is_on_all_workspaces(), win("B").is_on_all_workspaces(),
    ], [1, 1, true, true]);
    await goTo("A");
    await press("alt", "p");
    await press("alt", "p");
    await check("the shared row is split 60/40", () => row("A", "B"), "A 60 | B 40");
    const shared = [rect("A"), rect("B")];

    await open("C");
    await open("D");
    win("D").change_workspace(ws(1));
    await settle();
    await open("E");
    win("E").change_workspace(ws(1));
    await check("the primary monitor has a workspace on each side", () => [
      mgr.get_n_workspaces(),
      global.display.get_tab_list(Meta.TabList.NORMAL, ws(0)).map((w) => w.get_title()).sort(),
      global.display.get_tab_list(Meta.TabList.NORMAL, ws(1)).map((w) => w.get_title()).sort(),
    ], [3, ["A", "B", "C"], ["A", "B", "D", "E"]]);
    const first = ws(0), second = ws(1);

    second.activate(global.get_current_time());
    await settle();
    await goTo("D");
    await press("alt", "p");
    await press("alt", "p");
    await check("workspace 2 on the primary is split 60/40", () => row("D", "E"), "D 60 | E 40");
    const primary = [rect("D"), rect("E")];

    await close("C");
    await check("closing C removes the first workspace", () => {
      const workspaces = list();
      return [workspaces.includes(first), workspaces.includes(second), second.index()];
    }, [false, true, 0]);
    await check("the shared monitor row survives removing the first workspace", () => [row("A", "B"), rect("A"), rect("B")], ["A 60 | B 40", ...shared]);
    await check("the surviving primary workspace keeps its 60/40 row", () => [row("D", "E"), rect("D"), rect("E")], ["D 60 | E 40", ...primary]);

    mgr.reorder_workspace(second, 1);
    await settle();
    await check("reordering the remaining workspace keeps the shared layout", () => [
      ws(1) === second,
      row("A", "B"),
      rect("A"),
      rect("B"),
    ], [true, "A 60 | B 40", ...shared]);
    await check("and keeps its primary row", () => [row("D", "E"), rect("D"), rect("E")], ["D 60 | E 40", ...primary]);
    await check("the shared windows are still on the second monitor", () => [
      win("A").get_monitor(), win("B").get_monitor(),
      win("A").is_on_all_workspaces(), win("B").is_on_all_workspaces(),
    ], [1, 1, true, true]);
  },

  async reloadDynamicWorkspaces() {
    const mgr = global.workspace_manager;
    const ws = (i) => mgr.get_workspace_by_index(i);
    new Gio.Settings({ schema_id: "org.gnome.mutter" })
      .set_value("dynamic-workspaces", new GLib.Variant("b", true));
    await settle();

    for (const name of ["A", "B", "C", "D"]) await open(name);
    win("C").change_workspace(ws(1));
    await settle();
    win("D").change_workspace(ws(1));
    await settle();
    await check("the first workspace has A and B, the second has C and D", () => [
      mgr.get_n_workspaces(),
      global.display.get_tab_list(Meta.TabList.NORMAL, ws(0)).map((w) => w.get_title()).sort(),
      global.display.get_tab_list(Meta.TabList.NORMAL, ws(1)).map((w) => w.get_title()).sort(),
    ], [3, ["A", "B"], ["C", "D"]]);
    const removed = [String(win("A").get_id()), String(win("B").get_id())];
    const first = ws(0), second = ws(1);

    second.activate(global.get_current_time());
    await settle();
    await goTo("C");
    await press("alt", "v");
    const column = () => {
      const c = win("C").get_frame_rect();
      const d = win("D").get_frame_rect();
      return [c.x === d.x, c.width === d.width, c.y !== d.y, c.height === d.height];
    };
    await check("the second workspace is stacked vertically", column, [true, true, true, true]);
    const rects = [rect("C"), rect("D")];

    extension.disable();
    await settle();
    await check("while disabled no window node keeps a window reference", () => [
      extension._tree.getWindows().every((node) => node.window === null),
      extension._lastFocusedNode,
    ], [true, null]);

    await close("A");
    await close("B");
    await check("closing A and B removes the first workspace while disabled", () => {
      const workspaces = [...Array(mgr.get_n_workspaces()).keys()].map(ws);
      return [workspaces.includes(first), workspaces.includes(second), second.index()];
    }, [false, true, 0]);
    await check("still no window node keeps a window reference", () => extension._tree.getWindows().every((node) => node.window === null), true);

    extension.enable();
    await settle();
    await check("the shifted workspace keeps its vertical split after enable", () => [rect("C"), rect("D")], rects);
    await check("the workspace row also still stacks", column, [true, true, true, true]);
    await check("windows removed while disabled are forgotten", () => removed.map((id) => Boolean(extension._tree.findNodeByWindowId(id))), [false, false]);
  },

  async workspaceTen() {
    new Gio.Settings({ schema_id: "org.gnome.desktop.wm.preferences" })
      .set_int("num-workspaces", 10);
    await check("the shell has ten workspaces", () => global.workspace_manager.get_n_workspaces(), 10);
    global.workspace_manager.get_workspace_by_index(9).activate(global.get_current_time());
    await check("workspace 10 is active", () => global.workspace_manager.get_active_workspace_index(), 9);
    await open("A");
    await open("B");
    await check("workspace 10 tiles a full row", () => row("A", "B"), "A 50 | B 50");
  },

  async pip() {
    const title = "Picture in picture";
    await open("Page");
    await open(title, { w: 320, h: 180 });
    await check("Wayland PiP is on top and on every workspace",
      () => [win(title).is_above(), win(title).is_on_all_workspaces()], [true, true]);
    await goTo("Page");
    await check("it takes no tile", () => row("Page"), "Page 100");
    await check("it is not dimmed", () => opacity(title), 255);
  },

  async pipXwayland() {
    const title = "Picture in picture";
    await open("Page");
    await open(title, { w: 320, h: 180 }, "x11");
    await goTo("Page");
    await check("XWayland PiP is not dimmed", () => opacity(title), 255);
  },

  async pipFocus() {
    extension.disable();
    const gnomeActivate = Meta.Workspace.prototype.activate;
    extension.enable();
    const title = "Picture in picture";
    await open("A");
    await open("B");
    await press("alt", "2");
    await open("C");
    await open(title, { w: 320, h: 180 });
    await goTo("C");
    await check("GlazeWM pins the Wayland PiP", () => win(title).is_on_all_workspaces(), true);
    await press("alt", "1");
    await check("switching with a PiP focuses workspace 1's last window", focus, "B");
    await press("alt", "2");
    await check("and workspace 2's last window", focus, "C");
    await press("alt", "1");
    await check("a second switch still ignores the PiP", focus, "B");
    await press("alt", "2");
    await check("and back to workspace 2", focus, "C");

    win("B").minimize();
    await press("alt", "1");
    await check("a minimized last-used window is skipped and stays minimized", () => [win("B").minimized, focus()], [true, "A"]);
    await press("alt", "2");
    await press("alt", "1");
    await check("it stays minimized on later switches", () => [win("B").minimized, focus()], [true, "A"]);

    await goTo(title);
    await check("the PiP can still be focused on purpose", focus, title);

    extension.disable();
    await check("disable restores GNOME's workspace activate", () => Meta.Workspace.prototype.activate === gnomeActivate, true);
    extension.enable();
    await settle();
    await press("alt", "2");
    await check("switching after enable ignores the PiP again", focus, "C");
    await press("alt", "1");
    await check("on both workspaces after enable", focus, "A");
  },

  async pipFocusXwayland() {
    const title = "Picture in picture";
    await open("A");
    await open("B");
    await press("alt", "2");
    await open("C");
    await open(title, { w: 320, h: 180, skip_taskbar: true }, "x11");
    win(title).make_above();
    win(title).stick();
    await goTo("C");
    await check("XWayland PiP is above, sticky and skips the taskbar", () => [
      win(title).is_above(), win(title).is_on_all_workspaces(), win(title).is_skip_taskbar(),
    ], [true, true, true]);
    for (let i = 0; i < 2; i++) {
      await press("alt", "1");
      await check("switching to workspace 1 focuses its last window", focus, "B");
      await press("alt", "2");
      await check("switching to workspace 2 focuses its last window", focus, "C");
    }
    await open("Util", { skip_taskbar: true }, "x11");
    await goTo("Util");
    await goTo(title);
    await press("alt", "1");
    await press("alt", "2");
    await check("a last window that skips the taskbar counts too", () => [focus(), win("Util").is_skip_taskbar()], ["Util", true]);
    await close("C");
    await goTo(title);
    await press("alt", "1");
    await press("alt", "2");
    await check("also when it is the only other window", focus, "Util");
  },

  async pipFocusEdges() {
    const title = "Picture in picture";
    const workspace = (i) => global.workspace_manager.get_workspace_by_index(i);
    const active = () => global.workspace_manager.get_active_workspace_index();
    await open("A");
    await open("Main");
    await open("Tool", { parent: "Main", w: 300, h: 150 });
    await press("alt", "2");
    await open("C");
    await open("D");
    await open(title, { w: 320, h: 180 });
    await goTo("D");
    win("Main").minimize();
    await press("alt", "1");
    await check("a dialog of a minimized window is skipped", () => [focus(), win("Main").minimized], ["A", true]);
    win("C").set_demands_attention();
    workspace(2).activate(global.get_current_time());
    await press("alt", "1");
    await check("a window elsewhere that wants attention does not pull us there", () => [active(), focus()], [0, "A"]);
    await press("shift");
    workspace(1).activate(global.display.get_last_user_time() - 300);
    await check("typing during a swipe does not cost the focus", () => [active(), focus()], [1, "D"]);
    const { x, y, width } = win("D").get_frame_rect();
    let stack;
    await drag(1, [x + width / 2, y + 300], [x + width / 2 - 60, y + 340], async () => {
      workspace(0).activate(global.get_current_time());
      await settle();
      stack = global.display.sort_windows_by_stacking(windows()).map((w) => w.get_title()).slice(-2);
    });
    await check("a dragged window comes along, in front and focused", () => [active(), focus(), stack], [0, "D", ["D", title]]);
  },

  async reload() {
    for (const name of ["A", "B", "C"]) await open(name);
    await goTo("B");
    await press("alt", "shift", "space");
    await goTo("A");
    await press("alt", "shift", "l");
    await press("alt", "p");
    await check("layout before", () => row("A", "C"), "C 45 | A 55");
    const floating = rect("B");
    extension.disable();
    extension.enable();
    await check("a reload keeps order and sizes", () => row("A", "C"), "C 45 | A 55");
    await check("and floating windows", () => rect("B"), floating);
    extension.disable();
    await close("C");
    extension.enable();
    await check("windows closed meanwhile are forgotten", () => row("A"), "A 100");
  },

  async dynamicWorkspaceRemoval() {
    const mgr = global.workspace_manager;
    const ws = (i) => mgr.get_workspace_by_index(i);
    const list = () => [...Array(mgr.get_n_workspaces()).keys()].map(ws);
    new Gio.Settings({ schema_id: "org.gnome.mutter" })
      .set_value("dynamic-workspaces", new GLib.Variant("b", true));
    await settle();

    await open("A");
    await open("B");
    win("B").change_workspace(ws(1));
    await check("moving B to the last workspace adds another", () => [mgr.get_n_workspaces(), win("B").get_workspace().index()], [3, 1]);
    const firstWs = ws(0);
    await open("A2");
    await goTo("A2");
    await press("alt", "v");
    const stacked = () => {
      const a = win("A").get_frame_rect();
      const b = win("A2").get_frame_rect();
      return [a.x === b.x, a.width === b.width, a.y !== b.y, a.height === b.height];
    };
    await check("workspace 1 has a vertical split", stacked, [true, true, true, true]);

    await open("C");
    await open("D");
    const ws1 = ws(1);
    win("C").change_workspace(ws(2));
    await settle();
    win("D").change_workspace(ws(2));
    await check("moving C and D creates the third workspace", () => [mgr.get_n_workspaces(), win("C").get_workspace().index(), win("D").get_workspace().index()], [4, 2, 2]);
    const ws2 = ws(2);

    ws2.activate(global.get_current_time());
    await settle();
    await goTo("C");
    for (let i = 0; i < 4; i++) await press("alt", "p");
    await check("workspace 3 is split 70/30", () => row("C", "D"), "C 70 | D 30");
    const vertical = [rect("A"), rect("A2")];

    await close("B");
    await check("closing B removes its empty workspace", () => {
      const workspaces = list();
      return [mgr.get_n_workspaces(), workspaces.includes(ws1), ws2.index(), workspaces.indexOf(ws2), mgr.get_active_workspace() === ws2];
    }, [3, false, 1, 1, true]);
    await check("the remaining rows keep their sizes and order", () => row("C", "D"), "C 70 | D 30");
    await check("and the other workspace keeps its vertical split", () => [rect("A"), rect("A2")], vertical);

    await close("A");
    await close("A2");
    await check("closing A and A2 removes the first workspace", () => {
      const workspaces = list();
      return [mgr.get_n_workspaces(), workspaces.includes(firstWs), ws2.index(), workspaces.indexOf(ws2), mgr.get_active_workspace() === ws2];
    }, [2, false, 0, 0, true]);
    await check("the 70/30 row survives the first workspace removal", () => row("C", "D"), "C 70 | D 30");
  },
};

export async function run() {
  await start();
  await scenarios[GLib.getenv("SCENARIO")]();
  await stop();
}
