// SPDX-License-Identifier: GPL-3.0-or-later
const {GLib, Pango, St} = imports.gi;
const AppletManager = imports.ui.appletManager;
const AppletType = imports.ui.extension.Type.APPLET;
const Me = imports.ui.extension.getCurrentExtension();
const {control, label} = Me.imports.card;
const Backdrop = Me.imports.backdrop;
const Groups = Me.imports.groups;
const _ = text => imports.gettext.dgettext('notification-plus@haoenz', text);
const UUID = 'notifications@cinnamon.org';

function add(row, item, expand = false) {
    row.add(item, {expand, x_fill: true, y_fill: false, y_align: St.Align.MIDDLE});
}

function timestamp(date, now, use24h) {
    const format = use24h ? '%H:%M' : '%I:%M %p';
    return date.toLocaleFormat(date.toDateString() === now.toDateString() ? format : '%x ' + format);
}

// Cinnamon may take the same actor back for a replacement banner. Leave its
// original labels and its native body, hyperlinks, images and actions intact.
class Entry {
    constructor(n, use24h) {
        this.notification = n;
        this.header = new St.BoxLayout({style_class: 'np-heading'});
        this.title = label('', 'np-title');
        this.title.clutter_text.line_wrap = true;
        this.title.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this.title.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this.time = label('', 'np-time');
        add(this.header, this.title, true);
        add(this.header, this.time);
        this.visible = n._bannerBox.visible;
        // St treats a stylesheet width as a minimum. An inline minimum lets
        // PopupMenu shrink the table to the usable width of its monitor.
        this.style = n._table.style;
        n._table.style = (this.style ? this.style + '; ' : '') + 'min-width: 0;';
        // St.Table reserves space for hidden children by default.
        this.allocateHidden = n._table.child_get_allocate_hidden(n._bannerBox);
        n._table.child_set_allocate_hidden(n._bannerBox, false);
        n._bannerBox.hide();
        n._table.add(this.header, {row: 0, col: 1, col_span: 2, x_expand: true, y_expand: false, y_fill: false});
        this.refresh(new Date(), use24h);
        // Cinnamon writes markup directly to ClutterText before updating the
        // body. Wait for the replacement to finish, including its new icon.
        this.changed = n._titleLabel.clutter_text.connect('text-changed', () => {
            if (this.pending) return;
            this.pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this.pending = 0;
                if (!n._destroyed) this.refresh(new Date(), this.use24h);
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    refresh(now, use24h) {
        const n = this.notification;
        this.use24h = use24h;
        this.time.text = timestamp(n._timestamp, now, use24h);
        const title = n._titleLabel.clutter_text.text;
        const parts = Groups.heading(n.source.title, title, !!n._scrollArea);
        this.title.text = parts.source ? parts.source + '\n' + parts.title : parts.title || _('Notification');
        if (n._icon && this.icon !== n._icon) {
            this.icon = n._icon;
            this.span = n._table.child_get_row_span(this.icon);
            if (this.icon instanceof St.Icon) {
                this.size = this.icon.icon_size;
                this.icon.icon_size = 40;
            }
        }
        if (n._icon) n._table.child_set(n._icon, {row_span: n._scrollArea ? 2 : 1});
    }

    restore() {
        const n = this.notification;
        if (this.pending) GLib.source_remove(this.pending);
        if (n._destroyed || n._table.is_finalized()) return;
        n._titleLabel.clutter_text.disconnect(this.changed);
        this.header.destroy();
        n._table.style = this.style;
        n._table.child_set_allocate_hidden(n._bannerBox, this.allocateHidden);
        n._bannerBox.visible = this.visible;
        if (this.icon && this.icon === n._icon) {
            n._table.child_set(this.icon, {row_span: this.span});
            if (this.icon instanceof St.Icon) this.icon.icon_size = this.size;
        }
    }
}

class Center {
    constructor(applet) {
        this.applet = applet;
        this.menu = applet.menu;
        this.bin = applet._notificationbin;
        this.entries = new Map();
        this.signals = [];
    }

    listen(actor, signal, callback) {
        this.signals.push([actor, actor.connect(signal, callback)]);
    }

    start() {
        const a = this.applet;
        this.previousStyle = this.menu.customStyleClass;
        this.style = [this.previousStyle, 'np-center'].filter(Boolean).join(' ');
        this.menu.setCustomStyleClass(this.style);
        this.bin.add_style_class_name('np-history');
        this.overlay = a.scrollview.overlay_scrollbars;
        a.scrollview.overlay_scrollbars = true;

        this.header = new St.BoxLayout({style_class: 'np-toolbar'});
        this.count = label('', 'np-counter');
        this.clear = control(_('Clear all'), 'np-clear', () => a.clear_action.activate());
        this.clear.label = _('Clear all');
        const settings = control(_('Notification settings'), 'np-close', () => a.settingsMenuItem.activate());
        settings.set_child(new St.Icon({icon_name: 'emblem-system-symbolic',
            icon_type: St.IconType.SYMBOLIC, icon_size: 16}));
        add(this.header, label(_('Notification center'), 'np-center-title'));
        add(this.header, this.count);
        add(this.header, new St.Widget(), true);
        add(this.header, this.clear);
        add(this.header, settings);
        // Keep the toolbar with the scroll view when Cinnamon moves the panel.
        a._maincontainer.insert_child_at_index(this.header, 0);
        this.empty = label(_('No notifications'), 'np-empty');
        this.empty.style = 'min-width: 0;';
        a._maincontainer.add_child(this.empty);
        this.hidden = [a.menu_label, a.clear_action, a.clear_separator, a.settingsMenuItem]
            .map(item => [item.actor, item.actor.visible]);
        for (const [actor] of this.hidden) {
            actor.hide();
            this.listen(actor, 'notify::visible', () => { if (actor.visible) actor.hide(); });
        }
        this.listen(a.menu_label.label, 'notify::text', () => this.updateCount());
        this.listen(this.bin, 'actor-added', (_bin, actor) => {
            const n = a.notifications.find(item => item.actor === actor);
            if (n) this.insert(n);
        });
        this.listen(this.bin, 'actor-removed', (_bin, actor) => {
            this.entries.get(actor)?.restore();
            this.entries.delete(actor);
        });
        this.listen(this.menu.actor, 'notify::mapped', () => this.syncMenu());
        for (const n of a.notifications) {
            if (!n._destroyed && n.actor.get_parent() === this.bin) this.insert(n);
        }
        this.updateCount();
        this.syncMenu();
    }

    insert(n) {
        if (!n._table || !n._bannerBox || !n._titleLabel || this.entries.has(n.actor)) return;
        this.entries.set(n.actor, new Entry(n, this.use24h));
    }

    get use24h() {
        return this.applet._interfaceSettings.get_boolean('clock-use-24h');
    }

    updateCount() {
        const total = this.applet.notifications.length;
        this.count.text = String(total);
        this.clear.visible = total > 0;
        this.empty.visible = total === 0;
    }

    syncMenu() {
        const actor = this.menu.actor;
        if (actor.mapped) {
            const now = new Date(), use24h = this.use24h;
            for (const entry of this.entries.values()) entry.refresh(now, use24h);
        }
        // One texture for the outer menu, released when the menu closes.
        if (actor.mapped && this.blur) {
            if (!this.detach) this.detach = Backdrop.attach(actor);
        } else {
            this.detach?.();
            this.detach = null;
        }
        actor.queue_redraw();
    }

    stop() {
        for (const [obj, id] of this.signals)
            if (!obj.is_finalized()) obj.disconnect(id);
        if (this.menu.actor.is_finalized()) return;
        this.detach?.();
        for (const entry of this.entries.values()) entry.restore();
        this.entries.clear();
        this.header?.destroy();
        this.empty?.destroy();
        for (const [actor, visible] of this.hidden || []) {
            actor.visible = actor === this.applet.clear_action.actor ? this.applet.notifications.length > 0 : visible;
        }
        this.bin.remove_style_class_name('np-history');
        this.applet.scrollview.overlay_scrollbars = this.overlay;
        if (this.menu.customStyleClass === this.style) this.menu.setCustomStyleClass(this.previousStyle);
        this.menu._updateAllSeparatorVisibility();
    }
}

var Centers = class Centers {
    constructor() {
        this.views = new Map();
        this.changed = global.settings.connect('changed::enabled-applets', () => this.schedule());
        this.loaded = AppletType.connect('extension-loaded', (_type, uuid) => {
            if (uuid === UUID) this.schedule();
        });
    }

    schedule() {
        if (this.pending) return;
        this.pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.pending = 0;
            this.sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    setBlur(blur) {
        this.blur = blur;
        this.sync();
    }

    sync() {
        const active = new Set(AppletManager.getRunningInstancesForUuid(UUID));
        for (const [applet, view] of this.views) {
            if (!active.has(applet)) {
                view.stop();
                this.views.delete(applet);
            }
        }
        for (const a of active) {
            if (!a.menu?.setCustomStyleClass || !a._notificationbin || !a._maincontainer ||
                !a._interfaceSettings || !a.scrollview || !Array.isArray(a.notifications) ||
                !a.clear_action || !a.clear_separator || !a.settingsMenuItem || !a.menu_label) continue;
            let view = this.views.get(a);
            if (!view) {
                view = new Center(a);
                try {
                    view.start();
                    this.views.set(a, view);
                } catch (error) {
                    view.stop();
                    global.logError(error);
                    continue;
                }
            }
            if (view.blur !== this.blur) {
                view.blur = this.blur;
                view.syncMenu();
            }
        }
    }

    stop() {
        global.settings.disconnect(this.changed);
        AppletType.disconnect(this.loaded);
        if (this.pending) GLib.source_remove(this.pending);
        for (const view of this.views.values()) view.stop();
        this.views.clear();
    }
};
