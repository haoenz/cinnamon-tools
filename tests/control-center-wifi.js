// SPDX-License-Identifier: GPL-3.0-or-later
// No network access or installed NetworkManager daemon needed.
const {GLib} = imports.gi;
const source = imports.byteArray.toString(GLib.file_get_contents(
    'applets/control-center@haoenz/files/control-center@haoenz/wifi.js')[1]);
function check(ok, message) {
    if (!ok) throw new Error(message);
    print('OK  ' + message);
}

class Emitter {
    constructor(options) { this.events = new Map(); Object.assign(this, options); }
    connect(name, cb) { this.events.set(cb, name); return cb; }
    emit(name, ...args) {
        for (const [cb, signal] of [...this.events]) if (signal === name) cb(this, ...args);
    }
}
const GObject = {
    signal_handler_disconnect(obj, id) {
        if (!obj.events.delete(id)) throw new Error('Unexpected signal cleanup');
    }
};
const timers = new Map();
function schedule(priority, delay, cb) { timers.set(cb, delay); return cb; }
function tick(delay) {
    for (const [cb, value] of [...timers]) if (value === delay && !cb()) timers.delete(cb);
}
const clock = {
    timeout_add: schedule, timeout_add_seconds: schedule, source_remove: cb => timers.delete(cb),
    SOURCE_CONTINUE: true, SOURCE_REMOVE: false,
    base64_encode: GLib.base64_encode, Variant: GLib.Variant, get_user_name: () => 'test'
};

let path = 0;
const S = {DISCONNECTED: 30, PREPARE: 40, NEED_AUTH: 60, ACTIVATED: 100, DEACTIVATING: 110, FAILED: 120};
const auth = {KEY_MGMT_PSK: 256, KEY_MGMT_SAE: 1024, KEY_MGMT_802_1X: 512, KEY_MGMT_OWE: 2048};
class Point extends Emitter {
    constructor(name, strength, flags, saved = false) {
        super({name, strength, saved, mode: 2, rsn_flags: flags, path: '/ap/' + ++path});
    }
    get_path() { return this.path; }
    get_ssid() { return this.name ? new GLib.Bytes(imports.byteArray.fromString(this.name)) : null; }
    connection_valid(profile) { return this.saved && profile.id === this.name; }
}
class Device extends Emitter {
    get_active_access_point() { return this.current; }
    get_active_connection() { return {get_connection: () => profiles[2]}; }
    get_access_points() { return this.aps.slice(); }
    get_access_point_by_path(p) { return this.aps.find(ap => ap.path === p); }
    connection_valid(c) { return !c.otherDevice; }
    request_scan_async(cancel, cb) { this.scan = cb; this.requests = (this.requests || 0) + 1; }
    request_scan_finish(ok) { if (!ok) throw new Error('Rate limited'); }
    get_connectivity() { return this.connectivity; }
    disconnect() { throw new Error('Must never disconnect the device'); }
}
class Setting {
    constructor(fields) { Object.assign(this, fields); }
    add_permission(kind, user) { this.user = user; }
}
const NM = {
    '80211ApFlags': {PRIVACY: 1}, '80211ApSecurityFlags': auth, '80211Mode': {INFRA: 2},
    DeviceWifi: Device, DeviceState: S, DeviceStateReason: {NO_SECRETS: 7},
    ConnectivityState: {NONE: 1, PORTAL: 2, LIMITED: 3, FULL: 4},
    ActiveConnectionState: {ACTIVATED: 2, DEACTIVATED: 4},
    ActiveConnectionStateReason: {NO_SECRETS: 9, LOGIN_FAILED: 10},
    SimpleConnection: {
        new: () => ({settings: [], add_setting(setting) { this.settings.push(setting); }}),
        new_clone(profile) {
            const setting = {autoconnect: profile.auto, get_autoconnect() { return this.autoconnect; }};
            return {get_setting_connection: () => setting, to_dbus: flags => ({flags, auto: setting.autoconnect})};
        }
    },
    ConnectionSerializationFlags: {NO_SECRETS: 1}, SettingsUpdate2Flags: {TO_DISK: 1},
    SETTING_WIRELESS_SECURITY_SETTING_NAME: '802-11-wireless-security',
    SettingConnection: Setting, SettingWireless: Setting, SettingWirelessSecurity: Setting,
    SettingSecretFlags: {AGENT_OWNED: 1}, ClientPermission: {SETTINGS_MODIFY_SYSTEM: 9},
    ClientPermissionResult: {YES: 1}, utils_uuid_generate: () => 'test-uuid',
    utils_ssid_to_utf8: data => imports.byteArray.toString(data)
};
const {Wireless, signalIcon, band, radioInfo, signalText, ipInfo} = new Function('imports', source +
    '\nreturn {Wireless, signalIcon, band, radioInfo, signalText, ipInfo};')({
    gi: {GLib: clock, GObject, NM}
});
const home = new Point('Home', 41, 256, true);
const roaming = new Point('Home', 99, 256, true);
const known = new Point('Office', 25, 256, true);
const guest = new Point('Office', 90, 0);
const sae = new Point('Cafe', 80, 1024);
const enterprise = new Point('Campus', 76, 512);
const dev = new Device({state: S.ACTIVATED, connectivity: 4, current: home,
    aps: [roaming, known, guest, home, sae, enterprise, new Point('', 83, 0), new Point('Cafe', 10, 1024)]});
const profiles = [{id: 'Office', otherDevice: true}, {id: 'Office'}, {id: 'Home'}];
const calls = [];
const nm = new Emitter({
    wireless_enabled: true, wireless_hardware_enabled: true, networking_enabled: true,
    get_devices: () => [dev], get_connections: () => profiles, get_permission_result: () => 0,
    activate_connection_async(...args) { calls.push(['saved', ...args]); },
    add_and_activate_connection_async(...args) { calls.push(['new', ...args]); },
    activate_connection_finish: result => result,
    add_and_activate_connection_finish: result => result
});
const links = [];
let changes = 0;
const owner = {
    watch(o, name, cb) { links.push([o, o.connect(name, cb)]); },
    change() { changes++; }, failure() { throw new Error('Unexpected failure'); }
};
const wifi = new Wireless(owner, nm);
const status = () => wifi.status(s => s);
check([2412, 5180, 5955, 60480, 0].map(band).join() === '2.4 GHz,5 GHz,6 GHz,60 GHz,',
    'Classify measured frequency independently of the Wi-Fi generation');
home.bssid = '02:00:00:00:00:01';
known.bssid = '02:00:00:00:00:02';
guest.bssid = '02:00:00:00:00:03';
const caps = radioInfo('BSS 02:00:00:00:00:01(on wlan0)\n signal: -70.00 dBm\n HT capabilities:\n VHT capabilities:\n' +
    'BSS 02:00:00:00:00:02(on wlan0)\n signal: -84.75 [-86, -84] dBm\n HE capabilities:\n EHT Operation:\n' +
    'BSS 02:00:00:00:00:03(on wlan0)\n freq: 5955\n signal: 90/100');
check(caps.get(home.bssid).generation === 5 && caps.get(known.bssid).generation === 7 && !caps.get(guest.bssid).generation,
    'Prefer the newest advertised standard and omit unreported versions');
const link = radioInfo('Connected to 02:00:00:00:00:01 (on wlan0)\n signal: -74 dBm\n rx bitrate: 144 Mbps MCS 2\n' +
    ' tx bitrate: 650 Mbps HE-MCS 9');
check(link.get(home.bssid).generation === 6, 'Use reported link modulation for the negotiated generation');
wifi.apRadio = caps;
wifi.linkRadio = link;
const [connected, cached, relative] = wifi.networks();
check(connected.linkVersion && connected.generation === 6 && signalText(connected, 'dbm') === '-74 dBm' &&
    signalText(connected, 'percent') === '41%' && signalText(connected) === '41%',
    'Prefer the linked BSSID reading and keep the original NetworkManager percentage');
check(!cached.linkVersion && cached.generation === 7 && signalText(cached, 'dbm') === '-85 dBm',
    'Read fractional scan signal values with antenna readings');
check(!relative.version && signalText(relative, 'dbm') === '≈-46 dBm',
    'Mark estimates and never treat relative quality as raw dBm');
const cfg = value => ({get_addresses: () => [{get_address: () => value}],
    get_gateway: () => null, get_nameservers: () => ['192.0.2.1']});
const ips = ipInfo({get_ip4_config: () => cfg('192.0.2.10'), get_ip6_config: () => cfg('2001:db8::2')});
check(ips.addresses.length === 2 && ips.dns.length === 1 && !ips.gateways.length, 'Collect IPv4 and IPv6, removing duplicate DNS values');
const list = wifi.networks();
const [active, office, open, cafe, campus] = list;
check(list.length === 5 && active.ap === home && active.active && office.connection === profiles[1] &&
    open.ap === guest && cafe.ap === sae, 'Prefer the connected AP, then compatible saved profiles, then strongest visible APs');
check(open.duplicate && office.duplicate && office.type === 'WPA2' && open.type === 'open' &&
    cafe.type === 'WPA3' && campus.settings, 'Separate same-name networks by authentication and defer new enterprise profiles');
check(wifi.icon === signalIcon(41) && status() === 'Home', 'Use the active signal and name on the home tile');
dev.connectivity = 2;
check(status() === 'Sign-in required', 'Identify a captive portal');
dev.connectivity = 3;
check(status() === 'Limited connectivity' && wifi.tone === 'limited', 'Surface restricted Wi-Fi connectivity');
dev.connectivity = 4;

wifi.show('home');
check(home.events.size && !guest.events.size && !dev.scan, 'Only watch the connected signal on the home page');
wifi.show('wifi');
const initial = wifi.networks().map(n => n.key);
guest.strength = 3;
check(wifi.networks().every((net, i) => net.key === initial[i]), 'Keep rows stable when signal levels change');
guest.strength = 90;
wifi.scan(true);
dev.scan(dev, true);
check(dev.requests === 1 && wifi.scanning && guest.events.size, 'Wait for last-scan and avoid duplicate refresh requests');
const previous = changes;
dev.emit('notify::last-scan');
home.strength = 96;
home.emit('notify::strength');
const extra = new Point('Second', 60, 256);
dev.aps.push(extra);
dev.emit('access-point-added', extra);
tick(200);
check(!wifi.scanning && changes === previous + 1 && extra.events.size && wifi.icon.endsWith('excellent'),
    'Coalesce network and strength updates and subscribe to new access points');
wifi.scan(true);
dev.scan(dev, false);
check(wifi.scanFailed && !wifi.scanning && wifi.networks().length === 6, 'Keep cached networks on a rate-limited manual scan');

wifi.activate(active);
wifi.activate(campus);
check(!calls.length, 'Never reactivate the connected network or auto-create enterprise credentials');
wifi.activate(office);
wifi.activate(cafe);
check(calls.length === 1 && calls[0][0] === 'saved' && calls[0][1] === profiles[1] &&
    calls[0][3] === known.path && status() === 'Connecting…', 'Reuse the chosen saved profile and guard double clicks');
const activation = new Emitter({state: 1});
calls[0][5](nm, activation);
check(wifi.busy, 'Successful submission is not a completed connection');
dev.state = S.NEED_AUTH;
check(status() === 'Authenticating…', 'Show the authentication stage');
dev.state = S.DISCONNECTED;
activation.emit('state-changed', 4, 10);
check(!wifi.busy && status() === 'Authentication failed' && wifi.tone === 'danger' && !activation.events.size,
    'Handle late login failure and release activation listeners');
dev.emit('state-changed', S.FAILED, S.NEED_AUTH, 7);
check(status() === 'Authentication incomplete', 'Do not treat missing credentials as a rejected password');
tick(12);
check(status() === 'Not connected', 'Clear transient errors after a failed attempt');
wifi.activate(cafe);
const created = calls[1][1].settings;
check(calls[1][0] === 'new' && calls[1][3] === sae.path &&
    created.some(s => s.user === 'test') && created.some(s => s.psk_flags === 1 && !s.psk),
    'Create a user profile with agent-owned secrets when system-wide creation is unavailable');
calls[1][5](nm, new Emitter({state: 2}));
wifi.activate(open);
check(calls[2][0] === 'new' && !calls[2][1].settings.some(s => s.psk_flags),
    'Directly activate an open network without password settings');
calls[2][5](nm, new Emitter({state: 2}));
check(wifi.notice === 'Connection successful', 'Give inline feedback only after activation completes');
tick(5);
check(!wifi.notice, 'Clear success feedback');
guest.rsn_flags = 256;
wifi.activate(open);
check(calls.length === 3, 'Do not activate a stale row after a security change');
wifi.show(null);
dev.scan(dev, true);
check(!timers.size && !wifi.scanning && dev.aps.every(ap => !ap.events.size),
    'Close cancels scan timers, ignores late replies and releases all visible meters');
nm.wireless_hardware_enabled = false;
wifi.show('wifi');
check(wifi.blocked && !wifi.networks().length && status() === 'Wi-Fi blocked' && !timers.size,
    'Do not scan while the hardware switch is off');
nm.wireless_hardware_enabled = true;
nm.emit('notify::wireless-hardware-enabled');
dev.state = S.ACTIVATED;
const profile = profiles[2];
let fields, requested = 0, pendingReveal, result, changed = 0;
Object.assign(profile, {
    auto: true, get_version_id: () => 17,
    update2(settings, flags, args, cancel, cb) { fields = [settings, flags, args]; cb(profile); },
    update2_finish() {},
    get_setting_wireless_security: () => ({get_key_mgmt: () => 'sae'}),
    get_secrets_async(setting, cancel, cb) { requested++; pendingReveal = cb; },
    get_secrets_finish: () => new GLib.Variant('a{sa{sv}}', {
        '802-11-wireless-security': {psk: new GLib.Variant('s', 'example-only')}
    })
});
wifi.manage(active, 'auto', () => changed++);
check(changed === 1 && fields[0].flags === 1 && !fields[0].auto && fields[1] === 1 &&
    fields[2].recursiveUnpack()['version-id'] === 17 && profile.auto && requested === 0,
    'Auto-connect edits a versioned clone without reading or writing credentials');
const cancel = {is_cancelled: () => false};
wifi.reveal(active, cancel, value => { result = value; });
pendingReveal(profile);
check(requested === 1 && result === 'example-only', 'Read only the selected personal profile key on explicit reveal');
result = null;
wifi.reveal(active, cancel, value => { result = value; });
cancel.is_cancelled = () => true;
pendingReveal(profile);
check(result === null, 'Ignore an authorization reply after leaving the detail page');
let disconnected = 0, forgotten = 0;
dev.disconnect_async = (_, callback) => { disconnected++; callback(dev); };
dev.disconnect_finish = () => {};
profile.delete_async = (_, callback) => { forgotten++; callback(profile); };
profile.delete_finish = () => {};
dev.current = roaming;
wifi.manage(active, 'disconnect', () => {});
check(!disconnected, 'Ignore a stale disconnect after roaming');
dev.current = home;
wifi.manage(active, 'disconnect', () => changed++);
check(disconnected === 1 && !forgotten && nm.wireless_enabled, 'Disconnect only the selected device without disabling Wi-Fi');
wifi.manage(active, 'forget', () => changed++);
check(forgotten === 1 && changed === 3, 'Forget only the selected saved profile');
dev.state = S.DISCONNECTED;
wifi.activate(cafe);
const pending = new Emitter({state: 1});
calls[3][5](nm, pending);
owner.dead = true;
wifi.destroy();
for (const [obj, id] of links) GObject.signal_handler_disconnect(obj, id);
check(!timers.size && !pending.events.size && !dev.events.size && !nm.events.size &&
    dev.aps.every(ap => !ap.events.size), 'Unload releases device, pending activation, scan, and AP listeners');
