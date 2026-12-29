// SPDX-License-Identifier: GPL-3.0-or-later
const {Gio, GLib, GObject, NM} = imports.gi;
const S = NM.DeviceState;
const A = NM.ActiveConnectionState;
const K = NM['80211ApSecurityFlags'];

function signalIcon(value) {
    const level = value > 80 ? 'excellent' : value > 55 ? 'good' :
        value > 30 ? 'ok' : value > 5 ? 'weak' : 'none';
    return 'network-wireless-signal-' + level;
}

function signalText(net, unit) {
    if (unit !== 'dbm') return net.ap.strength + '%';
    if (Number.isFinite(net.dbm)) return Math.round(net.dbm) + ' dBm';
    // Invert NetworkManager's usual -100…-40 dBm scale. Some drivers
    // supply quality directly, so never present this as a measured RSSI.
    return '≈' + Math.round(net.ap.strength * 0.6 - 100) + ' dBm';
}

function band(mhz) {
    if (mhz >= 2400 && mhz <= 2500) return '2.4 GHz';
    if (mhz >= 4900 && mhz < 5925) return '5 GHz';
    if (mhz >= 5925 && mhz <= 7125) return '6 GHz';
    if (mhz >= 57000 && mhz <= 71000) return '60 GHz';
    return '';
}

// Only use explicit capabilities or a reported link modulation. A frequency
// or a nominal bitrate alone does not establish the Wi-Fi generation.
function radioInfo(output) {
    const result = new Map();
    let radio = null;
    for (const line of output.split('\n')) {
        const bss = /^(?:BSS |Connected to )([0-9a-f:]{17})\b/i.exec(line);
        if (bss) {
            radio = {};
            result.set(bss[1].toLowerCase(), radio);
            continue;
        }
        if (!radio) continue;
        const signal = /^\s*signal:\s*(-?\d+(?:\.\d+)?)\s*(?:\[[^\]]+\]\s*)?dBm\b/i.exec(line);
        if (signal && Number(signal[1]) < 0) radio.dbm = Number(signal[1]);
        const capability = /^\s*(EHT|HE|VHT|HT) (?:capabilities|operation)\b/i.exec(line);
        const bitrate = /^\s*(?:tx|rx) bitrate:.*?\b(?:(EHT|HE|VHT)-)?MCS\b/i.exec(line);
        if (capability || bitrate) {
            const type = (capability?.[1] || bitrate?.[1] || 'HT').toUpperCase();
            const generation = {HT: 4, VHT: 5, HE: 6, EHT: 7}[type];
            radio.generation = Math.max(radio.generation || 0, generation);
        }
    }
    return result;
}

function readRadio(iface, args, cancel, done) {
    // Read the kernel's existing cache without requesting a second scan.
    try {
        const proc = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE |
            Gio.SubprocessFlags.STDERR_SILENCE});
        proc.setenv('LC_ALL', 'C', true);
        const child = proc.spawnv([GLib.find_program_in_path('iw') || '/usr/sbin/iw', 'dev', iface, ...args]);
        child.communicate_utf8_async(null, cancel, (p, res) => {
            try {
                const [, output] = p.communicate_utf8_finish(res);
                if (!cancel.is_cancelled() && p.get_successful()) done(radioInfo(output));
            } catch (_) { /* Optional driver information may not be available. */ }
        });
    } catch (_) { /* iw is optional. */ }
}

function ipInfo(device) {
    const addresses = [], gateways = [], dns = new Set();
    for (const config of [device.get_ip4_config(), device.get_ip6_config()]) {
        if (!config) continue;
        for (const address of config.get_addresses()) addresses.push(address.get_address());
        if (config.get_gateway()) gateways.push(config.get_gateway());
        for (const server of config.get_nameservers()) dns.add(server);
    }
    return {addresses, gateways, dns: [...dns]};
}

function passwordField(connection) {
    const setting = connection?.get_setting_wireless_security();
    if (!setting) return null;
    const method = setting.get_key_mgmt();
    if (['wpa-psk', 'sae'].includes(method)) return 'psk';
    if (method === 'none') return 'wep-key' + setting.get_wep_tx_keyidx();
    return null;
}

function security(ap) {
    const flags = ap.rsn_flags || ap.wpa_flags;
    if (flags & (K.KEY_MGMT_802_1X | K.KEY_MGMT_EAP_SUITE_B_192)) return '802.1X';
    if (flags & K.KEY_MGMT_SAE) return flags & K.KEY_MGMT_PSK ? 'WPA2/3' : 'WPA3';
    if (flags & K.KEY_MGMT_PSK) return ap.rsn_flags ? 'WPA2' : 'WPA';
    if (flags & (K.KEY_MGMT_OWE | K.KEY_MGMT_OWE_TM)) return 'OWE';
    if (flags) return 'unknown';
    return ap.flags & NM['80211ApFlags'].PRIVACY ? 'WEP' : 'open';
}

function ssid(ap) {
    const bytes = ap?.get_ssid();
    return bytes ? NM.utils_ssid_to_utf8(bytes.get_data()) : '';
}

function networkKey(ap) {
    const bytes = ap.get_ssid();
    return bytes && [GLib.base64_encode(bytes.get_data()), ap.mode, security(ap)].join(':');
}

function compare(a, b) {
    return b.priority - a.priority || b.ap.strength - a.ap.strength || a.name.localeCompare(b.name);
}

// Distinct networks may have identical display names. Never use the label as
// a connection identifier, or replace an active AP with a stronger neighbour.
function networks(device, saved) {
    const current = device.get_active_access_point();
    const groups = new Map();
    const profiles = saved.filter(c => device.connection_valid(c));
    const points = device.get_access_points();
    if (current && !points.includes(current)) points.push(current);
    for (const ap of points) {
        const name = ssid(ap);
        if (!name) continue;
        const type = security(ap);
        const key = networkKey(ap);
        const active = ap === current && device.state === S.ACTIVATED;
        const connection = active ? device.get_active_connection()?.get_connection() :
            profiles.find(c => ap.connection_valid(c));
        const previous = groups.get(key);
        const priority = ap === current ? 2 : connection ? 1 : 0;
        const settings = !connection && (type === '802.1X' || type === 'unknown' ||
            ap.mode !== NM['80211Mode'].INFRA);
        const net = {name, key, type, device, ap, connection, priority, active, settings,
            band: band(ap.frequency)};
        if (!previous || compare(net, previous) < 0) groups.set(key, net);
    }
    const list = [...groups.values()].sort(compare);
    const seen = new Set();
    const duplicates = new Set();
    for (const net of list) {
        if (seen.has(net.name)) duplicates.add(net.name);
        seen.add(net.name);
    }
    for (const net of list) net.duplicate = duplicates.has(net.name);
    return list;
}

// Let NetworkManager complete a partial profile from the chosen AP and ask
// Cinnamon's secret agent for any credentials, using the desktop's scope.
function newProfile(nm, net) {
    const profile = NM.SimpleConnection.new();
    const properties = new NM.SettingConnection({id: net.name, uuid: NM.utils_uuid_generate(),
        type: NM.SETTING_WIRELESS_SETTING_NAME, autoconnect: true});
    const permission = nm.get_permission_result(NM.ClientPermission.SETTINGS_MODIFY_SYSTEM);
    if (permission !== NM.ClientPermissionResult.YES) {
        properties.add_permission('user', GLib.get_user_name(), null);
        if (net.type.startsWith('WPA') || net.type === 'WEP') {
            const flag = net.type === 'WEP' ? 'wep_key_flags' : 'psk_flags';
            profile.add_setting(new NM.SettingWirelessSecurity({[flag]: NM.SettingSecretFlags.AGENT_OWNED}));
        }
    }
    profile.add_setting(properties);
    profile.add_setting(new NM.SettingWireless({ssid: net.ap.get_ssid()}));
    return profile;
}

function clear(links) {
    // NM.Device.disconnect() controls the network connection itself.
    for (const [obj, id] of links) GObject.signal_handler_disconnect(obj, id);
    links.length = 0;
}

var Wireless = class Wireless {
    constructor(owner, nm) {
        this.owner = owner;
        this.nm = nm;
        this.links = [];
        this.points = [];
        this.attempt = null;
        this.order = new Map();
        for (const event of ['device-added', 'device-removed'])
            owner.watch(nm, event, () => this.bindDevice());
        for (const event of ['notify::wireless-enabled', 'notify::wireless-hardware-enabled',
            'notify::networking-enabled']) owner.watch(nm, event, () => {
            this.show(this.page);
            this.changed();
        });
        for (const event of ['connection-added', 'connection-removed'])
            owner.watch(nm, event, () => this.queueUpdate());
        this.bindDevice();
    }

    changed() {
        this.owner.change('wifi');
    }

    bindDevice() {
        const device = this.nm.get_devices().find(d => d instanceof NM.DeviceWifi);
        if (this.device === device) return;
        clear(this.links);
        this.finishAttempt();
        this.operation = null;
        this.device = device;
        if (device) {
            const on = (event, fn) => this.links.push([device, device.connect(event, fn)]);
            on('state-changed', (_device, state, old, reason) => {
                if (state === S.FAILED) {
                    const missing = reason === NM.DeviceStateReason.NO_SECRETS;
                    this.finishAttempt(missing ? 'missing' : old === S.NEED_AUTH ? 'auth' : 'failed');
                }
                if (state === S.ACTIVATED || state === S.PREPARE) this.clearError();
                this.changed();
            });
            for (const event of ['access-point-added', 'access-point-removed', 'notify::active-access-point'])
                on(event, () => this.queueUpdate(true));
            for (const event of ['notify::ip4-connectivity', 'notify::ip6-connectivity',
                'notify::ip4-config', 'notify::ip6-config'])
                on(event, () => this.changed());
            on('notify::last-scan', () => {
                this.stopScan();
                this.scanFailed = false;
                this.loadRadio();
                this.queueUpdate();
            });
        }
        this.show(this.page);
        this.changed();
    }

    get enabled() {
        return !!this.device && this.nm.wireless_enabled && !this.blocked;
    }

    get blocked() {
        return !this.nm.networking_enabled || !this.nm.wireless_hardware_enabled;
    }

    get connected() {
        return this.enabled && this.device.state === S.ACTIVATED;
    }

    get tone() {
        if (!this.enabled || this.busy) return '';
        if (this.error || this.device.state === S.FAILED) return 'danger';
        if (!this.connected) return '';
        const state = this.device.get_connectivity(0);
        const c = NM.ConnectivityState;
        return [c.PORTAL, c.NONE, c.LIMITED].includes(state) ? 'limited' : '';
    }

    get busy() {
        const state = this.device?.state;
        return !!this.attempt || !!this.operation || (state >= S.PREPARE && state < S.ACTIVATED);
    }

    get icon() {
        if (!this.enabled) return 'network-wireless-disabled';
        if (!this.operation && this.busy) return 'network-wireless-acquiring';
        if (!this.connected) return 'network-wireless-offline';
        return signalIcon(this.device.get_active_access_point()?.strength);
    }

    status(_) {
        if (!this.device) return _('Unavailable');
        if (!this.nm.networking_enabled) return _('Networking disabled');
        if (this.blocked) return _('Wi-Fi blocked');
        if (!this.enabled) return _('Off');
        if (this.device.state === S.NEED_AUTH) return _('Authenticating…');
        if (this.operation?.kind === 'disconnect') return _('Disconnecting…');
        if (this.busy && !this.operation) return _('Connecting…');
        if (this.error === 'missing') return _('Authentication incomplete');
        if (this.error === 'auth') return _('Authentication failed');
        if (this.error || this.device.state === S.FAILED) return _('Connection failed');
        if (this.device.state === S.DEACTIVATING) return _('Disconnecting…');
        if (this.device.state < S.DISCONNECTED) return _('Unavailable');
        if (!this.connected) return _('Not connected');
        // AF_UNSPEC checks either IP family on this device, independently of VPNs.
        const connectivity = this.device.get_connectivity(0);
        if (connectivity === NM.ConnectivityState.PORTAL) return _('Sign-in required');
        if (connectivity === NM.ConnectivityState.LIMITED || connectivity === NM.ConnectivityState.NONE)
            return _('Limited connectivity');
        return ssid(this.device.get_active_access_point()) || _('Connected');
    }

    report(text) {
        if (this.noticeTimer) GLib.source_remove(this.noticeTimer);
        this.noticeTimer = 0;
        this.notice = text;
        if (text) this.noticeTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            this.noticeTimer = 0;
            this.notice = null;
            this.changed();
            return GLib.SOURCE_REMOVE;
        });
    }

    networks() {
        if (!this.enabled) return [];
        const list = networks(this.device, this.nm.get_connections());
        for (const net of list) {
            const mac = net.ap.bssid?.toLowerCase();
            const link = net.active ? this.linkRadio?.get(mac) : null;
            const ap = this.apRadio?.get(mac);
            net.generation = link?.generation || ap?.generation;
            net.version = net.generation ? 'Wi-Fi ' + net.generation : '';
            net.linkVersion = !!link?.generation;
            net.dbm = link?.dbm ?? ap?.dbm;
        }
        // Keep signal fluctuations from moving the user's click target.
        if (this.page === 'wifi') {
            list.sort((a, b) => b.priority - a.priority ||
                (this.order.get(a.key) ?? Infinity) - (this.order.get(b.key) ?? Infinity));
            this.order = new Map(list.map((n, index) => [n.key, index]));
        }
        return list;
    }

    loadRadio(linkOnly = false) {
        if (!this.enabled || this.page !== 'wifi' || !this.device.get_iface) return;
        if (!linkOnly) {
            this.radioCancel?.cancel();
            this.radioCancel = new Gio.Cancellable();
        }
        const cancel = this.radioCancel;
        if (!cancel) return;
        const update = (field, map) => {
            this[field] = map;
            this.queueUpdate();
        };
        const iface = this.device.get_iface();
        if (!linkOnly) readRadio(iface, ['scan', 'dump'], cancel, map => update('apRadio', map));
        if (this.connected) readRadio(iface, ['link'], cancel, map => update('linkRadio', map));
    }

    valid(net) {
        return this.enabled && net.device === this.device && net.connection &&
            this.nm.get_connections().includes(net.connection);
    }

    manage(net, kind, done) {
        if (this.busy || this.device !== net.device || !this.enabled) return;
        const profile = net.connection;
        const active = this.connected && this.device.get_active_connection()?.get_connection() === profile;
        if (kind === 'disconnect') {
            if (!net.active || !active || this.device.get_active_access_point() !== net.ap) return;
        } else if (!['auto', 'forget'].includes(kind) || !this.valid(net) || active !== net.active) return;
        const request = this.operation = {kind};
        this.report(null);
        this.changed();
        const complete = error => {
            if (this.owner.dead || this.operation !== request) return;
            this.operation = null;
            if (error) this.owner.failure(error, 'Could not change this network. Check Network settings.');
            else {
                if (kind !== 'auto') this.report(kind === 'forget' ? 'Network forgotten' : 'Disconnected');
                done();
            }
            this.changed();
        };
        const finish = method => (object, result) => {
            try { object[method](result); }
            catch (e) { complete(e); return; }
            complete();
        };
        try {
            const cancel = this.owner.cancel;
            if (kind === 'disconnect') {
                this.device.disconnect_async(cancel, finish('disconnect_finish'));
            } else if (kind === 'forget') {
                profile.delete_async(cancel, finish('delete_finish'));
            } else if (kind === 'auto') {
                // Change a clone, never the live profile. Keep its existing
                // secrets in NetworkManager and reject concurrent edits.
                const clone = NM.SimpleConnection.new_clone(profile);
                const setting = clone.get_setting_connection();
                setting.autoconnect = !setting.get_autoconnect();
                const revision = profile.get_version_id();
                const args = revision ? {'version-id': new GLib.Variant('t', revision)} : {};
                profile.update2(clone.to_dbus(NM.ConnectionSerializationFlags.NO_SECRETS),
                    NM.SettingsUpdate2Flags.TO_DISK, new GLib.Variant('a{sv}', args),
                    cancel, finish('update2_finish'));
            }
        } catch (e) { complete(e); }
    }

    // Called only from the reveal button. Request this profile's personal
    // Wi-Fi key through NetworkManager, with its normal permission checks.
    reveal(net, cancel, done) {
        const field = passwordField(net.connection);
        if (!field || !this.valid(net)) return done(null);
        const setting = NM.SETTING_WIRELESS_SECURITY_SETTING_NAME;
        const receive = (profile, result) => {
            if (cancel.is_cancelled() || this.owner.dead) return;
            let value = null;
            try {
                const data = profile.get_secrets_finish(result).deep_unpack();
                if (this.valid(net)) value = data[setting]?.[field]?.deep_unpack();
            } catch (_) { /* Denied or not stored. Do not log secret data. */ }
            done(value || null);
        };
        try { net.connection.get_secrets_async(setting, cancel, receive); }
        catch (_) { done(null); }
    }

    // Subscribe to the visible signal meters only. Coalesce scan bursts.
    watchPoints() {
        clear(this.points);
        if (!this.enabled) return;
        const points = this.page === 'wifi' ? this.device.get_access_points() :
            this.page === 'home' || this.owner.panelWifi ? [this.device.get_active_access_point()] : [];
        for (const ap of points) {
            if (!ap) continue;
            this.points.push([ap, ap.connect('notify::ssid', () => this.queueUpdate())]);
            this.points.push([ap, ap.connect('notify::strength', () => {
                if (this.page === 'wifi' && this.unit === 'dbm' && ap === this.device.get_active_access_point())
                    this.loadRadio(true);
                this.queueUpdate();
            })]);
        }
    }

    queueUpdate(pointsChanged = false) {
        if (!this.page) {
            if (this.owner.panelWifi) {
                if (pointsChanged) this.watchPoints();
                this.owner.change('panel');
            }
            return;
        }
        if (pointsChanged) this.pointsChanged = true;
        if (this.updateTimer) return;
        this.updateTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this.updateTimer = 0;
            if (this.pointsChanged) this.watchPoints();
            this.pointsChanged = false;
            this.changed();
            return GLib.SOURCE_REMOVE;
        });
    }

    show(page) {
        if (page !== 'wifi' || !this.enabled) this.report(null);
        this.radioCancel?.cancel();
        this.radioCancel = this.apRadio = this.linkRadio = null;
        this.order.clear();
        this.page = page === 'wifi' || page === 'home' ? page : null;
        this.pointsChanged = false;
        this.watchPoints();
        this.stopScan();
        this.scanFailed = false;
        if (this.updateTimer) GLib.source_remove(this.updateTimer);
        if (this.rescan) GLib.source_remove(this.rescan);
        this.updateTimer = this.rescan = 0;
        if (page !== 'wifi' || !this.enabled) return;
        this.loadRadio();
        this.scan();
        this.rescan = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
            this.scan();
            return GLib.SOURCE_CONTINUE;
        });
    }

    stopScan() {
        if (this.scanning) GLib.source_remove(this.scanning);
        this.scanning = 0;
    }

    scan(manual = false) {
        if (!this.enabled || this.scanning || this.busy || this.page !== 'wifi') return;
        const finish = () => {
            if (this.scanning !== timer) return;
            this.stopScan();
            // The scan may be rate limited. Leave the previous results usable.
            this.scanFailed = manual;
            this.changed();
        };
        const timer = this.scanning = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 12, () => {
            finish();
            return GLib.SOURCE_REMOVE;
        });
        this.scanFailed = false;
        this.changed();
        this.device.request_scan_async(this.owner.cancel, (device, result) => {
            if (this.owner.dead || this.scanning !== timer) return;
            try { device.request_scan_finish(result); }
            catch (_) { finish(); }
            // Acceptance is not completion. Wait for the last-scan property.
        });
    }

    activate(net) {
        if (this.busy || net.active || net.settings || !this.enabled || this.device !== net.device) return;
        const path = net.ap.get_path();
        if (this.device.get_access_point_by_path(path) !== net.ap || networkKey(net.ap) !== net.key) {
            this.scan(true);
            return;
        }
        this.clearError();
        this.report(null);
        const request = this.attempt = {key: net.key};
        const method = net.connection ? 'activate_connection' : 'add_and_activate_connection';
        this.changed();
        try {
            const profile = net.connection || newProfile(this.nm, net);
            this.nm[method + '_async'](profile, this.device, path, this.owner.cancel, (client, result) => {
                if (this.owner.dead || this.attempt !== request) return;
                try {
                    const active = client[method + '_finish'](result);
                    const update = (_active, state, reason) => {
                        if (state === A.ACTIVATED) {
                            this.finishAttempt();
                            this.report('Connection successful');
                            this.loadRadio();
                        }
                        if (state === A.DEACTIVATED) {
                            const r = NM.ActiveConnectionStateReason;
                            this.finishAttempt(reason === r.NO_SECRETS ? 'missing' :
                                reason === r.LOGIN_FAILED ? 'auth' : 'failed');
                        }
                    };
                    request.active = active;
                    request.signal = active.connect('state-changed', update);
                    update(active, active.state);
                } catch (e) { this.finishAttempt('failed', e); }
            });
        } catch (e) { this.finishAttempt('failed', e); }
    }

    clearError() {
        if (this.errorTimer) GLib.source_remove(this.errorTimer);
        this.errorTimer = 0;
        this.error = null;
    }

    finishAttempt(error, exception) {
        const request = this.attempt;
        if (request?.signal) GObject.signal_handler_disconnect(request.active, request.signal);
        this.attempt = null;
        this.clearError();
        if (error) {
            this.error = error;
            this.errorTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 12, () => {
                this.clearError();
                this.changed();
                return GLib.SOURCE_REMOVE;
            });
            if (exception) this.owner.failure(exception, 'Connection failed');
        }
        if (!this.owner.dead && (request || error)) this.changed();
    }

    destroy() {
        this.show(null);
        this.finishAttempt();
        clear(this.links);
    }
};
