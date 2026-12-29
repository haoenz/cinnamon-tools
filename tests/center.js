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
    set_child(actor) { this.add_child(actor); }
    queue_redraw() {}
    child_get_allocate_hidden(actor) { return actor.allocate; }
    child_set_allocate_hidden(actor, value) { actor.allocate = value; }
    child_get_row_span(actor) { return actor.row_span; }
    child_set(actor, props) { Object.assign(actor, props); }
}
class Icon extends Actor {}
const type = new Actor(), settings = new Actor();
const jobs = new Set();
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
        appletManager: {getRunningInstancesForUuid: () => applets},
        extension: {getCurrentExtension: () => ({imports: modules}), Type: {APPLET: type}},
    },
}, {settings, logError(error) { throw error; }});

const manager = new Centers();
manager.setBlur(true);
check(!manager.views.size, 'Start normally without the Notifications applet');
const item = () => ({actor: new Actor(), label: new Actor(), activate() { this.called = true; }});
const a = {
    menu: {actor: new Actor(), customStyleClass: 'previous',
        setCustomStyleClass(style) { this.customStyleClass = style; }, _updateAllSeparatorVisibility() {}},
    _maincontainer: new Actor(), _notificationbin: new Actor(), scrollview: {overlay_scrollbars: false},
    _interfaceSettings: {get_boolean: () => true}, notifications: [],
    menu_label: item(), clear_action: item(), clear_separator: item(), settingsMenuItem: item(),
};
function insert() {
    const n = {
        actor: new Actor(), _table: new Actor(), _bannerBox: new Actor({allocate: true}),
        _titleLabel: new Actor({clutter_text: new Actor({text: 'Alex'})}),
        _timestamp: Object.assign(new Date(), {toLocaleFormat: fmt => fmt}),
        source: {title: 'Mail'}, _icon: new Icon({icon_size: 24, row_span: 1}),
        _scrollArea: new Actor(), _imageBin: new Actor(), _actionArea: new Actor(),
    };
    for (const child of [n._bannerBox, n._icon, n._scrollArea, n._imageBin, n._actionArea]) n._table.add(child);
    a.notifications.push(n);
    a._notificationbin.add(n.actor);
    a.menu_label.label.emit('notify::text');
    return n;
}
const n = insert();
applets.push(a);
type.emit('extension-loaded', 'notifications@cinnamon.org');
settings.emit('changed::enabled-applets');
check(jobs.size === 1, 'Coalesce applet load and configuration changes');
for (const fn of jobs) fn();
jobs.clear();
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
for (const fn of jobs) fn();
jobs.clear();
check(entry.title.text === 'Mail · Pat', 'A replacement updates the heading while the center is open');
n._titleLabel.clutter_text.emit('text-changed');
a._notificationbin.remove_child(n.actor);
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
a.menu.actor.mapped = false;
a.menu.actor.emit('notify::mapped');
check(!textures, 'Closing the menu releases the shared backdrop');
applets = [];
manager.sync();
check(!manager.views.size && a.menu.customStyleClass === 'previous' && !a._maincontainer.children.length &&
    !a._notificationbin.signals.size && !a.scrollview.overlay_scrollbars && other._bannerBox.visible &&
    a.notifications.length === 2 && !a._notificationbin.style && a.clear_action.actor.visible,
    'Removing center styling restores the menu and keeps both original notifications');
applets = [a];
manager.sync();
a.notifications = [];
a.menu_label.label.emit('notify::text');
const fresh = manager.views.get(a);
check(fresh.empty.visible && !fresh.clear.visible && fresh.count.text === '0', 'Show an empty state without a clear button');
manager.schedule();
manager.stop();
check(!jobs.size && !settings.signals.size && !type.signals.size && !a.menu.actor.signals.size &&
    !a.clear_action.actor.visible, 'Disable cancels pending work and disconnects all observers');
