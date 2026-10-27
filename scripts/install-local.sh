#!/usr/bin/env bash
set -euo pipefail

UUID="glazewm@erickwinz.github.io"
DEST="${HOME}/.local/share/gnome-shell/extensions/${UUID}"

echo "Installing GlazeWM extension to ${DEST}..."
mkdir -p "${DEST}"
cp -r extension/* "${DEST}/"

echo "Compiling GSettings schemas..."
glib-compile-schemas "${DEST}/schemas/"

echo "Enabling extension via gnome-extensions CLI if available..."
if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions enable "${UUID}" || true
    echo "Extension state:"
    gnome-extensions info "${UUID}" || true
fi

echo "GlazeWM extension installed successfully."
