// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 arc — https://github.com/arc2898/
//
// Wallpaperz preferences: wallpaper folder, shortcuts, transition
// animation and cycling behaviour.

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SUPPORTED_EXTENSIONS = new Set([
    '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif',
    '.avif', '.svg', '.tif', '.tiff',
]);

Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'close_async', 'close_finish');

// NOTE: these must be built inside functions called from
// fillPreferencesWindow(), not at module scope: gettext() may only be
// called while an extension context is active, and top-level module
// code runs before that ("gettext can only be called from extensions").
function animationOptions() {
    return [
        ['none', _('None (GNOME default)')],
        ['wipe', _('Wipe')],
        ['grow', _('Grow (zoom from centre)')],
        ['circle', _('Circle expansion')],
        ['swing', _('Swing (coverflow card)')],
        ['random', _('Random')],
    ];
}

function easingOptions() {
    return [
        ['auto', _('Automatic (per animation)')],
        ['back', _('Back (overshoot)')],
        ['cubic-out', _('Cubic out')],
        ['cubic-in-out', _('Cubic in-out')],
        ['elastic', _('Elastic')],
        ['bounce', _('Bounce')],
        ['circ-out', _('Circular out')],
        ['expo-out', _('Exponential out')],
        ['linear', _('Linear')],
    ];
}

function orderOptions() {
    return [
        ['alphabetical', _('Alphabetical (in order)')],
        ['random', _('Random')],
    ];
}

const DEFAULT_ACCELS = {
    'next-wallpaper': ['<Control>comma'],
    'prev-wallpaper': ['<Control><Shift>comma'],
};

function resolvedFolder(settings) {
    let folder = settings.get_string('folder').trim();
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

async function countWallpapers(settings) {
    const root = Gio.File.new_for_path(resolvedFolder(settings));
    const recursive = settings.get_boolean('recursive');
    let count = 0;

    const visit = async dir => {
        let enumerator = null;
        try {
            enumerator = await dir.enumerate_children_async(
                `${Gio.FILE_ATTRIBUTE_STANDARD_NAME},${Gio.FILE_ATTRIBUTE_STANDARD_TYPE}`,
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
                GLib.PRIORITY_DEFAULT, null);

            for await (const info of enumerator) {
                const name = info.get_name();
                if (info.get_file_type() === Gio.FileType.DIRECTORY) {
                    if (recursive)
                        await visit(enumerator.get_child(info));
                } else if (info.get_file_type() === Gio.FileType.REGULAR) {
                    const dot = name.toLowerCase().lastIndexOf('.');
                    if (dot >= 0 && SUPPORTED_EXTENSIONS.has(name.toLowerCase().slice(dot)))
                        count++;
                }
            }
        } catch {
            // An unreadable folder contributes no wallpapers to the count.
        } finally {
            if (enumerator && !enumerator.is_closed()) {
                try {
                    await enumerator.close_async(GLib.PRIORITY_DEFAULT, null);
                } catch {
                    // The UI count is best-effort; close failures are harmless.
                }
            }
        }
    };

    await visit(root);
    return count;
}

function formatAccel(accels) {
    if (!accels || accels.length === 0)
        return _('Disabled');
    try {
        // Gtk.accelerator_get_label() takes a keyval + modifiers, so
        // parse the accelerator string first.
        const [ok, keyval, mods] = Gtk.accelerator_parse(accels[0]);
        if (ok)
            return Gtk.accelerator_get_label(keyval, mods);
    } catch {
        // Fall through to the raw accelerator string.
    }
    return accels[0];
}

export default class WallpaperzPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        this._window = window;
        this._folderScanGeneration = 0;
        const settings = this.getSettings();
        window.set_default_size(640, 720);

        const page = new Adw.PreferencesPage({
            title: _('Wallpaperz'),
            icon_name: 'preferences-desktop-wallpaper-symbolic',
        });
        window.add(page);

        page.add(this._buildFolderGroup(settings, window));
        page.add(this._buildShortcutsGroup(settings));
        page.add(this._buildAnimationGroup(settings));
        page.add(this._buildBehaviourGroup(settings));
    }

    // ------------------------------------------------------------------
    // Folder
    // ------------------------------------------------------------------

    _buildFolderGroup(settings, window) {
        const group = new Adw.PreferencesGroup({
            title: _('Wallpaper Folder'),
            description: _('Wallpapers are cycled through this folder in alphabetical order.'),
        });

        const folderRow = new Adw.ActionRow({
            title: _('Folder'),
            subtitle: resolvedFolder(settings),
        });
        this._folderRow = folderRow;

        const chooseButton = new Gtk.Button({
            label: _('Choose…'),
            valign: Gtk.Align.CENTER,
        });
        chooseButton.connect('clicked', () => this._chooseFolder(settings, window));
        folderRow.add_suffix(chooseButton);
        folderRow.activatable_widget = chooseButton;
        group.add(folderRow);

        const defaultRow = new Adw.ActionRow({
            title: _('Use default folder'),
            subtitle: '~/Pictures/Wallpapers if it exists, otherwise ~/Pictures',
        });
        const resetButton = new Gtk.Button({
            label: _('Reset'),
            valign: Gtk.Align.CENTER,
        });
        resetButton.connect('clicked', () => {
            settings.set_string('folder', '');
            this._refreshFolderLabels(settings);
        });
        defaultRow.add_suffix(resetButton);
        defaultRow.activatable_widget = resetButton;
        group.add(defaultRow);

        const recursiveRow = this._switchRow(settings, 'recursive', {
            title: _('Include subfolders'),
            subtitle: _('Also look for wallpapers inside subfolders'),
        });
        recursiveRow.connect('notify::active', () => this._refreshFolderLabels(settings));
        group.add(recursiveRow);

        this._countRow = new Adw.ActionRow({
            title: _('Wallpapers found'),
        });
        group.add(this._countRow);
        this._refreshFolderLabels(settings);

        settings.connect('changed::folder', () => this._refreshFolderLabels(settings));

        return group;
    }

    _refreshFolderLabels(settings) {
        const generation = ++this._folderScanGeneration;
        if (this._folderRow)
            this._folderRow.subtitle = resolvedFolder(settings);
        if (this._countRow) {
            this._countRow.subtitle = _('Scanning…');
            countWallpapers(settings).then(count => {
                if (generation !== this._folderScanGeneration || !this._countRow)
                    return;
                this._countRow.subtitle = count === 1
                    ? _('1 wallpaper')
                    : _('%d wallpapers').format(count);
            }).catch(() => {
                if (generation === this._folderScanGeneration && this._countRow)
                    this._countRow.subtitle = _('Unable to scan folder');
            });
        }
    }

    _chooseFolder(settings, window) {
        const dialog = new Gtk.FileDialog({
            title: _('Select wallpaper folder'),
            accept_label: _('Select'),
            modal: true,
        });
        dialog.set_initial_folder(Gio.File.new_for_path(resolvedFolder(settings)));
        dialog.select_folder(window, null, (dlg, result) => {
            try {
                const file = dlg.select_folder_finish(result);
                settings.set_string('folder', file.get_path());
            } catch {
                // User cancelled the dialog.
            }
        });
    }

    // ------------------------------------------------------------------
    // Shortcuts
    // ------------------------------------------------------------------

    _buildShortcutsGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Keyboard Shortcuts'),
            description: _('Ctrl+, goes to the next wallpaper; Ctrl+Shift+, goes back to the previous one.'),
        });

        group.add(this._shortcutRow(settings, 'next-wallpaper',
            _('Next wallpaper'), _('Move to the next wallpaper in the folder')));
        group.add(this._shortcutRow(settings, 'prev-wallpaper',
            _('Previous wallpaper'), _('Move to the previous wallpaper (reverse order)')));

        const resetRow = new Adw.ActionRow({
            title: _('Restore default shortcuts'),
            subtitle: _('<Control>comma and <Control><Shift>comma'),
        });
        const resetButton = new Gtk.Button({
            label: _('Reset'),
            valign: Gtk.Align.CENTER,
        });
        resetButton.connect('clicked', () => {
            for (const [key, accels] of Object.entries(DEFAULT_ACCELS))
                settings.set_strv(key, accels);
        });
        resetRow.add_suffix(resetButton);
        resetRow.activatable_widget = resetButton;
        group.add(resetRow);

        return group;
    }

    _shortcutRow(settings, key, title, subtitle) {
        const row = new Adw.ActionRow({title, subtitle});

        const label = new Gtk.Label({
            label: formatAccel(settings.get_strv(key)),
            valign: Gtk.Align.CENTER,
        });
        label.add_css_class('dim-label');
        row.add_suffix(label);

        const button = new Gtk.Button({
            label: _('Change'),
            valign: Gtk.Align.CENTER,
        });
        row.add_suffix(button);
        row.activatable_widget = button;

        const syncLabel = () => {
            label.label = formatAccel(settings.get_strv(key));
            button.label = _('Change');
        };
        settings.connect(`changed::${key}`, syncLabel);

        let capturing = false;
        const keyController = new Gtk.EventControllerKey();
        button.add_controller(keyController);

        const cancelCapture = () => {
            capturing = false;
            button.remove_css_class('destructive-action');
            syncLabel();
        };

        button.connect('clicked', () => {
            capturing = true;
            button.label = _('Press shortcut keys…');
            button.add_css_class('destructive-action');
            button.grab_focus();
        });

        // GTK4 removed the focus-out-event widget signal; use a focus
        // controller's leave signal to cancel capture on focus loss.
        const focusController = new Gtk.EventControllerFocus();
        focusController.connect('leave', () => {
            if (capturing)
                cancelCapture();
        });
        button.add_controller(focusController);

        keyController.connect('key-pressed', (_controller, keyval, _keycode, state) => {
            if (!capturing)
                return Gdk.EVENT_PROPAGATE;

            // Escape cancels, Backspace disables the shortcut.
            if (keyval === Gdk.KEY_Escape) {
                cancelCapture();
                return Gdk.EVENT_STOP;
            }
            if (keyval === Gdk.KEY_BackSpace) {
                settings.set_strv(key, []);
                capturing = false;
                button.remove_css_class('destructive-action');
                syncLabel();
                return Gdk.EVENT_STOP;
            }

            // Ignore presses of modifier keys on their own.
            const modifiers = new Set([
                Gdk.KEY_Control_L, Gdk.KEY_Control_R,
                Gdk.KEY_Shift_L, Gdk.KEY_Shift_R,
                Gdk.KEY_Alt_L, Gdk.KEY_Alt_R,
                Gdk.KEY_Super_L, Gdk.KEY_Super_R,
                Gdk.KEY_Meta_L, Gdk.KEY_Meta_R,
            ]);
            if (modifiers.has(keyval))
                return Gdk.EVENT_STOP;

            const accel = Gtk.accelerator_name(
                keyval, state & Gtk.accelerator_get_default_mod_mask());

            if (accel) {
                settings.set_strv(key, [accel]);
                capturing = false;
                button.remove_css_class('destructive-action');
                syncLabel();
            }
            return Gdk.EVENT_STOP;
        });

        return row;
    }

    // ------------------------------------------------------------------
    // Animation
    // ------------------------------------------------------------------

    _buildAnimationGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Transition Animation'),
            description: _('Played over the desktop when the wallpaper changes. '
                + 'The previous-wallpaper shortcut (Shift) plays it in reverse; '
                + 'the Reverse option below flips it for the next shortcut too.'),
        });

        const animations = animationOptions();
        const animationRow = new Adw.ComboRow({
            title: _('Animation'),
            model: Gtk.StringList.new(animations.map(([, label]) => label)),
        });
        animationRow.selected = Math.max(0,
            animations.findIndex(([value]) => value === settings.get_string('animation')));
        animationRow.connect('notify::selected', () => {
            const [value] = animations[animationRow.selected] ?? animations[0];
            settings.set_string('animation', value);
        });
        group.add(animationRow);

        group.add(this._spinRow(settings, {
            key: 'animation-duration',
            title: _('Animation duration'),
            subtitle: _('Duration in milliseconds; 0 plays the instant GNOME change'),
            lower: 0,
            upper: 5000,
            step: 100,
            page: 500,
        }));

        group.add(this._switchRow(settings, 'reverse-animation', {
            title: _('Reverse animation'),
            subtitle: _('Play it backwards: wipe from the other edge, grow as a zoom-out, '
                + 'circle closing over the previous wallpaper'),
        }));

        const easings = easingOptions();
        const easingRow = new Adw.ComboRow({
            title: _('Easing'),
            subtitle: _('Shape of the transition curve, like CoverflowAltTab'),
            model: Gtk.StringList.new(easings.map(([, label]) => label)),
        });
        easingRow.selected = Math.max(0,
            easings.findIndex(([value]) => value === settings.get_string('easing')));
        easingRow.connect('notify::selected', () => {
            const [value] = easings[easingRow.selected] ?? easings[0];
            settings.set_string('easing', value);
        });
        group.add(easingRow);

        return group;
    }

    // ------------------------------------------------------------------
    // Behaviour
    // ------------------------------------------------------------------

    _buildBehaviourGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Cycling'),
        });

        const orders = orderOptions();
        const orderRow = new Adw.ComboRow({
            title: _('Order'),
            subtitle: _('Alphabetical cycles in order; random also changes direction'),
            model: Gtk.StringList.new(orders.map(([, label]) => label)),
        });
        orderRow.selected = Math.max(0,
            orders.findIndex(([value]) => value === settings.get_string('order')));
        orderRow.connect('notify::selected', () => {
            const [value] = orders[orderRow.selected] ?? orders[0];
            settings.set_string('order', value);
        });
        group.add(orderRow);

        group.add(this._switchRow(settings, 'set-both-variants', {
            title: _('Set light and dark wallpaper'),
            subtitle: _('Apply the same image to the dark-variant wallpaper too'),
        }));

        group.add(this._spinRow(settings, {
            key: 'auto-advance-seconds',
            title: _('Auto-change interval'),
            subtitle: _('Seconds between automatic changes; 0 disables'),
            lower: 0,
            upper: 86400,
            step: 10,
            page: 60,
        }));

        return group;
    }

    // ------------------------------------------------------------------
    // Row helpers
    // ------------------------------------------------------------------

    _switchRow(settings, key, {title, subtitle = null}) {
        const row = new Adw.SwitchRow({title, subtitle});
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _spinRow(settings, {key, title, subtitle = null, lower, upper, step = 1, page = 10}) {
        const adjustment = new Gtk.Adjustment({
            lower,
            upper,
            step_increment: step,
            page_increment: page,
            value: settings.get_uint(key),
        });
        const row = new Adw.SpinRow({
            title,
            subtitle,
            adjustment,
            digits: 0,
            snap_to_ticks: true,
        });
        row.connect('notify::value', () => {
            settings.set_uint(key, Math.round(row.value));
        });
        settings.connect(`changed::${key}`, () => {
            const value = settings.get_uint(key);
            if (Math.round(row.value) !== value)
                row.value = value;
        });
        return row;
    }
}
