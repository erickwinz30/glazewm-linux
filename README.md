# GlazeWM for GNOME Shell

Standalone native tiling window manager extension for GNOME Shell (45–51+) providing GlazeWM-style BSP tiling, proportional resizing, 80% unfocused opacity, and keyboard navigation.

## Architecture & Features

- **Pure BSP Tree Engine** (`extension/src/tree.js`): Pure JavaScript BSP model implementing GlazeWM's proportional resizing (`resize_tiling_container.rs` algorithm conserving sibling sums strictly to 1.0, minimum tile size 5%).
- **Layout Calculator & Multi-Monitor** (`extension/src/tiler.js`): Computes 4px inner/outer gap subdivision and handles multi-monitor workareas via `Main.layoutManager`.
- **Window Opacity Controller** (`extension/src/opacity.js`): Injects 80% (`204`) opacity into `MetaWindowActor` and all child `MetaSurfaceActor` objects for Wayland client buffer transparency.
- **Keybinding Manager** (`extension/src/keybindings.js`): Native GNOME Shell keybinding registration via `Main.wm`.
- **Extension Lifecycle** (`extension/extension.js`): Standard GNOME Shell ESM entrypoint.

## Installation & Build

```bash
# Compile GSettings schemas
make schemas

# Install extension to ~/.local/share/gnome-shell/extensions/glazewm@erickwinz.github.io
make install

# Run unit tests
make test
```

Or run the installation script:
```bash
bash scripts/install-local.sh
```

## Keybindings Reference

### Workspaces
- `Alt + 1..9`: Fokus ke workspace 1 sampai 9.
- `Alt + Shift + 1..9`: Lempar window aktif ke workspace 1 sampai 9.
- `Alt + Y`: Lompat ke workspace sebelumnya (recent workspace).

### Focus & Navigation
- `Alt + J`: Fokus window kiri.
- `Alt + L`: Fokus window kanan.

### Window Movement / Swap
- `Alt + Shift + J`: Geser / swap ke kiri.
- `Alt + Shift + L`: Geser / swap ke kanan.
- `Alt + Shift + I`: Geser / swap ke atas.
- `Alt + Shift + K`: Geser / swap ke bawah.

### Resizing (GlazeWM Algorithm)
- `Alt + U`: Kecilkan lebar window aktif (-2%).
- `Alt + P`: Lebarkan lebar window aktif (+2%).
- `Alt + I`: Kecilkan tinggi window aktif (-2%).
- `Alt + O`: Lebarkan tinggi window aktif (+2%).

### Window State & Toggles
- `Alt + Shift + Space`: Toggle floating window.
- `Alt + V`: Toggle split orientation (horizontal / vertical).
- `Alt + F`: Toggle fullscreen.
- `Alt + M`: Minimize window.
- `Alt + Shift + Q`: Tutup window (close).

## Visual Styling
- **Gap**: `4px` uniform inner and outer gaps.
- **Border**: Clean native styling.
- **Opacity**: Window aktif `100%` (`255`), window non-fokus `80%` (`204`).

## License

This project is licensed under the GNU General Public License v3.0 or later (GPL-3.0-or-later). See [LICENSE](LICENSE) for the full text.

The files under `patches/` originate from the Forge GNOME extension (GPL-3.0-or-later). The tiling and resize behavior is inspired by GlazeWM (GPL-3.0). This project is not affiliated with GlazeWM or the GNOME project.

## Contributing

Contributions are welcome. Open an issue or pull request at https://github.com/erickwinz30/glazewm-linux. Run `make check` and `make test` before submitting a pull request.
