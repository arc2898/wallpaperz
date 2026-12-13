# Wallpaperz

A small GNOME Shell extension (GNOME 50+) that cycles through the wallpapers in a folder with a keyboard shortcut — with animated transitions, like the tools Hyprland users use (`swww`, `waypaper`, …).

| Shortcut | Action |
| --- | --- |
| `Ctrl+,` | Next wallpaper |
| `Ctrl+Shift+,` | Previous wallpaper (reverse order) |

Both shortcuts can be changed (or disabled) in the preferences.

## Features

- **Folder selection** — pick any folder in settings. Default is `~/Pictures/Wallpapers` if it exists, otherwise `~/Pictures`. Optional: include subfolders.
- **Arranged cycling** — wallpapers are sorted alphabetically (natural order: `img2` before `img10`) and cycled through, wrapping around at both ends. Holding **Shift** (`Ctrl+Shift+,`) walks the list backwards.
- **Animations** — `None`, `Wipe`, `Grow`, `Circle`, `Swing` and `Random`, with reverse playback and selectable easing curves.
- **Duration** — transition length in milliseconds (0–5000).
- **Light + dark** — by default the same image is set as both the light and dark wallpaper.
- **Random order** — optional instead of alphabetical cycling.
- **Auto-change** — optional slideshow interval (off by default).

Requirements: GNOME Shell 50 or 51. See the repository source and installation instructions for details.

## License

GPL-2.0-or-later.
