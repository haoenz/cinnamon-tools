// SPDX-License-Identifier: GPL-3.0-or-later
const { Clutter, GLib } = imports.gi;
const ByteArray = imports.byteArray;
const AppletManager = imports.ui.appletManager;
const AppletType = imports.ui.extension.Type.APPLET;
const Settings = imports.ui.settings;

const STATUS_APPLET = 'xapp-status@cinnamon.org';
const GROUPED_LIST = 'grouped-window-list@cinnamon.org';
const WINDOW_LIST = 'window-list@cinnamon.org';
const EFFECT = 'wechat-work-tint';
const WECHAT_CLASS = /^(?:com\.tencent\.)?(?:wechat|weixin)$/i;

let uuid;
let settings;
let appletsChanged = 0;
let appletLoaded = 0;
let refreshPending = 0;
const launchNames = new WeakMap();
const bindings = new Map();

function matchesWindow(window, name) {
    const classes = [window.get_wm_class(), window.get_wm_class_instance()];
    if (classes.includes(name) && !WECHAT_CLASS.test(name)) return true;
    if (!classes.some(value => WECHAT_CLASS.test(value))) return false;

    // Both Flatpak instances can have the same app ID and WM_CLASS. The
    // launcher's exec -a name survives as argv[0], even under Wayland.
    if (!launchNames.has(window)) {
        const pid = window.get_pid();
        if (!(pid > 0)) return false;
        try {
            const [, bytes] = GLib.file_get_contents(`/proc/${pid}/cmdline`);
            const end = bytes.indexOf(0);
            if (end <= 0) return false;
            const argv0 = ByteArray.toString(bytes.subarray(0, end));
            launchNames.set(window, GLib.path_get_basename(argv0));
        } catch (error) {
            // The window may be closing or the process may be inaccessible.
            return false;
        }
    }
    return launchNames.get(window) === name;
}

function addTint(holder) {
    const tint = new Clutter.Color({ red: 85, green: 173, blue: 255, alpha: 255 });
    holder.add_effect_with_name(EFFECT, new Clutter.ColorizeEffect({ tint }));
    return () => {
        if (!holder.is_finalized() && holder.get_effect(EFFECT)) {
            holder.remove_effect_by_name(EFFECT);
        }
    };
}

function watchContainer(container) {
    const signals = ['actor-added', 'actor-removed'].map(signal =>
        container.connect(signal, scheduleRefresh));
    return () => signals.forEach(id => container.disconnect(id));
}

function watchProxy(proxy) {
    const id = proxy.connect('g-properties-changed', (_proxy, properties) => {
        if ('Name' in properties.deep_unpack()) scheduleRefresh();
    });
    return () => proxy.disconnect(id);
}

function watchGroup(state) {
    // Pinned buttons can gain or lose windows without adding/removing actors.
    const id = state.connect(['metaWindows', 'lastFocused'], scheduleRefresh);
    return () => state.disconnect(id);
}

function releaseUnused(active) {
    for (const [object, release] of bindings) {
        if (!active.has(object)) {
            release();
            bindings.delete(object);
        }
    }
}

function refresh() {
    refreshPending = 0;
    const name = settings.getValue('icon-name').trim();
    const active = new Set();
    function keep(object, bind) {
        if (!object) return;
        active.add(object);
        if (!bindings.has(object)) bindings.set(object, bind(object));
    }

    for (const applet of AppletManager.getRunningInstancesForUuid(STATUS_APPLET)) {
        keep(applet.manager_container, watchContainer);
        for (const icon of Object.values(applet.statusIcons || {})) {
            keep(icon.proxy, watchProxy);
            if (name && icon.proxy?.name === name) keep(icon.icon_holder, addTint);
        }
    }

    for (const applet of AppletManager.getRunningInstancesForUuid(GROUPED_LIST)) {
        keep(applet.actor, watchContainer);
        for (const workspace of applet.workspaces || []) {
            keep(workspace.container, watchContainer);
            for (const group of workspace.appGroups || []) {
                const state = group?.groupState;
                if (!state?.metaWindows) continue;
                keep(state, watchGroup);
                // A shared button must not mark a personal window as work.
                if (name && state.metaWindows.length && state.metaWindows.every(w => matchesWindow(w, name))) {
                    keep(group.iconBox, addTint);
                }
            }
        }
    }

    for (const applet of AppletManager.getRunningInstancesForUuid(WINDOW_LIST)) {
        keep(applet.manager_container, watchContainer);
        for (const button of applet._windows || []) {
            if (name && matchesWindow(button.metaWindow, name)) keep(button._iconBox, addTint);
        }
    }

    releaseUnused(active);
    return GLib.SOURCE_REMOVE;
}

function scheduleRefresh() {
    if (!refreshPending) {
        refreshPending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, refresh);
    }
}

function init(metadata) {
    uuid = metadata.uuid;
}

function enable() {
    if (settings) return;
    settings = new Settings.ExtensionSettings({}, uuid);
    settings.connect('settings-changed', scheduleRefresh);
    appletsChanged = global.settings.connect('changed::enabled-applets', scheduleRefresh);
    appletLoaded = AppletType.connect('extension-loaded', scheduleRefresh);
    scheduleRefresh();
}

function disable() {
    if (appletLoaded) AppletType.disconnect(appletLoaded);
    appletLoaded = 0;
    if (appletsChanged) global.settings.disconnect(appletsChanged);
    appletsChanged = 0;
    settings?.finalize();
    settings = null;
    if (refreshPending) {
        GLib.source_remove(refreshPending);
        refreshPending = 0;
    }
    releaseUnused(new Set());
}
