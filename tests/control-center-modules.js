// SPDX-License-Identifier: GPL-3.0-or-later
const {GLib} = imports.gi;
function load(name, names, modules) {
    const path = 'applets/control-center@haoenz/files/control-center@haoenz/' + name + '.js';
    const source = imports.byteArray.toString(GLib.file_get_contents(path)[1]);
    return new Function('imports', source + '\nreturn {' + names + '};')(modules);
}

function check(ok, message) {
    if (!ok) throw new Error(message);
    print('OK  ' + message);
}

const id = x => x;
const power = load('power', 'battery,icon,status,summary,Power', {gi: {GLib}});
const battery = data => power.battery(Object.fromEntries(Object.entries(data)
    .map(([k, v]) => [k, {deep_unpack: () => v}])));
const b = battery({Type: 2, PowerSupply: true, State: 2, Percentage: 12.8, TimeToEmpty: 4260,
    TimeToFull: 500, WarningLevel: 3, EnergyFull: 52, EnergyFullDesign: 65, ChargeCycles: 312});
check(!battery({IsPresent: false}) && !battery({Type: 1}) && b.main && b.low && b.cycles === 312 &&
    b.health === 80 && power.icon(b) === 'battery-caution' && power.summary(b, id) === '13% · 1 h 11 min remaining',
    'Filter AC devices, derive battery health and choose the discharge estimate');
const charging = battery({State: 1, Percentage: 55, TimeToFull: 120, TimeToEmpty: 8800});
check(power.status(charging, id) === '2 min until full' && power.icon(charging) === 'battery-good-charging' &&
    power.summary(battery({State: 5}), id) === 'Charging paused' && !battery({}).health,
    'Show charging, paused and missing battery measurements without placeholder percentages');
const kb = Object.create(power.Power.prototype);
kb.owner = {read(key, bus, name, path, iface, op, args, decode) {
    check(key === 'onBattery' && op === 'Get' && args.deep_unpack()[1] === 'OnBattery' &&
        decode(new GLib.Variant('b', true)) === true && decode(new GLib.Variant('b', false)) === false,
        'Read the actual power source separately from the charge state');
}};
kb.supply();
const writes = [];
kb.owner = {call(bus, name, path, iface, op, args, done) { writes.push([args.deep_unpack()[0], done]); }, change() {}};
kb.keyboard = null;
kb.setKeyboard(55);
kb.keyboard = 10;
kb.setKeyboard(44.7);
kb.setKeyboard(30);
kb.setKeyboard(120);
check(writes.length === 1 && writes[0][0] === 45, 'Skip unsupported backlights and serialize keyboard changes');
writes[0][1](45);
writes[1][1](99);
check(writes.length === 2 && writes[1][0] === 100 && kb.keyboard === 99 && !kb.sending,
    'Respect the hardware step after coalescing backlight updates');

const NM = {DeviceType: {ETHERNET: 1, WIFI: 2, BT: 5, MODEM: 8}, DeviceState: {ACTIVATED: 100},
    ConnectivityState: {LIMITED: 3, PORTAL: 2, NONE: 1}};
const {Network, kind} = load('network', 'Network,kind', {gi: {NM, GLib}});
const n = Object.create(Network.prototype);
const profile = (type, uuid) => ({get_uuid: () => uuid, get_connection_type: () => type,
    get_default: () => false, get_default6: () => false});
const lan = profile('802-3-ethernet', 'lan'), alt = profile('802-3-ethernet', 'alt');
const vpn = profile('vpn', 'private'), wg = profile('wireguard', 'work');
const orphan = profile('vpn', 'active-only'), wifi = profile('802-11-wireless', 'wifi');
const device = (type, iface, current) => ({
    get_managed: () => true, is_real: () => true, is_software: () => false,
    get_device_type: () => type, get_iface: () => iface, get_driver: () => 'driver',
    state: current ? 100 : 30, get_active_connection: () => current, get_carrier: () => true,
    get_available_connections: () => [lan, alt]
});
const eth = device(1, 'enp0s1', lan), radio = device(2, 'wlan0', wifi);
const modem = device(8, 'wwan0'), pan = device(5, 'bnep0');
const devices = [eth, radio, modem, pan, device(1, 'veth8'), device(1, 'docker0'),
    device(1, 'br-abc'), {...eth, is_software: () => true}, {...eth, get_managed: () => false}];
const calls = [];
let finish, primary = wifi, active = [lan, wifi, wg, orphan];
n.nm = {
    networking_enabled: true, get_devices: () => devices, get_connections: () => [lan, alt, vpn, wg],
    get_active_connections: () => active, get_primary_connection: () => primary, get_connectivity: () => 4,
    activate_connection_async(p, d, path, cancel, cb) { calls.push([p, d]); finish = () => cb(this, {}); },
    activate_connection_finish() {},
    deactivate_connection_async(a, cancel, cb) { calls.push(a); cb(this, {}); },
    deactivate_connection_finish() {}
};
n.owner = {
    change() {}, failure() { calls.push('failure'); },
    call(bus, name, path, iface, op, args, done) { calls.push([op, args.deep_unpack()[0]]); done(); },
    setProperty(name, path, iface, key, value, done) { calls.push([key, value]); done(); }
};
n.schedule = () => {};
check(n.devices('wired').length === 1 && n.devices().length === 4 && n.devices('mobile').map(kind).join() === 'mobile,pan',
    'Skip Docker bridges, veth, software and unmanaged devices and include mobile and Bluetooth networks');
check(n.route === 'wifi' && n.visible('wired') && !n.visible('wired', ['wired']), 'Prefer the primary route over device order');
eth.state = radio.state = 30;
primary = wg;
check(n.route === 'offline', 'A tunnel alone does not create a network status shortcut');
primary = profile('bridge', 'docker0');
check(n.route === 'offline', 'A virtual bridge alone does not count as connectivity');
eth.state = radio.state = 100;
primary = lan;
check(n.route === 'wired' && n.tunnels().length === 3 && n.tunnels()[1].active === wg && !n.tunnels()[2].profile,
    'Merge VPN and WireGuard profiles with active connections by UUID, including unsaved tunnels');
n.activate(lan);
n.activate(vpn, eth);
n.activate({...alt}, eth);
n.disconnect(wifi);
n.disconnect(wifi, eth);
n.activate(alt, eth);
n.activate(vpn);
check(calls.length === 1 && calls[0][0] === alt && calls[0][1] === eth && n.pending,
    'Guard stale profile selections, mismatched targets and overlapping activation requests');
finish();
n.activate(vpn);
finish();
n.disconnect(wg);
n.disconnect(orphan);
check(calls[1][0] === vpn && calls[1][1] === null && calls[2] === wg && calls[3] === orphan,
    'Activate a saved tunnel and disconnect only the selected active connection');
n.setEnabled(false);
n.nm.networking_enabled = false;
n.activate(vpn);
n.setEnabled(true);
check(n.route === 'disabled' && JSON.stringify(calls.slice(4)) === '[["Enable",false],["Enable",true]]',
    'Keep network recovery available when NetworkManager networking is disabled');
n.nm.networking_enabled = true;
n.setMobile(true);
n.nm.wwan_hardware_enabled = true;
n.setMobile(true);
check(calls.length === 7 && calls[6].join() === 'WwanEnabled,true', 'Respect the mobile hardware switch');
active = [];
n.disconnect(wg);
check(calls.length === 7, 'An expired VPN disconnect request cannot affect another connection');

const keys = new Map();
const keybindingManager = {
    addXletHotKey(owner, name, acc, cb) { keys.set(name, {acc, cb}); },
    removeXletHotKey(owner, name) { keys.delete(name); }
};
const {Shortcuts, panelEntries} = load('panel', 'Shortcuts,panelEntries', {
    gi: {}, ui: {main: {keybindingManager}, extension: {getCurrentExtension: () => ({imports: {power}})}}
});
const managed = new Set(['network', 'bluetooth', 'sound', 'power']);
const output = {is_muted: false, volume: 0};
const state = {
    battery: b, onBattery: false, stream: () => output, bluetooth: {enabled: false},
    network: {route: 'offline', status: () => 'Network'}, wireless: {icon: 'network-wireless-signal-good'}
};
const indicators = () => panelEntries(state, managed, id);
const pages = () => indicators().map(e => e.page).join();
check(!pages(), 'No extra icons when offline, Bluetooth off, sound unmuted and on AC, even during discharge');
state.network.route = 'wifi';
check(pages() === 'network' && indicators()[0].icon === state.wireless.icon,
    'Show one network shortcut with the active wireless signal');
state.bluetooth.enabled = true;
check(pages() === 'network,bluetooth', 'Bluetooth power alone shows the shortcut without a paired device');
output.is_muted = true;
state.onBattery = true;
check(pages() === 'network,bluetooth,volume,power' && indicators()[3].warn,
    'Muted output and battery power add their own destinations with low charge highlighted');
state.network.route = 'disabled';
state.onBattery = false;
check(pages() === 'bluetooth,volume' && !panelEntries(state, new Set(), id).length,
    'Disabled networking, external power and unowned modules suppress shortcuts');
output.is_muted = false;
state.network.route = 'wired';
state.bluetooth.enabled = false;
check(pages() === 'network' && indicators()[0].icon === 'network-wired',
    'Reflect wired connectivity and hide the volume and Bluetooth shortcuts on recovery');
const settings = {keySound: '<Shift><Super>s', keyNetwork: '<Shift><Super>n', keyOpen: ''};
const native = {keyOpen: settings.keySound, _setKeybinding() { keys.set('sound-open', this.keyOpen); }};
native._setKeybinding();
const tray = {replaced: new Set(), instances: k => k === 'sound' ? [native] : []};
let page;
const shortcuts = new Shortcuts({tray, settings: {getValue: k => settings[k]}, openPage: p => page = p});
shortcuts.sync();
check(keys.has('sound-open') && !keys.has('control-center-sound') && keys.has('control-center-network'),
    'Keep visible applet shortcuts and supply missing ones');
tray.replaced.add(native);
shortcuts.sync();
keys.get('control-center-sound').cb();
check(!keys.has('sound-open') && page === 'volume', 'Hand off the hidden sound shortcut to the volume page');
shortcuts.destroy();
check(keys.size === 1 && keys.has('sound-open'), 'Restore Cinnamon shortcuts on removal');

let links = 0;
const signals = {connect() { return ++links; }, disconnect() { links--; }};
const proxy = {...signals, connectSignal: signals.connect, disconnectSignal: signals.disconnect};
const player = (name, playing) => ({...signals, isPlaying: () => playing, isPaused: () => !playing,
    isStopped: () => false, getOwner: () => name, isReady: () => true, getMediaServerPlayerProxy: () => proxy,
    getLength: () => 235000000, getLengthSeconds: () => 235, getTrackId: () => '/track',
    canSeek: () => true, setPosition: (track, pos) => calls.push([track, pos])});
const first = player('first', false), second = player('second', true);
const manager = {...signals, getPlayers: () => [first, second]};
const {Media, nextLoop, clock} = load('media', 'Media,nextLoop,clock',
    {gi: {GLib}, misc: {mprisPlayer: {getMprisPlayerManager: () => manager}}});
let reply;
const m = new Media({change() {}, call(bus, name, path, iface, method, args, done) { reply = done; }});
m.watch(true);
check(m.current === second && nextLoop('Track') === 'None' && !nextLoop(undefined) && clock(3671) === '1:01:11',
    'Prefer the playing MPRIS player and format long playback times');
m.progress();
m.choose(first);
m.seek(second, '/track', .7);
m.seek(first, '/old', .9);
m.seek(first, '/track', .5);
reply(new GLib.Variant('x', 1000000));
check(calls.length === 8 && calls[7][1] === 117500000 && m.progress() === 117.5,
    'Ignore stale track drags and late position replies after switching players');
m.watch(false);
check(!links && !m.current && !m.manager, 'Release media callbacks when the popup closes');
