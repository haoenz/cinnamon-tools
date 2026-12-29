// SPDX-License-Identifier: GPL-3.0-or-later
const path = 'applets/control-center@haoenz/files/control-center@haoenz/interaction.js';
const code = imports.byteArray.toString(imports.gi.GLib.file_get_contents(path)[1]);

function check(ok, message) {
    if (!ok) throw new Error(message);
    print('OK  ' + message);
}

class Target {
    constructor() { this.signals = new Map(); }
    connect(key, callback) { this.signals.set(callback, key); return callback; }
    disconnect(callback) {
        if (!this.signals.delete(callback)) throw new Error('Unexpected disconnect');
    }
    emit(key, arg) {
        for (const [cb, name] of [...this.signals]) if (name === key) cb(this, arg);
    }
}

const timers = new Map();
const GLib = {
    SOURCE_REMOVE: false, SOURCE_CONTINUE: true, PRIORITY_DEFAULT: 0,
    timeout_add(priority, ms, cb) { timers.set(cb, ms); return cb; },
    source_remove(cb) { timers.delete(cb); }
};
function tick() {
    for (const cb of [...timers.keys()]) if (!cb()) timers.delete(cb);
}

const display = new Target();
const stage = new Target();
const proxy = new Target();
const calls = [];
proxy.call_button_press = (...args) => calls.push(['press', ...args]);
proxy.call_button_release = (...args) => calls.push(['release', ...args]);
const item = {icon: {proxy}};
const box = {x1: 406, x2: 800, y1: 109, y2: 555};
const cell = {x1: 521, x2: 574, y1: 420, y2: 464};
const Main = {modalCount: 0};
const menu = {
    isOpen: true, actor: {bounds: box, grab_key_focus() {}},
    close() { this.isOpen = false; interaction.close(); }
};
const manager = {_activeMenu: menu, grabbed: true,
    _grab() { this.grabbed = true; }, _ungrab() { this.grabbed = false; }};
const WindowType = {NORMAL: 0, DIALOG: 3, MENU: 6, POPUP_MENU: 10};
const modules = {
    ui: {main: Main},
    gi: {GLib, Meta: {WindowType, is_wayland_compositor: () => false},
        Gtk: {PositionType: {LEFT: 0, RIGHT: 1, TOP: 2, BOTTOM: 3}},
        Cinnamon: {util_get_transformed_allocation: actor => actor.bounds},
        Clutter: {ModifierType: {BUTTON1_MASK: 256, BUTTON2_MASK: 512, BUTTON3_MASK: 1024},
            EventType: {BUTTON_PRESS: 6, KEY_PRESS: 8}, KEY_Escape: 9}}
};
let pointer = [530, 430, 0];
const global = {display, stage, get_pointer: () => pointer, ui_scale: 1, get_current_time: () => 1234};
const {TrayInteraction, position} = new Function('imports', 'global',
    code + '\nreturn {TrayInteraction, position};')(modules, global);
const interaction = new TrayInteraction({menu, _menuManager: manager});
const activate = button => interaction.activate(item, {bounds: cell}, button);
function popup() {
    const win = Object.assign(new Target(), {
        get_window_type: () => WindowType.POPUP_MENU,
        get_frame_rect: () => ({x: 521, y: 311, width: 172, height: 109})
    });
    display.emit('window-created', win);
    return win;
}
function report(open) {
    proxy.secondary_menu_is_open = open;
    proxy.emit('g-properties-changed', {deep_unpack: () => ({SecondaryMenuIsOpen: open})});
}

check(position(box, cell, 1).join() === '521,420,3',
    'Open over Control Center, directly above a lower tray cell');
check(position(box, {...cell, x1: 730, x2: 783, y1: 174, y2: 218}, 1).join() === '603,218,2',
    'Open below an upper tray row and leave room inside the right edge');
check(position({x1: -1600, x2: -800, y1: 200, y2: 1200},
    {x1: -1500, x2: -1394, y1: 930, y2: 1018}, 2).join() === '-750,465,3',
    'Convert the cell anchor once on a scaled monitor with a negative offset');
check(position(box, cell, 1, {x: 0, width: 800}).join() === '402,420,1',
    'Keep an external Wayland fallback beside the center');
display.focus_window = {get_window_type: () => WindowType.NORMAL};
activate(3);
check(!manager.grabbed && menu.isOpen && calls.length === 2 &&
    calls[0].slice(0, 6).join() === 'press,521,420,3,1234,3' &&
    calls[1].slice(0, 6).join() === 'release,521,420,3,1234,3',
    'Forward a right-click at the same overlay anchor and release the grab without closing');
report(true);
const menuWindow = popup();
const child = popup();
pointer = [550, 335, 256];
tick();
child.emit('unmanaged');
tick();
check(!manager.grabbed && menu.isOpen, 'Wait for the root menu after a submenu closes');
pointer = [100, 50, 0];
menuWindow.emit('unmanaged');
report(false);
tick();
check(menu.isOpen && manager.grabbed && !timers.size,
    'Escape dismisses only the client even with the pointer outside');
activate(1);
activate(1);
tick();
check(menu.isOpen && manager.grabbed && calls.length === 6 && display.signals.size === 1 && !stage.signals.size,
    'Repeated direct toggles keep the center open without leaking input listeners');
display.emit('notify::focus-window');
check(menu.isOpen, 'Returning to the original window does not dismiss the center');
display.focus_window = {get_window_type: () => WindowType.DIALOG};
display.emit('notify::focus-window');
check(!menu.isOpen && !display.signals.size, 'Dismiss on a delayed application dialog');
menu.isOpen = true;
activate(1);
const outsideMenu = popup();
pointer = [100, 50, 256];
tick();
check(!menu.isOpen && !outsideMenu.signals.size && !timers.size, 'An outside click dismisses both levels');
menu.isOpen = true;
activate(2);
report(true);
tick();
check(menu.isOpen && manager.grabbed, 'A stale menu flag cannot leave input suspended');
activate(3);
const pending = popup();
menu.close();
tick();
check(!manager.grabbed && !timers.size &&
    [display, stage, proxy, pending].every(o => !o.signals.size), 'Cleanup never grabs input after closing');

const menuSource = imports.byteArray.toString(imports.gi.GLib.file_get_contents(
    path.replace('interaction.js', 'trayMenu.js'))[1]);
imports.searchPath.unshift(path.slice(0, path.lastIndexOf('/')));
modules.ui.extension = {getCurrentExtension: () => ({imports: {core: imports.core}})};
const {wantsMenu, match, bounds, visibleRows} = new Function('imports', menuSource +
    '\nreturn {wantsMenu, match, bounds, visibleRows};')(modules);
const label = imports.core.menuLabel;
const right = '{"highlight-both-menus":false}';
const both = '{"highlight-both-menus":true}';
check(wantsMenu(right, 3) && !wantsMenu(right, 1) && wantsMenu(both, 1) &&
    wantsMenu(both, 3) && !wantsMenu(both, 2) && !wantsMenu('bad', 3) && !wantsMenu('', 1),
    'Only handle menu gestures advertised by the status watcher');
const work = {title: 'WeChat-Work', path: '/MenuBar'};
const personal = {title: 'WeChat', path: '/MenuBar'};
check(match([work, personal], 'wechat') === personal && match([personal, work], 'wechat-work') === work &&
    !match([personal, personal], 'wechat') && !match([work], 'wechat'),
    'Keep two WeChat menus distinct and reject ambiguous or missing menu endpoints');
const tall = bounds(394, 476, {x1: 320, y1: 363, y2: 407}, 210, 720, 6);
const top = bounds(394, 476, {x1: 28, y1: 52, y2: 96}, 210, 124, 6);
check(tall.x2 === 388 && tall.y1 === 6 && tall.y2 === 357 && top.x1 === 28 && top.y1 === 102,
    'Constrain long menus to the center and open downward for upper icons');
check(label('_Open __file') === 'Open _file', 'Render menu labels without mnemonic markers');
check(label('向设备发送文件 (_F)…') === '向设备发送文件…' && label('设备 (_D)') === '设备',
    'Remove translated Blueman mnemonic suffixes while keeping the ellipsis');
const sep = [0, {type: 'separator'}];
const rows = visibleRows([sep, [1, {label: 'Bluetooth'}], sep, [2, {label: 'Hidden', visible: false}],
    sep, [3, {label: 'Send files', enabled: false}], sep, sep]);
check(rows.map(r => r[0]).join() === '1,0,3' && !rows[2][1].enabled,
    'Keep disabled actions and collapse empty groups when Bluetooth plugins are unavailable');
