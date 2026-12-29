// SPDX-License-Identifier: GPL-3.0-or-later
const {Gio, GLib} = imports.gi;
const file = 'applets/control-center@haoenz/files/control-center@haoenz/services.js';
const source = imports.byteArray.toString(GLib.file_get_contents(file)[1]);
const timers = new Set();
const modules = {
    gi: {Gio, GLib: {
        Variant: GLib.Variant, PRIORITY_DEFAULT: 0, SOURCE_REMOVE: false,
        timeout_add(_, delay, cb) { timers.add(cb); return cb; },
        source_remove(cb) { timers.delete(cb); }
    }},
    ui: {extension: {getCurrentExtension: () => ({imports: {core: {}}})}}
};
const Controls = new Function('imports', source + '\nreturn Controls;')(modules);

function check(ok, message) {
    if (!ok) throw new Error(message);
    print('OK  ' + message);
}

function tick() {
    for (const cb of [...timers]) if (!cb()) timers.delete(cb);
}

function state(enabled, blocked = false) {
    return {Powered: new GLib.Variant('b', enabled),
        PowerState: new GLib.Variant('s', enabled ? 'on' : blocked ? 'off-blocked' : 'off')};
}

const path = '/org/bluez/hci0';
const adapter = 'org.bluez.Adapter1';
function setup(multiple = false) {
    const c = Object.create(Controls.prototype);
    c.change = () => {};
    c.power = {refresh() {}, destroy() {}};
    c.failure = (_, hint) => { c.hint = hint; };
    c.read = (key, bus, service, object, iface, method, args, decode) => {
        if (key !== 'bluetooth') return;
        const objects = {[path]: {[adapter]: state(false, true)}};
        if (multiple) objects['/org/bluez/hci1'] = {[adapter]: state(true)};
        const device = {'org.bluez.Device1': {Adapter: new GLib.Variant('o', path),
            Paired: new GLib.Variant('b', true), Alias: new GLib.Variant('s', 'Headset')}};
        objects[path + '/dev_1'] = device;
        objects[path + '/dev_2'] = {...device, 'org.bluez.Battery1': {Percentage: new GLib.Variant('y', 62)}};
        c.bluetooth = decode(objects);
    };
    c.refresh();
    c.refresh = () => {};
    c.calls = [];
    c.call = (bus, service, object, iface, method, args, done, fail) =>
        c.calls.push({bus, service, object, iface, method, args: args.recursiveUnpack(), done, fail});
    return c;
}

const bt = setup();
check(bt.bluetooth.devices.length === 2 && bt.bluetooth.devices[0].battery === undefined &&
    bt.bluetooth.devices[1].battery === 62, 'Keep paired Bluetooth devices with and without battery data');
bt.toggleBluetooth();
bt.toggleBluetooth();
const first = bt.calls[0];
check(bt.bluetooth.blocked && bt.calls.length === 1 && first.bus === 'session' &&
    first.service === 'org.blueman.Applet' && first.object === '/org/blueman/Applet' &&
    first.iface === first.service && first.method === 'SetBluetoothStatus' && first.args[0] === true,
    'Ask Blueman once to release a software block and turn on Bluetooth');
first.done();
const verify = bt.calls[1];
check(verify.bus === 'system' && verify.service === 'org.bluez' && verify.object === path &&
    verify.method === 'GetAll' && verify.args[0] === adapter, 'Read back the target BlueZ adapter');
verify.done(state(false, true));
check(bt.bluetoothRequest && !bt.bluetooth.enabled && timers.size === 1, 'Wait for power after acknowledgement');
tick();
bt.calls[2].done(state(true));
check(!bt.bluetoothRequest && bt.bluetooth.enabled && !bt.bluetooth.blocked && !bt.hint && !timers.size,
    'Confirm the adapter actually powered on');
bt.toggleBluetooth();
check(bt.calls[3].args[0] === false, 'Send the opposite state when turning Bluetooth off');
bt.calls[3].done();
bt.calls[4].done(state(false, true));
check(!bt.bluetoothRequest && !bt.bluetooth.enabled && bt.bluetooth.blocked,
    'A software block is expected when turning off');

const absent = setup();
absent.toggleBluetooth();
absent.calls[0].fail(Gio.DBusError.new_for_dbus_error('org.freedesktop.DBus.Error.ServiceUnknown', 'absent'));
const direct = absent.calls[1];
check(direct.service === 'org.bluez' && direct.object === path && direct.method === 'Set' &&
    direct.args.join() === adapter + ',Powered,true', 'Keep the BlueZ fallback without Blueman');
direct.fail(new Error('Failed'));
check(!absent.bluetoothRequest && absent.hint.includes('blocked'), 'Explain a block when the fallback fails');

const multi = setup(true);
multi.toggleBluetooth();
check(multi.calls[0].service === 'org.bluez' && multi.calls[0].object === path,
    'Avoid a global radio switch when multiple adapters are present');
const denied = setup();
denied.toggleBluetooth();
denied.calls[0].fail(Gio.DBusError.new_for_dbus_error('org.freedesktop.DBus.Error.AccessDenied', 'denied'));
check(denied.calls.length === 1 && !denied.bluetoothRequest && denied.hint,
    'Do not repeat a rejected request through another service');

const blocked = setup();
blocked.toggleBluetooth();
blocked.calls[0].done();
for (let i = 1; i <= 10 && blocked.bluetoothRequest; i++) {
    blocked.calls[i].done(state(false, true));
    tick();
}
check(!blocked.bluetoothRequest && !timers.size && blocked.hint.includes('blocked'),
    'Stop checking a blocked radio and show a specific error');

const removed = setup();
removed.toggleBluetooth();
removed.calls[0].done();
removed.calls[1].done(state(false));
Object.assign(removed, {cancel: new Gio.Cancellable(), links: [], mixer: {close() {}}});
removed.destroy();
tick();
check(!timers.size && removed.calls.length === 2, 'Unloading cancels the pending Bluetooth check');

// Keep the real variant packing and Pango parsing while simulating the session bus.
imports.searchPath.unshift(file.slice(0, file.lastIndexOf('/')));
let watcher, signalId = 0;
const signals = new Map();
const bus = {
    signal_subscribe(owner, iface, name, object, arg, flags, callback) {
        signals.set(++signalId, data => callback(bus, owner, object, iface, name, data));
        return signalId;
    },
    signal_unsubscribe(id) { signals.delete(id); }
};
const menuGio = {
    DBus: {session: bus, system: bus}, BusType: Gio.BusType, BusNameWatcherFlags: Gio.BusNameWatcherFlags,
    DBusSignalFlags: Gio.DBusSignalFlags,
    bus_watch_name(type, name, flags, appeared, vanished) {
        watcher = {name, flags, appear: owner => appeared(bus, name, owner), vanished};
        return 42;
    },
    bus_unwatch_name(id) { if (id === 42) watcher = null; }
};
const MenuControls = new Function('imports', source + '\nreturn Controls;')({
    gi: {Gio: menuGio, GLib, Pango: imports.gi.Pango},
    ui: {extension: {getCurrentExtension: () => ({imports: {core: imports.core}})}}
});
const page = Object.create(MenuControls.prototype);
const calls = [];
page.change = () => {};
page.call = (type, owner, object, iface, method, args, done) => calls.push({owner, method, args, done});
const str = text => new GLib.Variant('s', text);
const flag = value => new GLib.Variant('b', value);
const menu = new GLib.Variant('(aa{sv})', [[
    {id: new GLib.Variant('i', 256), text: str('<b>设备 (_D)…</b>'), markup: flag(true)},
    {},
    {id: new GLib.Variant('i', 10752), text: str('_Audio'), submenu: new GLib.Variant('aa{sv}', [
        {text: str('Stereo'), sensitive: flag(false)}, {text: str('Headset')}
    ])},
    {id: new GLib.Variant('i', 11520), text: str('Recent'), sensitive: flag(false),
        submenu: new GLib.Variant('aa{sv}', [{text: str('Mouse')}])}
]]);

page.watchBluetoothMenu(true);
check(watcher.name === 'org.blueman.Applet' && watcher.flags === Gio.BusNameWatcherFlags.AUTO_START,
    'Start the native Blueman menu service on demand when entering Bluetooth details');
watcher.appear(':1.23');
check(calls[0].method === 'GetMenu' && signals.size === 1, 'Read and follow the Blueman menu on entry');
const update = signals.get(signalId);
update(menu);
calls[0].done([]);
const [[devices], [audio, stereo, headset, recent, mouse]] = page.bluetoothMenu;
check(page.bluetoothMenu.length === 2 && devices.text === '设备…' && audio.text === 'Audio' &&
    audio.heading && headset.nested && recent.heading, 'Expand submenus inline and prefer updates over a late reply');
check(!page.activateBluetoothItem(audio) && !page.activateBluetoothItem(stereo) &&
    !page.activateBluetoothItem(mouse) && calls.length === 1, 'Ignore headings and inherited or explicit disabled states');
check(page.activateBluetoothItem(headset) && calls[1].method === 'ActivateMenuItem' &&
    calls[1].owner === ':1.23' && calls[1].args.recursiveUnpack()[0].join() === '10752,1' &&
    page.activateBluetoothItem(devices) && calls[2].args.recursiveUnpack()[0].join() === '256',
    'Use the original Blueman ID and child index for inline actions');
update(menu);
check(!page.activateBluetoothItem(headset), 'Ignore clicks from replaced menu rows');
watcher.vanished();
check(!page.bluetoothMenu && !signals.size, 'Drop the menu when Blueman exits');
watcher.appear(':1.24');
page.watchBluetoothMenu(false);
calls[3].done(menu.deep_unpack()[0]);
update(menu);
check(!page.bluetoothMenu && !signals.size && !watcher, 'Leaving the page releases subscriptions and rejects stale data');

const live = Object.create(MenuControls.prototype);
const reads = [];
Object.assign(live, {pending: new Map(), change() {}, cancel: new Gio.Cancellable(), links: [], mixer: {close() {}},
    call(type, owner, object, iface, method, args, done) { reads.push(done); }});
live.watchAdapter();
const changed = signals.get(live.adapterSignals[0]);
watcher.appear(':1.33');
changed(new GLib.Variant('(sa{sv}as)', [adapter, state(true), []]));
changed(new GLib.Variant('(sa{sv}as)', [adapter, state(false), []]));
check(reads.length === 1 && watcher.name === 'org.bluez', 'Watch BlueZ power changes with the popup closed');
reads[0]({[path]: {[adapter]: state(true)}});
check(reads.length === 2, 'Recheck Bluetooth after concurrent power changes');
reads[1]({[path]: {[adapter]: state(false)}});
check(!live.bluetooth.enabled && !live.pending.size, 'Apply the latest adapter state without polling');
live.destroy();
check(!signals.size && !watcher, 'Release adapter listeners and service watch on removal');
