// One entry per behaviour. Run all with `make test-shell`, one with `tests/shell/run.sh <name>`.
import GLib from "gi://GLib";
import {
  check, close, drag, extension, focus, goTo, opacity, open, press, rect, row, settle, start, stop, tell, win,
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
  },

  async fullscreen() {
    for (const name of ["A", "B", "C"]) await open(name);
    await tell("fullscreen", "C");
    await check("the app is fullscreen", () => win("C").is_fullscreen(), true);
    await close("B");
    await tell("unfullscreen", "C");
    await check("leaving fullscreen fits the current layout", () => row("A", "C"), "A 50 | C 50");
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
};

export async function run() {
  await start();
  await scenarios[GLib.getenv("SCENARIO")]();
  await stop();
}
