// SPDX-License-Identifier: GPL-3.0-or-later
const { Clutter, GLib } = imports.gi;
const AppletManager = imports.ui.appletManager;

const STATUS_APPLET = 'xapp-status@cinnamon.org';
const Settings = imports.ui.settings;
let uuid;
let settings;
const EFFECT = 'wechat-work-tint';

const panels = new Map();
const proxies = new Map();
let appletsChanged = 0;
let refreshPending = 0;

function tintIcon(icon) {
    const holder = icon.icon_holder;
    const effect = holder.get_effect(EFFECT);
    const name = settings.getValue('icon-name').trim();
    const match = name && icon.proxy.name === name;
    if (!match && effect) {
        holder.remove_effect_by_name(EFFECT);
    }
    if (match && !effect) {
        const tint = new Clutter.Color({ red: 85, green: 173, blue: 255, alpha: 255 });
        holder.add_effect_with_name(EFFECT, new Clutter.ColorizeEffect({ tint }));
    }
}

function refresh() {
    refreshPending = 0;
    const applets = AppletManager.getRunningInstancesForUuid(STATUS_APPLET);
    const containers = new Set(applets.map(applet => applet.manager_container).filter(Boolean));
    const icons = new Set(applets.flatMap(applet => Object.values(applet.statusIcons || {}))
        .filter(icon => icon?.proxy && icon.icon_holder));

    for (const [container, signals] of panels) {
        if (!containers.has(container)) {
            signals.forEach(signal => container.disconnect(signal));
            panels.delete(container);
        }
    }
    for (const container of containers) {
        if (!panels.has(container)) {
            panels.set(container, ['actor-added', 'actor-removed'].map(signal =>
                container.connect(signal, scheduleRefresh)));
        }
    }

    for (const [icon, signal] of proxies) {
        if (!icons.has(icon)) {
            icon.proxy.disconnect(signal);
            proxies.delete(icon);
        }
    }
    for (const icon of icons) {
        if (!proxies.has(icon)) {
            const signal = icon.proxy.connect('g-properties-changed', (_proxy, properties) => {
                if ('Name' in properties.deep_unpack()) {
                    tintIcon(icon);
                }
            });
            proxies.set(icon, signal);
        }
        tintIcon(icon);
    }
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
    scheduleRefresh();
}

function disable() {
    if (appletsChanged) global.settings.disconnect(appletsChanged);
    appletsChanged = 0;
    settings?.finalize();
    settings = null;
    if (refreshPending) {
        GLib.source_remove(refreshPending);
        refreshPending = 0;
    }
    for (const [container, signals] of panels) {
        signals.forEach(signal => container.disconnect(signal));
    }
    panels.clear();
    for (const [icon, signal] of proxies) {
        icon.proxy.disconnect(signal);
        if (icon.icon_holder.get_effect(EFFECT)) {
            icon.icon_holder.remove_effect_by_name(EFFECT);
        }
    }
    proxies.clear();
}
