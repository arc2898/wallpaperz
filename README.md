# Wallpaperz

A small GNOME Shell extension (GNOME 50+) that cycles through the
wallpapers in a folder with a keyboard shortcut — with animated
transitions, like the tools Hyprland users use (`swww`, `waypaper`, …).

| Shortcut | Action |
| --- | --- |
| `Ctrl+,` | Next wallpaper |
| `Ctrl+Shift+,` | Previous wallpaper (reverse order) |

Both shortcuts can be changed (or disabled) in the preferences.

## Features

- **Folder selection** — pick any folder in settings. Default is
  `~/Pictures/Wallpapers` if it exists, otherwise `~/Pictures`.
  Optional: include subfolders.
- **Arranged cycling** — wallpapers are sorted alphabetically
  (natural order: `img2` before `img10`) and cycled through,
  wrapping around at both ends. Holding **Shift** (`Ctrl+Shift+,`)
  walks the list backwards.
- **Animations** — the new wallpaper is animated over the desktop.
  The set is deliberately small; near-duplicate effects from earlier
  versions (fade, slide, shrink, center) were folded into these:
  - `None` — instant change (GNOME's own crossfade still applies)
  - `Wipe` — revealed left→right
  - `Grow` — zooms in from the centre with a slight overshoot and tilt
  - `Circle` — a circle expands from the centre
  - `Swing` — the new wallpaper swings in like a Coverflow card,
    hinged on one edge with a slight overshoot (borrowed from
    CoverflowAltTab's switcher motion)
  - `Random` — a different one every time
  - **Reverse animation** setting — plays any of them backwards:
    wipe from the opposite edge, grow as a zoom-out, circle closing
    over the previous wallpaper, swing from the other edge. The
    Shift (previous) shortcut reverses playback on top of this setting.
  - **Easing** setting — pick the transition curve (back, elastic,
    bounce, cubic, …) like CoverflowAltTab, or leave on Automatic
- **Duration** — transition length in milliseconds (0–5000).
- **Light + dark** — by default the same image is set as both the
  light and dark wallpaper, so it changes in dark mode too.
- **Random order** — optional instead of alphabetical cycling.
- **Auto-change** — optional slideshow interval (off by default).

The animation is drawn with the same `Meta.BackgroundActor` machinery
GNOME Shell itself uses for the desktop background, one overlay per
monitor, so your *picture-options* setting (zoom, centered, …),
and multi-monitor setups follow the desktop's background layout. CICP
colour information is passed to Mutter when the decoder exposes it;
full HDR/ICC parity with GNOME's native wallpaper renderer is not yet
guaranteed. Image decoding and wallpaper-folder enumeration use
asynchronous APIs to keep the Shell and preferences UI responsive. If
an image or effect fails to load for any reason, Wallpaperz falls back
to a plain wallpaper change instead of leaving you without a new
background.

Supported image types: jpg, jpeg, png, webp, bmp, gif, avif, svg,
tif/tiff.

## Install

Requirements: GNOME Shell 50 or 51.

```sh
./install.sh
gnome-extensions enable wallpaperz@wallpaperz.dev
```

If this is your first install, log out and back in (or restart
GNOME Shell) so the shell picks the extension up.

To open the settings:

```sh
gnome-extensions prefs wallpaperz@wallpaperz.dev
```

### Build a zip (extensions.gnome.org style)

```sh
# Run from the repository root, where metadata.json and extension.js live.
gnome-extensions pack --force .
```

Or simply zip the contents of this directory (with compiled schemas)
as `wallpaperz@wallpaperz.dev.zip` and install it via
“Extensions” → *Install from Zip* in GNOME Tweaks / Extension Manager.

## Uninstall

```sh
gnome-extensions disable wallpaperz@wallpaperz.dev
rm -rf ~/.local/share/gnome-shell/extensions/wallpaperz@wallpaperz.dev
```

## Settings reference (`org.gnome.shell.extensions.wallpaperz`)

| Key | Default | Meaning |
| --- | --- | --- |
| `folder` | `''` | Wallpaper folder; empty = `~/Pictures/Wallpapers` or `~/Pictures` |
| `recursive` | `false` | Include subfolders |
| `order` | `alphabetical` | `alphabetical` or `random` |
| `animation` | `wipe` | `none`/`wipe`/`grow`/`circle`/`swing`/`random` (older values map automatically) |
| `reverse-animation` | `false` | Play the transition backwards |
| `easing` | `auto` | `auto`/`back`/`cubic-out`/`cubic-in-out`/`elastic`/`bounce`/`circ-out`/`expo-out`/`linear` |
| `animation-duration` | `1200` | Milliseconds, 0–5000 |
| `set-both-variants` | `true` | Also set `picture-uri-dark` |
| `auto-advance-seconds` | `0` | Slideshow interval; 0 = off |
| `next-wallpaper` | `<Control>comma` | Next-wallpaper shortcut |
| `prev-wallpaper` | `<Control><Shift>comma` | Previous-wallpaper shortcut |

## Validation

Run the dependency-light project checks with:

```sh
./tests/validate.sh
```

The checks validate JavaScript syntax, installer shell syntax, project
metadata and GSettings schema structure. When `glib-compile-schemas` is
installed, they also run GLib's strict schema compiler in dry-run mode.
These static checks do not replace testing the extension inside GNOME Shell.

## Author

**arc** — [github.com/arc2898](https://github.com/arc2898/)

## License

GPL-2.0-or-later.
