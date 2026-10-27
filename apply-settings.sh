#!/usr/bin/env bash
set -euo pipefail

# Workspaces & Multi-monitor
gsettings set org.gnome.mutter dynamic-workspaces false
gsettings set org.gnome.mutter workspaces-only-on-primary false
gsettings set org.gnome.mutter center-new-windows false
gsettings set org.gnome.desktop.wm.preferences num-workspaces 9
# Forge settings
gsettings set org.gnome.shell.extensions.forge focus-border-toggle false
gsettings set org.gnome.shell.extensions.forge window-gap-size 4
gsettings set org.gnome.shell.extensions.forge auto-split-enabled true
gsettings set org.gnome.shell.extensions.forge tiling-mode-enabled true
gsettings set org.gnome.shell.extensions.forge primary-layout-mode 'tiling'

# Forge keybindings
gsettings set org.gnome.shell.extensions.forge.keybindings window-focus-left "['<Alt>j']"
gsettings set org.gnome.shell.extensions.forge.keybindings window-focus-right "['<Alt>l']"

gsettings set org.gnome.shell.extensions.forge.keybindings window-swap-left "['<Alt><Shift>j']"
gsettings set org.gnome.shell.extensions.forge.keybindings window-swap-right "['<Alt><Shift>l']"
gsettings set org.gnome.shell.extensions.forge.keybindings window-swap-up "['<Alt><Shift>i']"
gsettings set org.gnome.shell.extensions.forge.keybindings window-swap-down "['<Alt><Shift>k']"

gsettings set org.gnome.shell.extensions.forge.keybindings window-toggle-float "['<Alt><Shift>space']"
gsettings set org.gnome.shell.extensions.forge.keybindings con-split-layout-toggle "['<Alt>v']"
gsettings set org.gnome.shell.extensions.forge.keybindings prefs-tiling-toggle "['<Alt>t']"

gsettings set org.gnome.shell.extensions.forge.keybindings window-resize-right-increase "['<Alt>p']"
gsettings set org.gnome.shell.extensions.forge.keybindings window-resize-right-decrease "['<Alt>u']"
gsettings set org.gnome.shell.extensions.forge.keybindings window-resize-bottom-increase "['<Alt>o']"
gsettings set org.gnome.shell.extensions.forge.keybindings window-resize-bottom-decrease "['<Alt>i']"

# GNOME WM keybindings
gsettings set org.gnome.desktop.wm.keybindings close "['<Alt>F4', '<Alt><Shift>q']"
gsettings set org.gnome.desktop.wm.keybindings toggle-fullscreen "['<Alt>f']"
gsettings set org.gnome.desktop.wm.keybindings minimize "['<Alt>m']"

for i in $(seq 1 9); do
  gsettings set org.gnome.desktop.wm.keybindings "switch-to-workspace-$i" "['<Alt>$i']"
  gsettings set org.gnome.desktop.wm.keybindings "move-to-workspace-$i" "['<Alt><Shift>$i']"
done

echo "GlazeWM settings applied successfully."
