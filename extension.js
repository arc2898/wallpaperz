// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 arc — https://github.com/arc2898/
//
// Wallpaperz — cycle through the wallpapers in a folder with a keyboard
// shortcut, with an optional animated transition (in the spirit of
// swww/waypaper on Hyprland).
//
//   Ctrl+,            next wallpaper
//   Ctrl+Shift+,      previous wallpaper (reverse order)
//
// Both shortcuts are configurable in the preferences window.

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const BACKGROUND_SCHEMA = 'org.gnome.desktop.background';
const PICTURE_URI_KEY = 'picture-uri';
const PICTURE_URI_DARK_KEY = 'picture-uri-dark';
const PICTURE_OPTIONS_KEY = 'picture-options';

const SUPPORTED_EXTENSIONS = new Set([
    '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif',
    '.avif', '.svg', '.tif', '.tiff',
]);

// The animation set is deliberately small. Former near-duplicate
// entries were folded into these plus a "reverse" option (see the
// reverse-animation setting; the previous-wallpaper shortcut also
// reverses playback):
//   fade    -> none    (GNOME's own crossfade, played the other way)
//   slide   -> wipe    (directional reveal)
//   shrink  -> grow reversed (zoom out into place)
//   center  -> circle  (centre expansion, but actually circular)
const ANIMATIONS = ['none', 'wipe', 'grow', 'circle', 'swing'];
const RANDOM_ANIMATIONS = ['wipe', 'grow', 'circle', 'swing'];
const LEGACY_ANIMATIONS = {
    fade: 'none',
    slide: 'wipe',
    shrink: 'grow',
    center: 'circle',
};

const EASINGS = {
    linear: t => t,
    easeOutCubic: t => 1 - (1 - t) ** 3,
    easeInOutCubic: t => t < 0.5 ? 4 * t ** 3 : 1 - ((-2 * t + 2) ** 3) / 2,
    // Overshoots past 1 near the end, then settles — the same juicy
    // easing CoverflowAltTab popularised for its switcher previews.
    easeOutBack: t => {
        const c1 = 1.70158;
        const c3 = c1 + 1;
        return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    },
    easeOutCirc: t => Math.sqrt(1 - Math.pow(t - 1, 2)),
    easeOutExpo: t => t >= 1 ? 1 : 1 - Math.pow(2, -10 * t),
    easeOutElastic: t => {
        if (t === 0 || t === 1)
            return t;
        const c4 = (2 * Math.PI) / 3;
        return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
    },
    easeOutBounce: t => {
        const n1 = 7.5625;
        const d1 = 2.75;
        if (t < 1 / d1)
            return n1 * t * t;
        if (t < 2 / d1)
            return n1 * (t -= 1.5 / d1) * t + 0.75;
        if (t < 2.5 / d1)
            return n1 * (t -= 2.25 / d1) * t + 0.9375;
        return n1 * (t -= 2.625 / d1) * t + 0.984375;
    },
};

const ANIMATION_EASING = {
    wipe: 'easeInOutCubic',
    circle: 'easeInOutCubic',
    swing: 'easeOutBack',
    grow: 'easeOutCubic', // forward "grow" overrides this with easeOutBack
};

// User-selectable easing curves, like CoverflowAltTab's easing setting.
// 'auto' (and anything unknown) keeps the per-animation defaults above.
const EASING_CHOICES = {
    'back': 'easeOutBack',
    'cubic-out': 'easeOutCubic',
    'cubic-in-out': 'easeInOutCubic',
    'elastic': 'easeOutElastic',
    'bounce': 'easeOutBounce',
    'circ-out': 'easeOutCirc',
    'expo-out': 'easeOutExpo',
    'linear': 'linear',
};

function naturalCompare(a, b) {
    return a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'});
}

function hasImageExtension(path) {
    const lower = path.toLowerCase();
    const dot = lower.lastIndexOf('.');
    return dot >= 0 && SUPPORTED_EXTENSIONS.has(lower.slice(dot));
}

function callAsync(start, finish) {
    return new Promise((resolve, reject) => {
        start((_source, result) => {
            try {
                resolve(finish(result));
            } catch (err) {
                reject(err);
            }
        });
    });
}

// Promisify the async file read used by the Glycin texture loader.
Gio._promisify(Gio.File.prototype, 'read_async', 'read_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'close_async', 'close_finish');

export default class WallpaperzExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._bgSettings = new Gio.Settings({schema_id: BACKGROUND_SCHEMA});
        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});

        this._changeToken = 0;
        this._animGen = 0;
        this._animTimeoutId = 0;
        this._hideTimerId = 0;
        this._pendingFile = null;
        this._overlays = [];
        this._autoTimerId = 0;

        Main.wm.addKeybinding(
            'next-wallpaper',
            this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._changeWallpaper(1));

        Main.wm.addKeybinding(
            'prev-wallpaper',
            this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._changeWallpaper(-1));

        this._autoSettingsId = this._settings.connect(
            'changed::auto-advance-seconds', () => this._restartAutoTimer());
        this._restartAutoTimer();

        // Monitors may come and go mid-animation; drop overlays sized for
        // the old layout rather than leaving them stranded.
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => {
            if (this._overlays.length)
                this._finishAnimation();
        });
    }

    disable() {
        Main.wm.removeKeybinding('next-wallpaper');
        Main.wm.removeKeybinding('prev-wallpaper');

        if (this._autoSettingsId) {
            this._settings.disconnect(this._autoSettingsId);
            this._autoSettingsId = 0;
        }
        this._stopAutoTimer();

        if (this._monitorsId && Main.layoutManager) {
            Main.layoutManager.disconnect(this._monitorsId);
            this._monitorsId = 0;
        }

        this._finishAnimation();
        this._changeToken++; // invalidate any in-flight texture load

        this._settings = null;
        this._bgSettings = null;
        this._interfaceSettings = null;
    }

    // ------------------------------------------------------------------
    // Folder handling
    // ------------------------------------------------------------------

    _resolvedFolder() {
        let folder = this._settings.get_string('folder').trim();
        if (folder.startsWith('~/'))
            folder = GLib.build_filenamev([GLib.get_home_dir(), folder.slice(2)]);
        else if (folder === '~')
            folder = GLib.get_home_dir();

        if (folder)
            return folder;

        // Prefer the conventional ~/Pictures locations. If those are absent, use
        // the configured XDG Pictures directory when one is available.
        const home = GLib.get_home_dir();
        for (const candidate of [
            GLib.build_filenamev([home, 'Pictures', 'Wallpapers']),
            GLib.build_filenamev([home, 'Pictures']),
        ]) {
            if (GLib.file_test(candidate, GLib.FileTest.IS_DIR))
                return candidate;
        }

        const pictures = GLib.get_user_special_dir(GLib.UserDirectory.PICTURE) ||
            GLib.build_filenamev([home, 'Pictures']);
        const wallpapers = GLib.build_filenamev([pictures, 'Wallpapers']);
        if (GLib.file_test(wallpapers, GLib.FileTest.IS_DIR))
            return wallpapers;
        return pictures;
    }

    async _scanFolder(folder) {
        const recursive = this._settings.get_boolean('recursive');
        const results = [];

        const visit = async dir => {
            let enumerator = null;
            try {
                enumerator = await dir.enumerate_children_async(
                    `${Gio.FILE_ATTRIBUTE_STANDARD_NAME},${Gio.FILE_ATTRIBUTE_STANDARD_TYPE}`,
                    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
                    GLib.PRIORITY_DEFAULT, null);

                // GJS exposes Gio.FileEnumerator as an async iterator. This
                // keeps large or remote folders from blocking the Shell.
                for await (const info of enumerator) {
                    const name = info.get_name();
                    const child = enumerator.get_child(info);
                    if (info.get_file_type() === Gio.FileType.DIRECTORY) {
                        if (recursive)
                            await visit(child);
                    } else if (info.get_file_type() === Gio.FileType.REGULAR &&
                        hasImageExtension(name)) {
                        const path = child.get_path();
                        if (path)
                            results.push(path);
                    }
                }
            } catch (err) {
                log(`Wallpaperz: could not scan ${dir.get_parse_name()}: ${err.message}`);
            } finally {
                if (enumerator && !enumerator.is_closed()) {
                    try {
                        await enumerator.close_async(GLib.PRIORITY_DEFAULT, null);
                    } catch (err) {
                        log(`Wallpaperz: failed to close folder scan: ${err.message}`);
                    }
                }
            }
        };

        await visit(Gio.File.new_for_path(folder));

        // "Arrange" the wallpapers alphabetically (with natural numeric
        // ordering, so img2 comes before img10).
        results.sort((a, b) => {
            const byName = naturalCompare(GLib.path_get_basename(a), GLib.path_get_basename(b));
            return byName !== 0 ? byName : naturalCompare(a, b);
        });
        return results;
    }

    _currentIndex(files) {
        // Prefer the wallpaper GNOME is actually showing. The saved path is
        // only a fallback when the active wallpaper is outside this folder.
        const shownFile = this._shownWallpaperFile();
        const shownPath = shownFile?.get_path();
        const shownIdx = shownPath ? files.indexOf(shownPath) : -1;
        if (shownIdx >= 0)
            return shownIdx;

        const savedFile = this._settings.get_string('current-file');
        if (savedFile) {
            const idx = files.indexOf(savedFile);
            if (idx >= 0)
                return idx;
        }

        const savedIndex = this._settings.get_int('current-index');
        if (savedIndex >= 0 && savedIndex < files.length)
            return savedIndex;

        return -1;
    }

    // ------------------------------------------------------------------
    // Auto-advance timer (optional slideshow; 0 = off)
    // ------------------------------------------------------------------

    _stopAutoTimer() {
        if (this._autoTimerId) {
            GLib.source_remove(this._autoTimerId);
            this._autoTimerId = 0;
        }
    }

    _restartAutoTimer() {
        this._stopAutoTimer();
        const seconds = this._settings.get_uint('auto-advance-seconds');
        if (seconds > 0) {
            this._autoTimerId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT, seconds, () => {
                    this._changeWallpaper(1);
                    return GLib.SOURCE_CONTINUE;
                });
        }
    }

    // ------------------------------------------------------------------
    // Changing the wallpaper
    // ------------------------------------------------------------------

    async _changeWallpaper(direction) {
        // Cancel any running transition; a fresh shortcut press always wins.
        this._finishAnimation();
        const token = ++this._changeToken;

        try {
            const folder = this._resolvedFolder();
            const files = await this._scanFolder(folder);
            if (token !== this._changeToken)
                return; // a newer request arrived while the folder was scanned
            if (files.length === 0) {
                Main.notify('Wallpaperz', `No wallpapers found in ${folder}`);
                return;
            }

            const current = this._currentIndex(files);
            let nextIndex;

            if (this._settings.get_string('order') === 'random' && files.length > 1) {
                do {
                    nextIndex = Math.floor(Math.random() * files.length);
                } while (nextIndex === current);
            } else if (current < 0) {
                nextIndex = direction >= 0 ? 0 : files.length - 1;
            } else {
                nextIndex = (current + direction + files.length) % files.length;
            }

            const path = files[nextIndex];
            this._settings.set_int('current-index', nextIndex);
            this._settings.set_string('current-file', path);

            await this._applyWallpaper(Gio.File.new_for_path(path), direction, token);
        } catch (err) {
            logError(err, 'Wallpaperz: failed to change wallpaper');
        }
    }

    _setBackground(file) {
        const uri = file.get_uri();
        this._bgSettings.set_string(PICTURE_URI_KEY, uri);
        if (this._settings.get_boolean('set-both-variants'))
            this._bgSettings.set_string(PICTURE_URI_DARK_KEY, uri);
    }

    async _applyWallpaper(file, direction, token) {
        let animation = this._settings.get_string('animation');
        let reversed = this._settings.get_boolean('reverse-animation');

        // Map values saved by older versions onto the reduced set.
        if (LEGACY_ANIMATIONS[animation]) {
            if (animation === 'shrink')
                reversed = !reversed;
            animation = LEGACY_ANIMATIONS[animation];
        }
        if (animation === 'random') {
            animation = RANDOM_ANIMATIONS[Math.floor(Math.random() * RANDOM_ANIMATIONS.length)];
        }

        // Effective playback direction: the previous-wallpaper shortcut
        // reverses, and so does the reverse-animation setting. The two
        // compose (reverse + previous = forward again).
        let dir = direction * (reversed ? -1 : 1);
        const duration = this._settings.get_uint('animation-duration');

        if (animation === 'none' || duration === 0 || !ANIMATIONS.includes(animation)) {
            this._setBackground(file);
            return;
        }

        // A reversed circle can't be played over the old wallpaper and
        // still end on the new one (it would shrink to nothing), so it
        // gets its own mode: the *old* image in a closing circle over
        // the already-switched background.
        if (animation === 'circle' && dir < 0) {
            if (await this._applyCircleClose(file, dir, duration, token))
                return;

            // Without the previous image, a closing circle cannot reveal the
            // requested wallpaper. Expand the new image instead of shrinking
            // it away and applying it only after the animation finishes.
            dir = 1;
        }

        // Load the new image and build overlay actors in their initial
        // (invisible/empty) state. The animation plays over the *old*
        // wallpaper first; only when it completes do we tell GNOME to
        // change the real background, which crossfades behind our now
        // fully opaque overlay. The overlay is removed once Shell's own
        // crossfade has had time to settle.
        let textureData = null;
        try {
            textureData = await this._loadTexture(file);
        } catch (err) {
            log(`Wallpaperz: animated load failed (${err.message}), falling back to plain change`);
        }

        if (token !== this._changeToken)
            return; // superseded by a newer shortcut press

        if (!textureData) {
            this._setBackground(file);
            return;
        }

        let overlays;
        try {
            overlays = this._createOverlays(textureData, {circle: animation === 'circle'});
        } catch (err) {
            logError(err, 'Wallpaperz: failed to create transition overlay');
            this._setBackground(file);
            return;
        }

        // Initial (invisible/empty) state, applied synchronously before
        // the first paint so there is no flash of the new wallpaper.
        for (const entry of overlays)
            this._applyAnimationFrame(animation, dir, 0, entry);

        this._pendingFile = file;
        this._startAnimation(overlays, animation, dir, duration, token, () => {
            this._applyPendingBackground();
            this._armHideTimer();
        });
    }

    _armHideTimer() {
        // Keep the finished overlay up while GNOME loads and
        // crossfades the real background behind it.
        this._hideTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1800, () => {
            this._hideTimerId = 0;
            this._finishAnimation();
            return GLib.SOURCE_REMOVE;
        });
    }

    _shownWallpaperFile() {
        try {
            const dark = this._interfaceSettings.get_string('color-scheme') === 'prefer-dark';
            const uri = this._bgSettings.get_string(
                dark ? PICTURE_URI_DARK_KEY : PICTURE_URI_KEY);
            const file = Gio.File.new_for_uri(uri);
            return file.get_path() ? file : null;
        } catch {
            return null;
        }
    }

    // Reversed circle: overlay the *old* wallpaper inside a circle
    // that shrinks to its centre, over the already-switched new
    // background. Returns true if it took over the transition.
    async _applyCircleClose(file, dir, duration, token) {
        const oldFile = this._shownWallpaperFile();
        if (!oldFile || oldFile.equal(file))
            return false;

        let textureData;
        try {
            textureData = await this._loadTexture(oldFile);
        } catch (err) {
            log(`Wallpaperz: closing-circle load failed (${err.message}), expanding instead`);
            return false;
        }

        if (token !== this._changeToken)
            return true; // superseded; nothing to do

        let overlays;
        try {
            overlays = this._createOverlays(textureData, {circle: true});
        } catch (err) {
            logError(err, 'Wallpaperz: failed to create closing-circle overlay');
            return false;
        }

        for (const entry of overlays)
            this._applyAnimationFrame('circle', dir, 0, entry);

        this._setBackground(file);
        this._startAnimation(overlays, 'circle', dir, duration, token, () => {
            this._armHideTimer();
        });
        return true;
    }

    _applyPendingBackground() {
        if (!this._pendingFile)
            return;
        const file = this._pendingFile;
        this._pendingFile = null;
        this._setBackground(file);
    }

    // ------------------------------------------------------------------
    // Texture loading (Glycin first, GdkPixbuf fallback)
    //
    // The overlay is a Meta.BackgroundActor fed by a Meta.Background with
    // our texture — exactly the machinery GNOME Shell itself uses to draw
    // the desktop background — so picture-options (zoom, centered, ...)
    // and multi-monitor handling behave identically to the real thing.
    // ------------------------------------------------------------------

    _makeCoglTexture(width, height, coglFormat, stride, data) {
        const clutterContext = global.stage.context;
        const clutterBackend = clutterContext.get_backend();
        const ctx = clutterBackend.get_cogl_context();

        const components =
            coglFormat === Cogl.PixelFormat.RGB_888 || coglFormat === Cogl.PixelFormat.BGR_888
                ? Cogl.TextureComponents.RGB
                : Cogl.TextureComponents.RGBA;

        let texture = Cogl.Texture2D.new_with_size(ctx, width, height);
        texture.set_components(components);

        try {
            texture.allocate();
        } catch {
            texture = Cogl.Texture2DSliced.new_with_size(ctx, width, height, Cogl.TEXTURE_MAX_WASTE);
            texture.set_components(components);
        }

        if (!texture.set_data(coglFormat, stride, data, 0))
            throw new Error('Failed to upload wallpaper texture');
        return texture;
    }

    async _loadTextureGlycin(file) {
        // Dynamic import: if this GNOME build has no Glycin typelib the
        // whole extension must not fail to load — the asynchronous pixbuf
        // fallback below handles that case.
        const glyModule = await import('gi://Gly');
        const Glycin = glyModule.default ?? glyModule;

        const stream = await file.read_async(GLib.PRIORITY_DEFAULT, null);
        try {
            const loader = Glycin.Loader.new_for_stream(stream);
            loader.set_accepted_memory_formats(
                Glycin.MemoryFormatSelection.B8G8R8A8_PREMULTIPLIED |
                Glycin.MemoryFormatSelection.A8R8G8B8_PREMULTIPLIED |
                Glycin.MemoryFormatSelection.R8G8B8A8_PREMULTIPLIED |
                Glycin.MemoryFormatSelection.B8G8R8A8 |
                Glycin.MemoryFormatSelection.A8R8G8B8 |
                Glycin.MemoryFormatSelection.A8B8G8R8 |
                Glycin.MemoryFormatSelection.R8G8B8A8 |
                Glycin.MemoryFormatSelection.B8G8R8 |
                Glycin.MemoryFormatSelection.R8G8B8);

            // Both loader.load() and image.next_frame() are synchronous in
            // the GI API. Their async counterparts keep the Shell main loop
            // responsive while Glycin decodes large or complex wallpapers.
            const image = await callAsync(
                callback => loader.load_async(null, callback),
                result => loader.load_finish(result));
            const frame = await callAsync(
                callback => image.next_frame_async(null, callback),
                result => image.next_frame_finish(result));
            const format = frame.get_memory_format();

            // NOTE: keep this mapping in sync with Shell's
            // BackgroundTextureCache._glyMemoryFormatToCogl in
            // gnome-shell's ui/background.js. The 3-channel pair is easy to
            // transpose by mistake (R8G8B8 -> RGB_888, B8G8R8 -> BGR_888);
            // getting it wrong swaps red and blue in the overlay.
            const coglFormat = {
                [Glycin.MemoryFormat.B8G8R8A8_PREMULTIPLIED]: Cogl.PixelFormat.BGRA_8888_PRE,
                [Glycin.MemoryFormat.A8R8G8B8_PREMULTIPLIED]: Cogl.PixelFormat.ARGB_8888_PRE,
                [Glycin.MemoryFormat.R8G8B8A8_PREMULTIPLIED]: Cogl.PixelFormat.RGBA_8888_PRE,
                [Glycin.MemoryFormat.B8G8R8A8]: Cogl.PixelFormat.BGRA_8888,
                [Glycin.MemoryFormat.A8R8G8B8]: Cogl.PixelFormat.ARGB_8888,
                [Glycin.MemoryFormat.R8G8B8A8]: Cogl.PixelFormat.RGBA_8888,
                [Glycin.MemoryFormat.A8B8G8R8]: Cogl.PixelFormat.ABGR_8888,
                [Glycin.MemoryFormat.R8G8B8]: Cogl.PixelFormat.RGB_888,
                [Glycin.MemoryFormat.B8G8R8]: Cogl.PixelFormat.BGR_888,
            }[format];

            if (!coglFormat)
                throw new Error(`Unsupported glycin memory format: ${format}`);

            const texture = this._makeCoglTexture(
                frame.get_width(), frame.get_height(), coglFormat,
                frame.get_stride(), frame.get_buf_bytes().get_data());

            // Preserve CICP colour state when the decoder provides it.
            let colorState = null;
            try {
                const cicp = frame.get_color_cicp();
                if (cicp) {
                    const clutterCicp = new Clutter.Cicp({
                        primaries: cicp.color_primaries,
                        transfer: cicp.transfer_characteristics,
                        matrix_coefficients: cicp.matrix_coefficients,
                        video_full_range_flag: cicp.video_full_range_flag,
                    });
                    colorState = Clutter.ColorStateParams.new_from_cicp(
                        global.stage.context, clutterCicp);
                }
            } catch {
                colorState = null;
            }

            return {texture, colorState};
        } finally {
            try {
                stream.close(null);
            } catch {
                // The decoder may already have closed the underlying stream.
            }
        }
    }

    async _loadTexturePixbuf(file) {
        const stream = await file.read_async(GLib.PRIORITY_DEFAULT, null);
        let pixbuf;
        try {
            pixbuf = await callAsync(
                callback => GdkPixbuf.Pixbuf.new_from_stream_async(stream, null, callback),
                result => GdkPixbuf.Pixbuf.new_from_stream_finish(result));
        } finally {
            try {
                stream.close(null);
            } catch {
                // Ignore close errors after decoding.
            }
        }

        const format = pixbuf.get_has_alpha()
            ? Cogl.PixelFormat.RGBA_8888
            : Cogl.PixelFormat.RGB_888;
        const texture = this._makeCoglTexture(
            pixbuf.get_width(), pixbuf.get_height(), format,
            pixbuf.get_rowstride(), pixbuf.get_pixels());
        return {texture, colorState: null};
    }

    async _loadTexture(file) {
        try {
            return await this._loadTextureGlycin(file);
        } catch (err) {
            log(`Wallpaperz: Glycin load failed (${err.message}), trying GdkPixbuf`);
            return await this._loadTexturePixbuf(file);
        }
    }

    _createOverlays({texture, colorState}, {circle = false} = {}) {
        const container = Main.layoutManager._backgroundGroup;
        if (!container)
            throw new Error('Background group not available');

        const style = this._bgSettings.get_enum(PICTURE_OPTIONS_KEY);
        const background = new Meta.Background({meta_display: global.display});
        try {
            background.set_texture(texture, style, colorState);
        } catch {
            background.set_texture(texture, style);
        }

        const overlays = [];
        try {
            const monitors = Main.layoutManager.monitors;
            for (let i = 0; i < monitors.length; i++) {
                const monitor = monitors[i];
                const actor = new Meta.BackgroundActor({
                    meta_display: global.display,
                    monitor: i,
                    request_mode: Clutter.RequestMode.CONTENT_SIZE,
                });
                actor.content.set({background, vignette: false});
                actor.set_position(monitor.x, monitor.y);
                // Appended last, so it sits above GNOME's own background
                // actors but still below every window.
                container.add_child(actor);

                // The circle animation clips via the background content's
                // own rounded-clip support (actor-local bounds + corner
                // radius = a circle when width == height == 2r). This is
                // Mutter-native, unlike a custom shader effect whose
                // texture binding proved unreliable on real hardware.
                let clipRect = null;
                if (circle && typeof actor.content.set_rounded_clip_bounds === 'function' &&
                    typeof actor.content.set_rounded_clip_radius === 'function') {
                    try {
                        clipRect = Graphene.Rect.alloc();
                    } catch {
                        clipRect = null; // fall back to a rectangular clip
                    }
                }
                overlays.push({actor, monitor, clipRect});
            }
        } catch (err) {
            for (const {actor} of overlays)
                actor.destroy();
            throw err;
        }
        return overlays;
    }

    // ------------------------------------------------------------------
    // Animation
    // ------------------------------------------------------------------

    _applyAnimationFrame(animation, dir, progress, entry) {
        const {actor, monitor, clipRect} = entry;
        const {width, height} = monitor;
        // Progress is already eased by the caller and may legitimately
        // overshoot past 1 (easeOutBack). Only clamp for the maths that
        // needs a true 0..1 range.
        const p = Math.min(1, Math.max(0, progress));

        switch (animation) {
        case 'wipe': {
            // Reveal left-to-right going forward, right-to-left reversed.
            const w = Math.max(1, Math.round(width * p));
            const x = dir > 0 ? 0 : width - w;
            actor.set_clip(x, 0, w, height);
            break;
        }

        case 'grow': {
            actor.set_pivot_point(0.5, 0.5);
            if (dir > 0) {
                // Zoom in from the centre with an easeOutBack overshoot
                // past full size, plus a slight Y tilt that settles —
                // a nod to CoverflowAltTab's scale+tilt transitions.
                actor.scale_x = actor.scale_y = Math.min(1.15, Math.max(0.01, progress));
                actor.rotation_angle_y = -6 * (1 - p);
            } else {
                // Reversed: zoom out into place (the old "shrink").
                actor.scale_x = actor.scale_y = 1.25 - 0.25 * p;
                actor.rotation_angle_y = 6 * (1 - p);
            }
            break;
        }

        case 'swing': {
            // CoverflowAltTab-style card swing: the new wallpaper hinges
            // on one vertical edge and swings in flat, like a coverflow
            // preview rotating into place. Forward hinges on the right
            // edge (card arrives from the right), reversed on the left.
            // With back-easing the angle overshoots slightly past flat
            // and settles — the jelly swing coverflow previews have.
            actor.set_pivot_point(dir > 0 ? 1 : 0, 0.5);
            const startAngle = dir > 0 ? -55 : 55;
            actor.rotation_angle_y = startAngle * (1 - progress);
            const s = 0.85 + 0.15 * p;
            actor.scale_x = actor.scale_y = s;
            break;
        }

        case 'circle': {
            // Forward: circle of new wallpaper expands from the centre.
            // Reversed: circle of old wallpaper closes to the centre
            // (handled by _applyCircleClose with its own overlay).
            const radiusFrac = dir > 0 ? p : 1 - p;
            if (clipRect) {
                // Radius needed to cover the corners at full progress.
                const maxR = Math.hypot(width, height) / 2;
                const r = Math.max(0, radiusFrac) * maxR;
                clipRect.init(width / 2 - r, height / 2 - r, 2 * r, 2 * r);
                actor.content.set_rounded_clip_bounds(clipRect);
                actor.content.set_rounded_clip_radius(r);
            } else {
                const w = Math.max(1, Math.round(width * radiusFrac));
                const h = Math.max(1, Math.round(height * radiusFrac));
                actor.set_clip((width - w) / 2, (height - h) / 2, w, h);
            }
            break;
        }

        default:
            actor.opacity = 255;
            break;
        }
    }

    _resetActorState(entry) {
        const {actor, monitor, clipRect} = entry;
        actor.opacity = 255;
        actor.translation_x = 0;
        actor.translation_y = 0;
        actor.scale_x = 1;
        actor.scale_y = 1;
        actor.rotation_angle_y = 0;
        actor.set_pivot_point(0, 0);
        actor.remove_clip();
        if (clipRect) {
            clipRect.init(0, 0, monitor.width, monitor.height);
            actor.content.set_rounded_clip_bounds(clipRect);
            actor.content.set_rounded_clip_radius(0);
        }
    }

    _startAnimation(overlays, animation, dir, duration, token, onComplete) {
        this._overlays = overlays;
        const gen = ++this._animGen;
        const userEase = EASING_CHOICES[this._settings.get_string('easing')];
        const easeName = userEase ??
            (animation === 'grow' && dir > 0
                ? 'easeOutBack'
                : (ANIMATION_EASING[animation] ?? 'linear'));
        const ease = EASINGS[easeName] ?? EASINGS.linear;
        const dur = Math.max(1, duration);
        const start = GLib.get_monotonic_time();

        // Drive the tween from a GLib timeout rather than a
        // Clutter.Timeline: a bare Timeline with no actor has no frame
        // clock to tick from (Clutter warns and never emits new-frame),
        // which would leave the overlay frozen mid-transition. A 16ms
        // timeout gives an effective ~60fps update everywhere,
        // including headless shells.
        this._animTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            if (gen !== this._animGen || token !== this._changeToken)
                return GLib.SOURCE_REMOVE;

            const elapsed = (GLib.get_monotonic_time() - start) / 1000;
            const raw = Math.min(1, elapsed / dur);
            const progress = ease(raw);

            for (const entry of overlays)
                this._applyAnimationFrame(animation, dir, progress, entry);

            if (raw >= 1) {
                this._animTimeoutId = 0;
                onComplete?.();
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _finishAnimation() {
        this._animGen++;

        if (this._animTimeoutId) {
            GLib.source_remove(this._animTimeoutId);
            this._animTimeoutId = 0;
        }
        if (this._hideTimerId) {
            GLib.source_remove(this._hideTimerId);
            this._hideTimerId = 0;
        }

        // If we were interrupted mid-transition, still land on the
        // intended wallpaper rather than leaving the old one in place.
        this._applyPendingBackground();

        for (const entry of this._overlays) {
            try {
                this._resetActorState(entry);
                entry.actor.destroy();
            } catch (err) {
                log(`Wallpaperz: failed to remove transition overlay: ${err.message}`);
            }
        }
        this._overlays = [];
    }
}
