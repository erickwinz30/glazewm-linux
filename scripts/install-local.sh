#!/usr/bin/env bash
set -euo pipefail

UUID="glazewm@erickwinz.github.io"
DEST="${HOME}/.local/share/gnome-shell/extensions/${UUID}"

echo "Installing GlazeWM extension to ${DEST}..."
mkdir -p "${DEST}"
cp -r extension/* "${DEST}/"

echo "Compiling GSettings schemas..."
glib-compile-schemas "${DEST}/schemas/"

# Also install to user glib-2.0 schemas so gsettings CLI can read/write directly
mkdir -p "${HOME}/.local/share/glib-2.0/schemas"
cp extension/schemas/*.xml "${HOME}/.local/share/glib-2.0/schemas/"
glib-compile-schemas "${HOME}/.local/share/glib-2.0/schemas/"
echo "Ensuring user extensions master switch is enabled..."
gsettings set org.gnome.shell disable-user-extensions false || true
echo "Registering extension in GSettings enabled-extensions..."
CURRENT_EXTS=$(gsettings get org.gnome.shell enabled-extensions)
if [[ "$CURRENT_EXTS" != *"'$UUID'"* ]]; then
    # Insert UUID into GSettings array
    if [[ "$CURRENT_EXTS" == "@as []" || "$CURRENT_EXTS" == "[]" ]]; then
        UPDATED_EXTS="['$UUID']"
    else
        UPDATED_EXTS="${CURRENT_EXTS%]}"
        UPDATED_EXTS="${UPDATED_EXTS}, '$UUID']"
    fi
    gsettings set org.gnome.shell enabled-extensions "$UPDATED_EXTS"
fi

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions enable "${UUID}" 2>/dev/null || true
fi

echo "GlazeWM extension installed successfully."
