// SPDX-License-Identifier: GPL-3.0-or-later
const { Cinnamon, GLib, Meta } = imports.gi;
const Main = imports.ui.main;
const Util = imports.misc.util;

const MAX_INTERVAL_US = 350 * 1000;
const Gettext = imports.gettext;
let uuid;

function toggleLauncher() {
    const local = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'vicinae']);
    const program = GLib.file_test(local, GLib.FileTest.IS_EXECUTABLE) ? local : GLib.find_program_in_path('vicinae');
    if (program)
        Util.spawn([program, 'toggle']);
    else
        Main.notify(Gettext.dgettext(uuid, 'Vicinae Double Tap'), Gettext.dgettext(uuid, 'Vicinae was not found.'));
}

const registered = [];
let lastKey = null;
let lastTime = 0;

// Cinnamon handles modifier-only shortcuts on release, excluding Ctrl+key chords.
function onTap(key) {
    if (Main.actionMode !== Cinnamon.ActionMode.NORMAL) {
        lastKey = null;
        return;
    }
    const now = GLib.get_monotonic_time();
    if (lastKey === key && now - lastTime <= MAX_INTERVAL_US) {
        lastKey = null;
        toggleLauncher();
        return;
    }
    lastKey = key;
    lastTime = now;
}

function init(metadata) {
    uuid = metadata.uuid;
    Gettext.bindtextdomain(uuid, GLib.get_home_dir() + '/.local/share/locale');
}

function enable() {
    if (!Meta.is_wayland_compositor() || registered.length)
        return;

    for (const key of ['Control_L', 'Control_R']) {
        const name = 'vicinae-double-tap-' + key;
        if (Main.keybindingManager.addHotKey(name, key, () => onTap(key))) {
            registered.push(name);
        } else {
            global.logWarning('Vicinae: unable to bind ' + key);
        }
    }
}

function disable() {
    for (const name of registered)
        Main.keybindingManager.removeHotKey(name);
    registered.length = 0;
    lastKey = null;
    lastTime = 0;
}
