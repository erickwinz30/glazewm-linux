"""Test application: opens and changes GTK windows on JSON commands from stdin."""
import json
import sys

import gi

gi.require_version("Gtk", "4.0")
from gi.repository import Gdk, GLib, Gtk

if type(Gdk.Display.get_default()).__name__ == "X11Display":
    gi.require_version("GdkX11", "4.0")
    from gi.repository import GdkX11

    # The test shell only shows windows of the classes it was told about.
    GdkX11.X11Display.set_program_class(Gdk.Display.get_default(), "python3")

windows = {}


def open_window(name, parent=None, modal=False, maximized=False, w=360, h=240, skip_taskbar=False):
    window = Gtk.Window(title=name, default_width=w, default_height=h, modal=modal)
    if parent:
        window.set_transient_for(windows[parent])
    if maximized:
        window.maximize()
    windows[name] = window
    window.present()
    if skip_taskbar:
        GdkX11.X11Surface.set_skip_taskbar_hint(window.get_surface(), True)


def on_command(_channel, _condition):
    line = sys.stdin.readline()
    if not line:
        return False
    command = json.loads(line)
    op, name = command.pop("op"), command.pop("name")
    if op == "open":
        open_window(name, **command)
    elif op == "close":
        windows.pop(name).destroy()
    elif op == "retitle":
        windows[name].set_title(command["title"])
    else:  # maximize, unmaximize, fullscreen, unfullscreen
        getattr(windows[name], op)()
    return True


GLib.io_add_watch(GLib.IOChannel.unix_new(0), GLib.PRIORITY_DEFAULT, GLib.IOCondition.IN, on_command)
GLib.MainLoop().run()
