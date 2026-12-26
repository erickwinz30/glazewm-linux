// Drives a headless GNOME Shell from the inside: opens windows, presses keys,
// drags the mouse, then compares what is really on screen.
import Clutter from "gi://Clutter";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { sleep } from "resource:///org/gnome/shell/ui/scripting.js";

const GAP = 4;
const CLIENT = GLib.filename_from_uri(import.meta.url.replace("harness.js", "client.py"))[0];
const EVDEV = { alt: 56, shift: 42, super: 125, 1: 2, 2: 3, j: 36, l: 38, p: 25, u: 22, v: 47, space: 57, f: 33, q: 16, y: 21 };
const { PRESSED: KEY_DOWN, RELEASED: KEY_UP } = Clutter.KeyState;
const { PRESSED: BUTTON_DOWN, RELEASED: BUTTON_UP } = Clutter.ButtonState;
const now = () => GLib.get_monotonic_time();

const clients = {};
let keyboard, pointer;

export let extension;
export const windows = () => global.get_window_actors().map((actor) => actor.meta_window);
export const win = (title) => windows().find((w) => w.get_title() === title);
export const focus = () => global.display.focus_window?.get_title() ?? null;
export const opacity = (title) => win(title).get_compositor_private().opacity;
export const rect = (title) => {
  const { x, y, width, height } = win(title).get_frame_rect();
  return `${x},${y} ${width}x${height}`;
};

/** "A 50 | B 50" if the windows exactly fill their monitor side by side, else their rectangles. */
export function row(...titles) {
  const tiles = titles.map((title) => [title, win(title).get_frame_rect()]).sort((a, b) => a[1].x - b[1].x);
  const area = global.workspace_manager.get_active_workspace().get_work_area_for_monitor(win(titles[0]).get_monitor());
  const usable = area.width - GAP * (tiles.length + 1);
  let x = area.x + GAP;
  const exact = tiles.every(([, r]) => {
    const fits = r.x === x && r.y === area.y + GAP && r.height === area.height - 2 * GAP;
    x += r.width + GAP;
    return fits;
  });
  return exact && x === area.x + area.width
    ? tiles.map(([title, r]) => `${title} ${Math.round((r.width / usable) * 100)}`).join(" | ")
    : `not a full row: ${tiles.map(([title]) => `${title} ${rect(title)}`).join("  ")}`;
}

async function until(condition, ms) {
  const end = now() + ms * 1000;
  while (now() < end) {
    if (condition()) return true;
    await sleep(30);
  }
  return false;
}

async function ensure(what, condition, ms) {
  if (!(await until(condition, ms))) throw new Error(`timed out: ${what}`);
}

/** Waits until windows, focus and workspace have not changed for a while. */
export async function settle() {
  const snapshot = () => JSON.stringify([
    windows().map((w) => [w.get_id(), rect(w.get_title()), w.minimized]),
    focus(),
    global.workspace_manager.get_active_workspace_index(),
  ]);
  let last = snapshot();
  let since = now();
  await ensure("windows come to rest", () => {
    const current = snapshot();
    if (current !== last) [last, since] = [current, now()];
    return now() - since > 350_000;
  }, 6000);
}

export async function check(what, actual, expected) {
  const want = JSON.stringify(expected);
  const got = () => {
    try {
      return JSON.stringify(actual());
    } catch (error) {
      return String(error); // e.g. the window does not exist
    }
  };
  await settle();
  const ok = await until(() => got() === want, 2500); // clients may redraw late
  print(ok ? `TEST ok - ${what}` : `TEST not ok - ${what}\n        expected ${want}\n        got      ${got()}`);
}

function client(backend) {
  if (!clients[backend]) {
    const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDIN_PIPE });
    launcher.setenv("GDK_BACKEND", backend, true);
    const process = launcher.spawnv(["python3", CLIENT]);
    clients[backend] = { process, stdin: process.get_stdin_pipe() };
  }
  return clients[backend];
}

export async function tell(op, name, options = {}, backend = "wayland") {
  client(backend).stdin.write_all(`${JSON.stringify({ op, name, ...options })}\n`, null);
  await sleep(50);
}

export async function open(name, options, backend) {
  await tell("open", name, options, backend);
  await ensure(`${name} opens`, () => win(name)?.get_compositor_private()?.is_mapped() && win(name).get_frame_rect().width > 0, 8000);
  await settle();
}

export async function close(name) {
  await tell("close", name);
  await ensure(`${name} closes`, () => !win(name), 4000);
  await settle();
}

/** What Alt+Tab, the dock and notifications do. */
export async function goTo(title) {
  Main.activateWindow(win(title));
  await settle();
}

export async function hold(ms, ...keys) {
  try {
    for (const key of keys) keyboard.notify_key(now(), EVDEV[key], KEY_DOWN);
    await sleep(ms);
  } finally {
    for (const key of [...keys].reverse()) keyboard.notify_key(now(), EVDEV[key], KEY_UP);
  }
  await sleep(50);
  await settle();
}

export async function press(...keys) {
  await hold(50, ...keys);
}

/** Super+drag: button 1 moves the window under the pointer, button 2 resizes it. */
export async function drag(button, [x0, y0], [x1, y1], beforeRelease = async () => {}) {
  pointer.notify_absolute_motion(now(), x0, y0);
  await sleep(80);
  keyboard.notify_key(now(), EVDEV.super, KEY_DOWN);
  await sleep(40);
  pointer.notify_button(now(), button, BUTTON_DOWN);
  await sleep(80);
  for (let i = 1; i <= 8; i++) {
    pointer.notify_absolute_motion(now(), x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8);
    await sleep(25);
  }
  await sleep(150); // let the client catch up, as a hand slowing down does
  await beforeRelease();
  pointer.notify_button(now(), button, BUTTON_UP);
  keyboard.notify_key(now(), EVDEV.super, KEY_UP);
  await settle();
}

export async function start() {
  print("TEST start");
  const set = (schema, key, value) => new Gio.Settings({ schema_id: schema }).set_value(key, value);
  set("org.gnome.mutter", "dynamic-workspaces", new GLib.Variant("b", false));
  set("org.gnome.mutter", "workspaces-only-on-primary", new GLib.Variant("b", false));
  set("org.gnome.mutter", "edge-tiling", new GLib.Variant("b", true));
  set("org.gnome.desktop.interface", "enable-hot-corners", new GLib.Variant("b", false)); // a new pointer starts at 0,0
  const entry = () => Main.extensionManager.lookup("glazewm@erickwinz.github.io");
  await ensure("extension active", () => entry()?.state === 1, 8000);
  extension = entry().stateObj;
  Main.overview.hide(); // GNOME starts in the overview, where windows are not mapped
  await ensure("overview closed", () => !Main.overview.visible, 4000);
  const seat = (global.stage.context?.get_backend() ?? Clutter.get_default_backend()).get_default_seat();
  keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  pointer.notify_absolute_motion(now(), 640, 400);
  // The first GTK window takes seconds to draw; get that out of the way.
  await open("warm-up");
  await until(() => row("warm-up") === "warm-up 100", 5000);
  await close("warm-up");
}

export async function stop() {
  for (const { process } of Object.values(clients)) process.force_exit();
  await ensure("all windows are gone", () => windows().length === 0, 4000);
  print("TEST done");
}
