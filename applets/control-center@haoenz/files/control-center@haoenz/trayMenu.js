// SPDX-License-Identifier: GPL-3.0-or-later
const {Cinnamon, Clutter, Gio, GLib, Gtk, Meta, St} = imports.gi;
const Popup = imports.ui.popupMenu;
const Core = imports.ui.extension.getCurrentExtension().imports.core;
const PROPS = 'org.freedesktop.DBus.Properties';
const WATCHER = 'org.kde.StatusNotifierWatcher';
const ITEM = 'org.kde.StatusNotifierItem';
const MENU = 'com.canonical.dbusmenu';

function call(name, path, iface, method, signature, args, cancel) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(name, path, iface, method, new GLib.Variant(signature, args),
            null, Gio.DBusCallFlags.NO_AUTO_START, 800, cancel, (bus, result) => {
                try { resolve(bus.call_finish(result).recursiveUnpack()); }
                catch (error) { reject(error); }
            });
    });
}

function wantsMenu(metadata, button) {
    if (!metadata || (button !== 1 && button !== 3)) return false;
    try {
        const both = JSON.parse(metadata)['highlight-both-menus'];
        return typeof both === 'boolean' && (button === 3 || both);
    } catch (_) { return false; }
}

function match(items, name) {
    const matches = items.filter(i => Core.trayName(i.title) === name);
    return matches.length === 1 ? matches[0] : null;
}

// Ask the same watcher that owns the XApp proxy. Never guess by list order:
// a newly registered icon could otherwise receive another application's action.
async function resolveMenu(item, cancel) {
    const [entries] = await call(item.icon.proxy.get_name_owner(), '/StatusNotifierWatcher',
        PROPS, 'Get', '(ss)', [WATCHER, 'RegisteredStatusNotifierItems'], cancel);
    const items = await Promise.all(entries.map(async entry => {
        const name = entry.split('/')[0];
        const object = entry.slice(name.length) || '/StatusNotifierItem';
        // Do not download icon pixmaps and tooltips to look up a menu.
        const get = key => call(name, object, PROPS, 'Get', '(ss)', [ITEM, key], cancel)
            .then(([value]) => value).catch(() => null);
        const title = await get('Title') || await get('Id');
        return {name, title, get};
    }));
    const source = match(items, item.name);
    const path = await source?.get('Menu');
    return path && path !== '/' ? {name: source.name, path} : null;
}

function event(menu, id, type) {
    call(menu.name, menu.path, MENU, 'Event', '(isvu)',
        [id, type, new GLib.Variant('i', 0), global.get_current_time()], null)
        .catch(e => { if (type === 'clicked') global.logWarning('Control Center: ' + e.message); });
}

function bounds(width, height, cell, naturalWidth, naturalHeight, gap) {
    const w = Math.min(naturalWidth, width - gap * 2);
    const above = cell.y1 >= height - cell.y2;
    const h = Math.min(naturalHeight, Math.max(cell.y1, height - cell.y2) - gap * 2);
    const x = Math.round(Math.max(gap, Math.min(cell.x1, width - gap - w)));
    const top = above ? cell.y1 - gap - h : cell.y2 + gap;
    const y = Math.round(Math.max(gap, Math.min(top, height - gap - h)));
    return {x1: x, y1: y, x2: x + w, y2: y + h};
}

function visibleRows(children) {
    // Hidden plugin actions can leave consecutive or trailing separators.
    const rows = [];
    for (const row of children) {
        const p = row[1];
        if (p.visible === false) continue;
        if (p.type === 'separator') {
            if (rows.length && rows[rows.length - 1][1].type !== 'separator') rows.push(row);
        } else if (p.label) rows.push(row);
    }
    if (rows.length && rows[rows.length - 1][1].type === 'separator') rows.pop();
    return rows;
}

// GTK popups created by the status watcher can be dismissed by Wayland before
// their first frame. Keep the existing Cinnamon grab and draw exported menus
// in the center. All other gestures still go to the original XApp icon.
var TrayMenu = class TrayMenu {
    constructor(owner) {
        this.owner = owner;
    }

    async activate(item, actor, button) {
        const {menu, interaction, tray} = this.owner;
        if (!menu.isOpen || this.active || interaction.popups.size) return;
        if (!Meta.is_wayland_compositor() || !wantsMenu(item.icon.proxy.metadata, button) ||
            tray.items.filter(i => i.name === item.name).length !== 1)
            return interaction.activate(item, actor, button);

        const request = this.active = new Gio.Cancellable();
        this.icon = item.icon;
        try {
            const endpoint = await resolveMenu(item, request);
            if (request !== this.active) return;
            if (!endpoint) throw new Error('No unique menu');
            this.endpoint = endpoint;
            this.parents = [];
            await this.show([0], actor);
        } catch (e) {
            if (request !== this.active) return;
            if (this.layer) global.logWarning('Control Center: ' + e.message);
            this.close();
            if (tray.items.some(i => i.icon === item.icon)) interaction.activate(item, actor, button);
        }
    }

    async show(parents, actor) {
        const id = parents[parents.length - 1];
        const request = this.active;
        this.loading = parents;
        const {name, path} = this.endpoint;
        await call(name, path, MENU, 'AboutToShow', '(i)', [id], request).catch(() => {});
        if (this.loading !== parents) return;
        const [, layout] = await call(name, path, MENU, 'GetLayout', '(iias)', [id, 1,
            ['type', 'label', 'enabled', 'visible', 'children-display', 'toggle-type', 'toggle-state', 'icon-name']], request);
        if (this.loading !== parents) return;
        const rows = visibleRows(layout[2]);
        if (!rows.length) throw new Error('Empty menu');
        if (!this.layer) this.create(actor);
        if (parents.length > this.parents.length) event(this.endpoint, id, 'opened');
        if (parents.length < this.parents.length) event(this.endpoint, this.parents[this.parents.length - 1], 'closed');
        this.parents = parents;
        this.layer.grab_key_focus();
        this.section.removeAll();
        if (id !== 0) this.row('‹  ' + this.owner.tr('Back'), {}, () => this.back());
        for (const [key, p] of rows) {
            if (p.type === 'separator') this.section.addMenuItem(new Popup.PopupSeparatorMenuItem());
            else if (p.label) {
                const sub = p['children-display'] === 'submenu';
                this.row(Core.menuLabel(p.label) + (sub ? '   ›' : ''), p, () => {
                    if (sub) this.navigate([...parents, key]);
                    else {
                        event(this.endpoint, key, 'clicked');
                        this.close();
                        this.owner.interaction.beginAction();
                    }
                });
            }
        }
        this.scroll.get_vscroll_bar().get_adjustment().set_value(0);
    }

    row(text, props, activate) {
        const row = new Popup.PopupIndicatorMenuItem(text, {sensitive: props.enabled !== false});
        if (props['toggle-type']) row.setOrnament(props['toggle-type'] === 'radio' ?
            Popup.OrnamentType.DOT : Popup.OrnamentType.CHECK, props['toggle-state'] === 1);
        else if (props['icon-name']) row.setIconName(props['icon-name']);
        if (props.enabled !== false) row.connect('activate', activate);
        this.section.addMenuItem(row);
    }

    create(actor) {
        const stack = this.owner.view.stack;
        const root = Cinnamon.util_get_transformed_allocation(stack);
        const icon = Cinnamon.util_get_transformed_allocation(actor);
        const cell = {x1: icon.x1 - root.x1, y1: icon.y1 - root.y1, y2: icon.y2 - root.y1};
        // This layer contributes no preferred size, so opening a long menu
        // never moves the tray. Only the menu contents scroll.
        this.layer = new Cinnamon.GenericContainer({reactive: true, x_expand: true, y_expand: true});
        this.section = new Popup.PopupMenuSection();
        this.scroll = new St.ScrollView({style_class: 'menu ctc-tray-menu', reactive: true,
            overlay_scrollbars: true, hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC});
        this.scroll.add_actor(this.section.actor);
        this.layer.add_child(this.scroll);
        this.layer.connect('allocate', (_, box) => {
            const [, , w, h] = this.scroll.get_preferred_size();
            this.scroll.allocate(new Clutter.ActorBox(bounds(box.x2, box.y2, cell, w, h, 6 * global.ui_scale)));
        });
        this.layer.connect('button-press-event', (layer, e) => {
            if (e.get_source() === layer) this.close();
            return Clutter.EVENT_STOP;
        });
        this.layer.connect('key-press-event', (_, e) => {
            const key = e.get_key_symbol();
            if (key === Clutter.KEY_Escape || key === Clutter.KEY_Left) this.back();
            else if (key === Clutter.KEY_Down || key === Clutter.KEY_Up)
                this.section.actor.navigate_focus(global.stage.key_focus,
                    key === Clutter.KEY_Down ? Gtk.DirectionType.DOWN : Gtk.DirectionType.UP, true);
            else return Clutter.EVENT_PROPAGATE;
            return Clutter.EVENT_STOP;
        });
        stack.add_child(this.layer);
    }

    back() {
        if (this.parents.length <= 1) return this.close();
        this.navigate(this.parents.slice(0, -1));
    }

    navigate(parents) {
        this.show(parents).catch(e => {
            if (this.loading === parents) global.logWarning('Control Center: ' + e.message);
        });
    }

    close() {
        if (!this.active) return;
        this.active.cancel();
        this.active = this.loading = this.icon = null;
        if (this.layer) {
            for (const id of this.parents.reverse()) event(this.endpoint, id, 'closed');
            if (this.owner.menu.isOpen) this.owner.menu.actor.grab_key_focus();
            this.section.destroy();
            this.layer.destroy();
            this.layer = this.section = this.scroll = null;
        }
        this.endpoint = null;
        if (this.owner.view.deferred) this.owner.changed('redraw');
    }
};
