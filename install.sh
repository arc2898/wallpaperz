#!/usr/bin/env bash
# Install Wallpaperz into the current user's local extensions directory.
set -euo pipefail

UUID="wallpaperz@wallpaperz.dev"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

if ! command -v glib-compile-schemas >/dev/null 2>&1; then
    echo "Missing dependency: glib-compile-schemas (usually provided by libglib2.0-bin)." >&2
    exit 1
fi

for f in extension.js prefs.js metadata.json; do
    if [ ! -f "$SRC_DIR/$f" ]; then
        echo "Required project file is missing: $SRC_DIR/$f" >&2
        exit 1
    fi
done

mkdir -p "$DEST_DIR/schemas"

for f in extension.js prefs.js metadata.json; do
    cp "$SRC_DIR/$f" "$DEST_DIR/$f"
done
for f in "$SRC_DIR"/schemas/*.gschema.xml; do
    cp "$f" "$DEST_DIR/schemas/"
done
if [ -f "$SRC_DIR/stylesheet.css" ]; then
    cp "$SRC_DIR/stylesheet.css" "$DEST_DIR/"
fi

glib-compile-schemas "$DEST_DIR/schemas"

echo "Installed Wallpaperz to $DEST_DIR"
echo
echo "If this is your first install, log out and back in (or restart GNOME Shell)."
echo "Then enable it with:"
echo "  gnome-extensions enable $UUID"
echo
echo "Shortcuts (changeable in preferences):"
echo "  Ctrl+,         next wallpaper"
echo "  Ctrl+Shift+,   previous wallpaper"
