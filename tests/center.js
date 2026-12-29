// SPDX-License-Identifier: GPL-3.0-or-later
const dir = 'extensions/notification-plus@haoenz/files/notification-plus@haoenz';
imports.searchPath.unshift(dir);
const code = imports.byteArray.toString(imports.gi.GLib.file_get_contents(dir + '/center.js')[1]);
function check(ok, name) {
    if (!ok) throw new Error(name);
    print('OK  ' + name);
}

class Actor {
    constructor(props) {
        this.visible = true;
        this.children = [];
        this.signals = new Map();
        Object.assign(this, props);
    }
    connect(name, fn) { this.signals.set(fn, name); return fn; }
    disconnect(fn) { this.signals.delete(fn); }
    emit(name, ...args) {
        for (const [fn, key] of this.signals) if (key === name) fn(this, ...args);
    }
    add(actor) { this.add_child(actor); }
    get_child_at_index(i) { return this.children[i]; }
    set_child_at_index(actor, i) {
        if (actor.parent !== this) throw new Error('Cannot reorder a borrowed banner');
        this.children.splice(this.children.indexOf(actor), 1);
        this.children.splice(i, 0, actor);
    }
    add_child(actor) { this.insert_child_at_index(actor, this.children.length); }
    insert_child_at_index(actor, index) {
        actor.parent = this;
        this.children.splice(index, 0, actor);
        this.emit('actor-added', actor);
    }
    remove_child(actor) {
        this.children.splice(this.children.indexOf(actor), 1);
        actor.parent = null;
        this.emit('actor-removed', actor);
    }
    get_parent() { return this.parent; }
    destroy() { this.parent?.remove_child(this); this.destroyed = true; }
    is_finalized() { return !!this.destroyed; }
    add_style_class_name(name) { this.style = name; }
    remove_style_class_name() { this.style = ''; }
    hide() { this.visible = false; }
    has_key_focus() { return !!this.focused; }
    set_child(actor) { this.add_child(actor); }
    queue_redraw() {}
    child_get_allocate_hidden(actor) { return actor.allocate; }
    child_set_allocate_hidden(actor, value) { actor.allocate = value; }
    child_get_row_span(actor) { return actor.row_span; }
    child_set(actor, props) { Object.assign(actor, props); }
}
class Icon extends Actor {}
const type = new Actor(), settings = new Actor(), stage = new Actor();
const jobs = new Set();
function flush() {
    for (const fn of jobs) fn();
    jobs.clear();
}
const GLib = {
    idle_add(_, fn) { jobs.add(fn); return fn; },
    source_remove(fn) { jobs.delete(fn); },
};
let textures = 0, applets = [];
const modules = {
    groups: imports.groups,
    card: {
        label: text => new Actor({text, clutter_text: {}}),
        control: (name, style, click) => new Actor({click}),
    },
    backdrop: {attach() { textures++; return () => textures--; }},
};
const Centers = new Function('imports', 'global', code + '\nreturn Centers;')({
    gi: {GLib, Pango: {WrapMode: {}, EllipsizeMode: {}}, St: {BoxLayout: Actor, Widget: Actor, Icon, Align: {}, IconType: {}}},
    gettext: {dgettext: (_, text) => text},
    ui: {
        messageTray: {NotificationDestroyedReason: {DISMISSED: 2}, Urgency: {CRITICAL: 3}},
        appletManager: {getRunningInstancesForUuid: () => applets},
        extension: {getCurrentExtension: () => ({imports: modules}), Type: {APPLET: type}},
    },
}, {settings, stage, logError(error) { throw error; }});

const manager = new Centers();
manager.setBlur(true);
check(!manager.views.size, 'Start normally without the Notifications applet');
const item = () => ({actor: new Actor(), label: new Actor(), activate() { this.called = true; }});
const adjustment = {value: 0, lower: 0, upper: 800, page_size: 320};
const a = {
    menu: {actor: new Actor(), customStyleClass: 'previous',
        setCustomStyleClass(style) { this.customStyleClass = style; }, _updateAllSeparatorVisibility() {}},
    _maincontainer: new Actor(), _notificationbin: new Actor(), scrollview: {overlay_scrollbars: false, vscroll: {adjustment}},
    settings: new Actor(), showNewestFirst: false,
    _reorderNotifications() {
        const items = this.notifications.filter(n => n.actor.parent === this._notificationbin);
        if (this.showNewestFirst) items.reverse();
        items.forEach((n, i) => this._notificationbin.set_child_at_index(n.actor, i));
    },
    _interfaceSettings: {get_boolean: () => true}, notifications: [],
    menu_label: item(), clear_action: item(), clear_separator: item(), settingsMenuItem: item(),
};
function insert(title = 'Alex', source = {title: 'Mail'}, time = Date.now(), urgency = 1) {
    const n = {
        actor: new Actor({y: 0}), _table: new Actor(), _bannerBox: new Actor({allocate: true}), urgency,
        _titleLabel: new Actor({clutter_text: new Actor({text: title})}),
        _timestamp: Object.assign(new Date(time), {toLocaleFormat: fmt => fmt}),
        source, _icon: new Icon({icon_size: 24, row_span: 1}),
        _scrollArea: new Actor({row: 1, col_span: 3}), _imageBin: new Actor(), _actionArea: new Actor(),
        destroy(reason) {
            this._destroyed = true;
            this.reason = reason;
            a.notifications.splice(a.notifications.indexOf(this), 1);
            this.actor.destroy();
            a._reorderNotifications();
            a.menu_label.label.emit('notify::text');
        },
    };
    for (const child of [n._bannerBox, n._icon, n._scrollArea, n._imageBin, n._actionArea]) n._table.add(child);
    a.notifications.push(n);
    a._notificationbin.add(n.actor);
    a._reorderNotifications();
    a.menu_label.label.emit('notify::text');
    return n;
}
const n = insert();
applets.push(a);
type.emit('extension-loaded', 'notifications@cinnamon.org');
settings.emit('changed::enabled-applets');
check(jobs.size === 1, 'Coalesce applet load and configuration changes');
flush();
const view = manager.views.get(a);
const entry = view.entries.get(n.actor);
check(entry.title.text === 'Mail · Alex' && entry.time.text === '%H:%M' && !n._bannerBox.visible && !n._bannerBox.allocate &&
    n._icon.icon_size === 40 && n._icon.row_span === 2 && view.count.text === '1' && !textures,
    'Apply the center to existing history without painting a hidden menu');
a.menu.actor.mapped = true;
a.menu.actor.emit('notify::mapped');
const other = insert();
check(textures === 1 && view.count.text === '2' && view.entries.size === 2 &&
    [n._scrollArea, n._imageBin, n._actionArea].every(child => child.parent === n._table),
    'Share one backdrop and preserve native content, links, images and actions');
n._titleLabel.clutter_text.text = 'Pat';
n._titleLabel.clutter_text.emit('text-changed');
flush();
check(entry.title.text === 'Mail · Pat', 'A replacement updates the heading while the center is open');
n._titleLabel.clutter_text.emit('text-changed');
a._notificationbin.remove_child(n.actor);
flush();
check(n._bannerBox.visible && n._bannerBox.allocate && n._icon.icon_size === 24 && n._icon.row_span === 1 &&
    !n._titleLabel.clutter_text.signals.size && !jobs.size && entry.header.destroyed,
    'Restore the original actor and cancel pending updates when Cinnamon borrows a banner');
a._notificationbin.add(n.actor);
view.clear.click();
view.header.children.at(-1).click();
check(a.settingsMenuItem.called && a.clear_action.called, 'Toolbar buttons delegate to the original menu actions');
manager.setBlur(false);
check(!textures && view.entries.size === 2, 'Turn off blur independently of history layout');
manager.setBlur(true);

const wx = {title: 'WeChat', desktopEntryHint: 'wechat'};
const room = '产品研发群';
const first = insert(room, wx, 10);
first._imageBin = null;
const direct = insert('林夏', wx, 20);
const second = insert(room, wx, 30);
const last = insert('林夏', {title: '微信', app: {get_id: () => 'com.tencent.WeChat.desktop'}}, 40);
const newest = insert(room, wx, 50);
const row = notification => view.entries.get(notification.actor);
const visible = () => a._notificationbin.children.filter(c => c.visible);
const ordered = (...ns) => visible().length === ns.length && ns.every((n, i) => visible()[i] === n.actor);
flush();
check(ordered(n, other, newest, last) && row(newest).number.text === '3' && row(last).number.text === '2' &&
    view.count.text === '7' && !row(newest).clearGroup.visible && !row(other).toggle,
    'Interleaved WeChat conversations collapse to the latest item, preserving other apps and the total');
row(newest).toggle.click();
check(ordered(n, other, newest, second, first, last) && row(newest).clearGroup.visible &&
    first._scrollArea.row === 0 && !first._icon.visible && second._scrollArea.row === 1 && second._icon.visible,
    'Expand one conversation, retaining the native image layout and compacting text messages');
const update = insert(room, wx, 60);
flush();
check(!update.actor.visible && view.showNew.visible && view.newLabel.text === '↑ 1 new' &&
    ordered(n, other, newest, second, first, last) && row(newest).number.text === '3' && view.count.text === '8',
    'An expanded conversation stays put while the header counts new arrivals');
view.showNew.click();
stage.emit('after-paint');
flush();
check(ordered(n, other, update, newest, second, first, last) && !row(newest).toggle &&
    row(update).number.text === '4' && !view.showNew.visible, 'Reveal new messages without folding the conversation');
update.destroy(2);
flush();
check(ordered(n, other, newest, second, first, last) && row(newest).number.text === '3',
    'Single dismissal promotes the next item without collapsing its group');
row(newest).toggle.click();
check(!first.actor.visible && first._icon.visible && first._scrollArea.row === 1 && first._scrollArea.col_span === 3,
    'Collapsing restores the underlying notification layout');
a._notificationbin.remove_child(first.actor);
flush();
check(first.actor.visible && first._bannerBox.visible && first._icon.icon_size === 24 &&
    row(newest).number.text === '2', 'A previously hidden message can be borrowed for a banner');
a._notificationbin.add(first.actor);
flush();
second._titleLabel.clutter_text.text = '林夏';
second._titleLabel.clutter_text.emit('text-changed');
flush();
check(row(last).number.text === '3' && row(newest).number.text === '2',
    'A replacement moves to its new conversation without duplicating history');
row(newest).toggle.click();
a.showNewestFirst = true;
a._reorderNotifications();
a.settings.emit('settings-changed');
flush();
check(ordered(newest, first, last, other, n), 'Keep groups together when native history ordering changes');
row(newest).clearGroup.click();
flush();
check(ordered(last, other, n) && first.reason === 2 && newest.reason === 2 && !second._destroyed &&
    view.count.text === '5', 'Clear group dismisses only the chosen conversation via native destruction');
last.destroy(2);
flush();
check(ordered(second, other, n) && row(second).number.text === '2',
    'Closing a collapsed preview reveals its next message');
row(second).toggle.click();
a.menu.actor.mapped = false;
a.menu.actor.emit('notify::mapped');
check(!textures, 'Closing the menu releases the shared backdrop');
a.menu.actor.mapped = true;
a.menu.actor.emit('notify::mapped');
check(ordered(second, other, n) && !row(second).clearGroup.visible, 'Reopen with conversations folded');
n.actor.hover = true;
const hover = insert();
n.actor.hover = false;
const more = insert();
flush();
check(manager.active === a && ordered(second, other, n) && view.deferred.size === 2,
    'Hovering a notification pauses new items until an explicit refresh');
a._notificationbin.remove_child(hover.actor);
a._notificationbin.add(hover.actor);
hover.actor.visible = true; // global.reparentActor shows the actor after insertion.
more.destroy(2);
flush();
check(!hover.actor.visible && view.deferred.size === 1 && view.newLabel.text === '↑ 1 new',
    'Reparenting does not double-count a replacement and withdrawals drop deferred entries');
adjustment.value = 120;
view.showNew.click();
flush();
hover.actor.y = 620;
stage.emit('after-paint');
check(ordered(hover, second, other, n) && adjustment.value === 480 && !stage.signals.size && !view.showNew.visible,
    'Reveal jumps to the arrival within the new scroll range');
const scrolled = insert();
const urgent = insert('Critical', {title: 'Power'}, Date.now(), 3);
flush();
check(!scrolled.actor.visible && urgent.actor.visible && adjustment.value === 480 && view.deferred.size === 1,
    'A scrolled view holds ordinary arrivals and still shows critical items');
a.menu.actor.mapped = false;
a.menu.actor.emit('notify::mapped');
check(!manager.active && !view.deferred.size && !view.showNew.visible && scrolled.actor.visible,
    'Closing includes pending messages in history without replaying them');
adjustment.value = 0;
a.menu.actor.mapped = true;
a.menu.actor.emit('notify::mapped');
for (const m of [hover, scrolled, urgent]) m.destroy(2);
flush();
n.actor.hover = true;
const deferred = insert();
flush();
manager.stop();
check(deferred.actor.visible && a._notificationbin.children.every((child, i) => child.visible && child === a.notifications.at(-1 - i).actor) &&
    !a.settings.signals.size && !jobs.size, 'Disable restores visible history in native order without observers');
deferred.destroy(2);
direct.destroy(2);
second.destroy(2);
a.menu.actor.mapped = false;
const restored = new Centers();
restored.setBlur(true);
applets = [];
restored.sync();
check(!restored.views.size && a.menu.customStyleClass === 'previous' && !a._maincontainer.children.length &&
    !a._notificationbin.signals.size && !a.scrollview.overlay_scrollbars && other._bannerBox.visible &&
    a.notifications.length === 2 && !a._notificationbin.style && a.clear_action.actor.visible,
    'Removing center styling restores the menu and keeps both original notifications');
applets = [a];
restored.sync();
a.notifications = [];
a.menu_label.label.emit('notify::text');
const fresh = restored.views.get(a);
check(fresh.empty.visible && !fresh.clear.visible && fresh.count.text === '0', 'Show an empty state without a clear button');
restored.schedule();
restored.stop();
check(!jobs.size && !settings.signals.size && !type.signals.size && !a.menu.actor.signals.size &&
    !a.clear_action.actor.visible, 'Disable cancels pending work and disconnects all observers');
