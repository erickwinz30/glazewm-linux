# GlazeWM for GNOME Shell

Standalone native tiling window manager extension for GNOME Shell (45–51) providing GlazeWM-style BSP tiling, proportional resizing, 92% unfocused opacity, and keyboard navigation.

**Topics:** [`gnome-shell`](https://github.com/topics/gnome-shell) · [`gnome-extension`](https://github.com/topics/gnome-extension) · [`gnome`](https://github.com/topics/gnome) · [`tiling-window-manager`](https://github.com/topics/tiling-window-manager) · [`wayland`](https://github.com/topics/wayland) · [`glazewm`](https://github.com/topics/glazewm) · [`javascript`](https://github.com/topics/javascript) · [`linux`](https://github.com/topics/linux)

## Screenshot

![GlazeWM for GNOME Shell tiling a terminal, file manager, editor, and browser](docs/screenshot.png)

## Requirements

To use the extension, you need:

- GNOME Shell 45–51
- `make` and `glib-compile-schemas` (GLib) for building and installation

Node.js and npm are not needed to use the extension.

To develop and test, you also need:

- Node.js (tested with 18.20.8 and 22; a maintained release is recommended) for `make test`
- npm for `make check`, which downloads the pinned TypeScript and GNOME type packages once

On Fedora:

```bash
sudo dnf install make glib2 nodejs npm
```

On Ubuntu/Debian:

```bash
sudo apt install make libglib2.0-bin nodejs npm
```

For `make test-shell`, also install `gnome-shell-test-tool`, `dbus-run-session`, GTK 4, PyGObject and zip.

## Installation

Clone and install:

```bash
git clone https://github.com/erickwinz30/glazewm-linux.git
cd glazewm-linux
bash scripts/install-local.sh
```

The script installs the extension to `~/.local/share/gnome-shell/extensions/glazewm@erickwinz.github.io`, compiles the GSettings schemas, registers it in `org.gnome.shell enabled-extensions`, and enables it.

Restart GNOME Shell to load the extension:

- **Wayland:** log out and back in.
- **X11:** press `Alt+F2`, type `r`, and press Enter.

If it is not enabled after restarting, run:

```bash
gnome-extensions enable glazewm@erickwinz.github.io
```

### Manual install

```bash
make install
```

`make install` compiles the schemas and copies the extension to `~/.local/share/gnome-shell/extensions/glazewm@erickwinz.github.io`, but does not enable it. After restarting GNOME Shell, enable it with the command above or from the GNOME Extensions app.

### Upgrading

Ten settings keys were renamed because the old names clashed with GNOME and never worked: `toggle-fullscreen` is now `glazewm-toggle-fullscreen`, and `move-to-workspace-1` to `move-to-workspace-9` are now `glazewm-move-to-workspace-1` to `glazewm-move-to-workspace-9`. If you customised the old keys, note your values before upgrading and set them again under the new names.

### Development

```bash
make check       # syntax and GNOME API types; npm fetches the type checker once
make test        # unit tests
make test-shell  # real windows in an isolated GNOME Shell; see Requirements
```

## Architecture & Features

- **Pure BSP Tree Engine** (`extension/src/tree.js`): Pure JavaScript BSP model implementing GlazeWM's proportional resizing (`resize_tiling_container.rs` algorithm conserving sibling sums strictly to 1.0, down to 5% of the visible tiles).
- **Layout Calculator & Multi-Monitor** (`extension/src/tiler.js`): Computes 4px inner/outer gap subdivision and handles multi-monitor workareas via `Main.layoutManager`.
- **Window Opacity Controller** (`extension/src/opacity.js`): Sets unfocused windows to 92% opacity (`235`). Child `MetaSurfaceActor` objects stay at 100%, so the two do not multiply.
- **Keybinding Manager** (`extension/src/keybindings.js`): Native GNOME Shell keybinding registration via `Main.wm`.
- **Extension Lifecycle** (`extension/extension.js`): Standard GNOME Shell ESM entrypoint.

## Keybindings Reference

### Workspaces
- `Alt + 1..9`: Focus workspace 1 to 9.
- `Alt + Shift + 1..9`: Move active window to workspace 1 to 9 and follow it there.
- `Alt + Y`: Jump to the previous workspace.

### Focus & Navigation
- `Alt + J`: Focus window to the left.
- `Alt + L`: Focus window to the right.

### Window Movement / Swap
- `Alt + Shift + J`: Move / swap left.
- `Alt + Shift + L`: Move / swap right.
- `Alt + Shift + I`: Move / swap up.
- `Alt + Shift + K`: Move / swap down.

### Resizing (GlazeWM Algorithm)
Each press changes the size by 5% of the visible row or column; for a floating window, 5% of the work area. Limits apply.
- `Alt + U`: Shrink active window width.
- `Alt + P`: Grow active window width.
- `Alt + I`: Shrink active window height.
- `Alt + O`: Grow active window height.

### Window State & Toggles
- `Alt + Shift + Space`: Toggle floating window.
- `Alt + V`: Toggle split orientation (horizontal / vertical).
- `Alt + F`: Toggle fullscreen.
- `Alt + M`: Minimize window.
- `Alt + Shift + Q`: Close window.

## Visual Styling
- **Gap**: `4px` uniform inner and outer gaps.
- **Border**: Clean native styling.
- **Opacity**: Active window `100%` (`255`), unfocused window `92%` (`235`).

## License

This project is licensed under the GNU General Public License v3.0 or later (GPL-3.0-or-later). See [LICENSE](LICENSE) for the full text.

Earlier versions used patches to the Forge GNOME extension (GPL-3.0-or-later). The tiling and resize behavior is inspired by GlazeWM (GPL-3.0). This project is not affiliated with GlazeWM or the GNOME project.

## Contributing

Contributions are welcome. Open an issue or pull request at https://github.com/erickwinz30/glazewm-linux. Run `make check` and `make test` before submitting a pull request.
