// SPDX-License-Identifier: GPL-3.0-or-later
const {GLib, Pango, St} = imports.gi;
const AppletManager = imports.ui.appletManager;
const AppletType = imports.ui.extension.Type.APPLET;
const {NotificationDestroyedReason, Urgency} = imports.ui.messageTray;
const Me = imports.ui.extension.getCurrentExtension();
const {control, label} = Me.imports.card;
const Backdrop = Me.imports.backdrop;
const Groups = Me.imports.groups;
const _ = text => imports.gettext.dgettext('notification-plus@haoenz', text);
const UUID = 'notifications@cinnamon.org';

function add(row, item, expand = false) {
    row.add(item, {expand, x_fill: true, y_fill: false, y_align: St.Align.MIDDLE});
}

function timestamp(date, now, use24h, chat) {
    const format = use24h ? '%H:%M' : '%I:%M %p';
    if (date.toDateString() === now.toDateString()) return date.toLocaleFormat(format);
    if (chat && date.getFullYear() === now.getFullYear())
        return date.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) + ' ' + date.toLocaleFormat(format);
    return date.toLocaleFormat('%x ' + format);
}

function titleLabel() {
    const title = label('', 'np-title');
    title.clutter_text.line_wrap = true;
    title.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    title.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return title;
}

// Cinnamon may take the same actor back for a replacement banner. Leave its
// original labels and its native body, hyperlinks, images and actions intact.
class Entry {
    constructor(n, center) {
        this.notification = n;
        this.center = center;
        this.header = new St.BoxLayout({vertical: true, style_class: 'np-lines'});
        this.line = new St.BoxLayout({style_class: 'np-heading'});
        this.header.add_child(this.line);
        this.title = titleLabel();
        this.time = label('', 'np-time');
        add(this.line, this.title, true);
        add(this.line, this.time);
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
        this.refresh(new Date(), center.use24h);
        // Cinnamon writes markup directly to ClutterText before updating the
        // body. Wait for the replacement to finish, including its new icon.
        this.changed = n._titleLabel.clutter_text.connect('text-changed', () => {
            if (this.pending) return;
            this.pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this.pending = 0;
                if (!n._destroyed) {
                    this.refresh(new Date(), this.use24h);
                    center.schedule();
                }
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    refresh(now, use24h) {
        const n = this.notification;
        this.use24h = use24h;
        const title = n._titleLabel.clutter_text.text;
        const chat = Groups.conversationKey(n.source, title);
        this.time.text = timestamp(n._timestamp, now, use24h, chat);
        this.time.clutter_text.line_wrap = !!chat;
        this.time.clutter_text.ellipsize = chat ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
        const parts = Groups.heading(n.source.title, title, !!n._scrollArea || !!chat);
        // Give long names the whole width below the time and disclosure.
        const split = chat && (parts.source || n._timestamp.toDateString() !== now.toDateString());
        if (split) {
            this.title.text = n.source.title || 'WeChat';
            if (!this.subject) {
                this.subject = titleLabel();
                this.header.add_child(this.subject);
            }
            this.subject.text = chat;
        } else {
            this.title.text = parts.source ? parts.source + '\n' + parts.title : parts.title || _('Notification');
            this.subject?.destroy();
            this.subject = null;
        }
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

    setHidden(hidden) {
        if (hidden || this.hidden) this.notification.actor.visible = !hidden;
        this.hidden = hidden;
    }

    setGroup(group, expanded) {
        const n = this.notification;
        const head = group?.items[0] === this;
        this.setHidden(!!group && !head && !expanded);
        const role = !group || !expanded ? null : head ? 'np-first' :
            group.items.at(-1) === this ? 'np-last' : 'np-middle';
        if (role !== this.role) {
            if (this.role) n.actor.remove_style_class_name(this.role);
            if (role) n.actor.add_style_class_name(role);
            this.role = role;
        }
        this.compact(!!(role && !head && n._scrollArea && !n._imageBin));
        if (!head) {
            this.toggle?.destroy();
            this.clearGroup?.destroy();
            this.toggle = this.clearGroup = this.group = null;
            return;
        }
        this.group = group;
        if (!this.toggle) {
            this.toggle = control('', 'np-counter', () => this.center.toggle(this.group.key));
            const row = new St.BoxLayout({style_class: 'np-disclosure'});
            this.number = label('', 'np-number');
            this.arrow = new St.Icon({icon_type: St.IconType.SYMBOLIC, icon_size: 12});
            add(row, this.number);
            add(row, this.arrow);
            this.toggle.set_child(row);
            this.clearGroup = control(_('Clear group'), 'np-clear', () => this.center.dismiss(this.group));
            this.clearGroup.label = _('Clear group');
            add(this.line, this.clearGroup);
            add(this.line, this.toggle);
        }
        this.number.text = String(group.items.length);
        this.arrow.icon_name = expanded ? 'pan-up-symbolic' : 'pan-down-symbolic';
        this.toggle.accessible_name = (expanded ? _('Collapse conversation') : _('Expand conversation')) +
            ' ' + group.key + ' (' + group.items.length + ')';
        this.clearGroup.visible = expanded;
    }

    // Reuse the body and the native close button in a single row. Leave
    // messages with images or no body in Cinnamon's full layout.
    compact(on) {
        const n = this.notification;
        if (this.subject) this.subject.visible = !on;
        if (this.compactBody && (!on || this.compactBody !== n._scrollArea || this.compactIcon !== n._icon)) {
            if (this.compactBody === n._scrollArea)
                n._table.child_set(n._scrollArea, {row: 1, col_span: n._imageBin ? 2 : 3});
            if (this.compactIcon && this.compactIcon === n._icon) {
                n._table.child_set_allocate_hidden(n._icon, this.allocateIcon);
                n._icon.visible = true;
            }
            this.title.visible = true;
            n._table.child_set(this.header, {col: 1, col_span: 2, x_expand: true});
            this.compactBody = this.compactIcon = null;
        }
        if (!on) return;
        // Notification.update() can reset the column span on the same body.
        n._table.child_set(n._scrollArea, {row: 0, col_span: 2});
        if (this.compactBody) return;
        this.compactBody = n._scrollArea;
        this.compactIcon = n._icon;
        if (n._icon) {
            this.allocateIcon = n._table.child_get_allocate_hidden(n._icon);
            n._table.child_set_allocate_hidden(n._icon, false);
            n._icon.hide();
        }
        this.title.hide();
        n._table.child_set(this.header, {col: 0, col_span: 1, x_expand: false});
    }

    restore() {
        const n = this.notification;
        if (this.pending) GLib.source_remove(this.pending);
        if (n._destroyed || n._table.is_finalized()) return;
        this.setGroup(null, false);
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
    constructor(applet, onVisibilityChanged) {
        this.applet = applet;
        this.onVisibilityChanged = onVisibilityChanged;
        this.menu = applet.menu;
        this.bin = applet._notificationbin;
        this.entries = new Map();
        this.expanded = new Set();
        this.known = new WeakSet();
        this.deferred = new Set();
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
        this.showNew = control(_('Show new notifications'), 'np-counter np-updates', () => this.reveal());
        // Replacing St.Button.label on arrival can briefly use the unstyled
        // font, resizing the toolbar and moving the content underneath.
        this.newLabel = label('', 'np-updates-text');
        this.showNew.set_child(this.newLabel);
        this.clear = control(_('Clear all'), 'np-clear', () => a.clear_action.activate());
        this.clear.label = _('Clear all');
        const settings = control(_('Notification settings'), 'np-close', () => a.settingsMenuItem.activate());
        settings.set_child(new St.Icon({icon_name: 'emblem-system-symbolic',
            icon_type: St.IconType.SYMBOLIC, icon_size: 16}));
        add(this.header, label(_('Notification center'), 'np-center-title'));
        add(this.header, this.count);
        add(this.header, this.showNew);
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
            this.schedule();
        });
        this.listen(this.bin, 'actor-removed', (_bin, actor) => {
            this.entries.get(actor)?.restore();
            this.entries.delete(actor);
            this.schedule();
        });
        if (a.settings) this.listen(a.settings, 'settings-changed', () => this.schedule());
        this.listen(this.menu.actor, 'notify::mapped', () => {
            // Include banners already on screen in the initial view.
            this.onVisibilityChanged();
            this.syncMenu();
        });
        for (const n of a.notifications) {
            if (!n._destroyed && n.actor.get_parent() === this.bin) this.insert(n);
        }
        this.updateCount();
        this.syncMenu();
    }

    insert(n) {
        if (!n._table || !n._bannerBox || !n._titleLabel || this.entries.has(n.actor)) return;
        // Keep ownership in Cinnamon, so app withdrawals, replacements and
        // native Clear all (including its shortcut) work even while reading.
        if (this.open && !this.known.has(n) && n.urgency !== Urgency.CRITICAL && this.reading())
            this.deferred.add(n);
        this.known.add(n);
        const entry = new Entry(n, this);
        this.entries.set(n.actor, entry);
        if (this.deferred.has(n)) entry.setHidden(true);
    }

    reading() {
        if (!this.entries.size) return false;
        const scroll = this.applet.scrollview.vscroll.adjustment;
        if (this.deferred.size || this.expanded.size || this.menu.passEvents ||
            scroll.value > scroll.lower + 1) return true;
        for (const actor of this.entries.keys()) {
            if (actor.visible && (actor.hover || actor.has_key_focus())) return true;
        }
        return false;
    }

    reveal() {
        let latest = null;
        for (const n of this.deferred) {
            if (!n._destroyed && this.entries.has(n.actor) && (!latest || n._timestamp >= latest._timestamp))
                latest = n;
        }
        this.deferred.clear();
        const target = this.layout(latest);
        if (!target) return;
        // An idle callback can run before the first allocation of the new
        // rows. Wait for the frame with the updated scroll range.
        this.cancelScroll();
        this.scrollJob = global.stage.connect('after-paint', () => {
            this.cancelScroll();
            if (this.open && this.entries.has(target) && target.visible) {
                const scroll = this.applet.scrollview.vscroll.adjustment;
                scroll.value = Math.max(scroll.lower, Math.min(target.y, scroll.upper - scroll.page_size));
            }
        });
    }

    cancelScroll() {
        if (this.scrollJob) global.stage.disconnect(this.scrollJob);
        this.scrollJob = 0;
    }

    schedule() {
        if (this.pending || !this.menu.actor.mapped) return;
        // Let the applet finish its own arrival/reorder/destroy pass first.
        this.pending = GLib.idle_add(GLib.PRIORITY_HIGH_IDLE, () => {
            this.pending = 0;
            if (this.menu.actor.mapped) this.layout();
            return GLib.SOURCE_REMOVE;
        });
    }

    toggle(key) {
        if (this.expanded.has(key)) this.expanded.delete(key);
        else this.expanded.add(key);
        this.layout();
    }

    dismiss(group) {
        // Destroying an item synchronously mutates the native history.
        for (const entry of group.items) {
            const n = entry.notification;
            if (!n._destroyed && this.entries.get(n.actor) === entry &&
                Groups.conversationKey(n.source, n._titleLabel.clutter_text.text) === group.key)
                n.destroy(NotificationDestroyedReason.DISMISSED);
        }
    }

    layout(reveal = null) {
        for (const n of this.deferred) {
            const entry = this.entries.get(n.actor);
            if (!entry || n._destroyed) this.deferred.delete(n);
            // Cinnamon shows a replacement again after actor-added.
            else entry.setHidden(true);
        }
        if (this.deferred.size === this.entries.size) this.deferred.clear();
        this.updateCount();
        const entries = this.applet.notifications.filter(n => !this.deferred.has(n))
            .map(n => this.entries.get(n.actor)).filter(Boolean);
        const groups = Groups.history(entries, this.applet.showNewestFirst);
        const expanded = new Set();
        let index = 0, target = null;
        for (const group of groups) {
            const multi = group.items.length > 1;
            const open = multi && this.expanded.has(group.key);
            if (open) expanded.add(group.key);
            if (reveal && group.items.some(e => e.notification === reveal))
                target = group.items[0].notification.actor;
            for (const entry of group.items) {
                entry.setGroup(multi ? group : null, open);
                // Keep every native actor directly in the applet's bin, including
                // collapsed rows, so replacements and Clear all still find it.
                const actor = entry.notification.actor;
                if (this.bin.get_child_at_index(index) !== actor)
                    this.bin.set_child_at_index(actor, index);
                index++;
            }
        }
        this.expanded = expanded;
        return target;
    }

    get use24h() {
        return this.applet._interfaceSettings.get_boolean('clock-use-24h');
    }

    updateCount() {
        const total = this.applet.notifications.length;
        this.count.text = String(total);
        this.clear.visible = total > 0;
        this.empty.visible = total === 0;
        if (this.deferred.size)
            this.newLabel.text = '↑ ' + _('%d new').replace('%d', this.deferred.size);
        this.showNew.visible = this.deferred.size > 0;
    }

    syncMenu() {
        const actor = this.menu.actor;
        this.open = actor.mapped;
        if (actor.mapped) {
            const now = new Date(), use24h = this.use24h;
            for (const entry of this.entries.values()) entry.refresh(now, use24h);
            this.layout();
        } else {
            this.expanded.clear();
            this.cancelScroll();
            if (this.deferred.size) {
                this.deferred.clear();
                this.layout();
            }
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
        if (this.pending) GLib.source_remove(this.pending);
        this.cancelScroll();
        for (const [obj, id] of this.signals)
            if (!obj.is_finalized?.()) obj.disconnect(id);
        if (this.menu.actor.is_finalized()) return;
        this.detach?.();
        for (const entry of this.entries.values()) entry.restore();
        this.entries.clear();
        this.applet._reorderNotifications?.();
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
    constructor(onVisibilityChanged = () => {}) {
        this.onVisibilityChanged = onVisibilityChanged;
        this.views = new Map();
        this.changed = global.settings.connect('changed::enabled-applets', () => this.schedule());
        this.loaded = AppletType.connect('extension-loaded', (_type, uuid) => {
            if (uuid === UUID) this.schedule();
        });
    }

    get active() {
        for (const [applet, view] of this.views)
            if (view.menu.actor.mapped) return applet;
        return null;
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
                view = new Center(a, this.onVisibilityChanged);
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
        this.onVisibilityChanged();
    }

    stop() {
        global.settings.disconnect(this.changed);
        AppletType.disconnect(this.loaded);
        if (this.pending) GLib.source_remove(this.pending);
        for (const view of this.views.values()) view.stop();
        this.views.clear();
    }
};
