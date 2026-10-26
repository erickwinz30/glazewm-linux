# GlazeWM on GNOME (Linux)

Setup tiling window manager di GNOME Shell 50 (Wayland) berbasis ekstensi Forge dengan adaptasi alur kerja GlazeWM (Windows).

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

### Window State & Launchers
- `Alt + Shift + Space`: Toggle floating window.
- `Alt + V`: Toggle split orientation (horizontal / vertical).
- `Alt + T`: Toggle tiling mode on / off.
- `Alt + F`: Toggle fullscreen.
- `Alt + M`: Minimize window.
- `Alt + Shift + Q`: Tutup window (close).
- `Alt + Enter`: Terminal (Ghostty).
- `Alt + B`: Browser (Google Chrome).

## Visual Styling
- **Gap**: `4px`
- **Border**: Dimatikan (tanpa garis warna di window fokus).
- **Opacity**: Window aktif `100%`, window non-fokus `80%`.
