// SPDX-License-Identifier: GPL-3.0-or-later
const {Clutter, Gio, GObject, St} = imports.gi;
const Main = imports.ui.main;
const AppletManager = imports.ui.appletManager;
const AppletType = imports.ui.extension.Type.APPLET;
const Me = imports.ui.extension.getCurrentExtension();
const Core = Me.imports.core;

function image(item, size) {
    // Clone only the graphic. Its container owns effects and survives icon changes.
    const holder = item.icon.icon_holder;
    if (holder?.visible && holder.child) {
        // A replacement St.Icon under a hidden panel button never maps, so it
        // may still be waiting for its first style pass to load the texture.
        if (holder.child instanceof St.Icon && holder.child.get_stage()) holder.child.ensure_style();
        const [, , width, height] = holder.get_preferred_size();
        if (width > 0 && height > 0) return mirror(holder, size, width, height);
    }
    const name = item.icon.proxy.icon_name || 'application-x-executable';
    const options = {icon_size: size, icon_type: name.endsWith('-symbolic') ?
        St.IconType.SYMBOLIC : St.IconType.FULLCOLOR};
    if (name.startsWith('/')) options.gicon = new Gio.FileIcon({file: Gio.File.new_for_path(name)});
    else options.icon_name = name;
    return new St.Icon(options);
}

function mirror(holder, size, width, height) {
    const side = size * global.ui_scale;
    const clone = new Clutter.Clone({source: holder, width: side, height: side,
        x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, reactive: false});
    // Hidden holders use their natural size. Pinned holders also contain panel
    // padding, so compensate for it to keep the graphic's original aspect ratio.
    const extent = Math.max(width, height, side);
    const onPanel = holder.mapped && holder.has_allocation();
    clone.set_pivot_point(0.5, 0.5);
    clone.set_scale((onPanel ? holder.width : width) / extent, (onPanel ? holder.height : height) / extent);
    return clone;
}

// Use the existing XApp host. Never move its actors or take ownership of the bus.
var Tray = class Tray {
    constructor(owner, changed) {
        this.owner = owner;
        this.changed = changed;
        this.visibility = new Core.Visibility();
        this.items = [];
        this.links = [];
        this.applets = global.settings.connect('changed::enabled-applets', changed);
        this.edit = global.settings.connect('changed::panel-edit-mode', changed);
        this.loaded = AppletType.connect('extension-loaded', changed);
        this.bluetoothHidden = false;
    }

    setBluetoothHidden(hidden) {
        // Changing a role immediately rebuilds the XApp host's icon list.
        // Blueman's D-Bus menu remains available independently of its icon.
        if (hidden === this.bluetoothHidden) return;
        this.bluetoothHidden = hidden;
        if (hidden) Main.systrayManager.registerTrayIconReplacement('blueman', Me.uuid);
        else Main.systrayManager.unregisterTrayIconReplacement(Me.uuid);
    }

    watch(object, signal) {
        this.links.push([object, object.connect(signal, this.changed)]);
    }

    clear() {
        for (const [object, id] of this.links)
            if (!object.is_finalized() && GObject.signal_handler_is_connected(object, id)) object.disconnect(id);
        this.links = [];
    }

    instances(name) {
        return AppletManager.getRunningInstancesForUuid(name + '@cinnamon.org')
            .filter(a => a.panel && a.panel === this.owner.panel);
    }

    sync() {
        this.clear();
        const prefs = this.owner.settings;
        const hidden = prefs.getValue('hidden');
        const editing = global.settings.get_boolean('panel-edit-mode');
        const c = this.owner.controls;
        // Keep one source of truth for native buttons and our panel shortcuts.
        this.managed = new Set();
        if (!editing) {
            if (!hidden.includes('volume') && c.stream(false)) this.managed.add('sound');
            if (!hidden.includes('wifi') && c.network?.nm.nm_running) this.managed.add('network');
            if (!hidden.includes('bluetooth') && c.bluetooth) this.managed.add('bluetooth');
            if (!hidden.includes('power') && (c.battery || c.onBattery != null)) this.managed.add('power');
            if (!hidden.includes('microphone') && c.stream(true)) this.managed.add('microphone');
        }
        this.setBluetoothHidden(this.managed.has('bluetooth'));
        const pins = prefs.getValue('pins');
        const targets = new Map();
        this.host = this.instances('xapp-status')[0];
        this.collect = !editing && prefs.getValue('collect') && !hidden.includes('tray');
        this.items = [];
        if (this.host?.manager_container) {
            this.watch(this.host.manager_container, 'actor-added');
            this.watch(this.host.manager_container, 'actor-removed');
            for (const icon of Object.values(this.host.statusIcons)) {
                const proxy = icon.proxy;
                this.watch(proxy, 'g-properties-changed');
                const name = Core.trayName(proxy.name);
                // A released Blueman button belongs on the panel, even if collection is on.
                if (!name || !proxy.visible || name === 'blueman') continue;
                // File-backed icons may finish loading after the popup has opened.
                if (icon.icon_holder && !icon.icon_holder.child) this.watch(icon.icon_holder, 'actor-added');
                const pinned = pins.includes(name);
                this.items.push({name, icon, pinned});
                if (this.collect && !pinned) targets.set(icon.actor, () => proxy.visible);
                // Pinning can allocate the panel after the editor has drawn its row.
                else if (icon.icon_holder) this.watch(icon.icon_holder, 'notify::allocation');
            }
        }
        this.order = Core.ordered(this.items.map(i => i.name), prefs.getValue('trayOrder'));
        this.items.sort((a, b) => this.order.indexOf(a.name) - this.order.indexOf(b.name));

        this.replaced = new Set();
        for (const name of ['sound', 'network', 'power']) {
            if (!this.managed.has(name)) continue;
            for (const applet of this.instances(name)) {
                this.replaced.add(applet);
                targets.set(applet.actor, () => true);
            }
        }
        this.visibility.sync(targets);
        for (const actor of targets.keys()) this.watch(actor, 'notify::visible');
    }

    destroy() {
        global.settings.disconnect(this.applets);
        global.settings.disconnect(this.edit);
        AppletType.disconnect(this.loaded);
        this.clear();
        this.visibility.sync(new Map());
        this.setBluetoothHidden(false);
    }
};
