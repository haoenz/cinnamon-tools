// SPDX-License-Identifier: GPL-3.0-or-later
const {GLib, GObject, NM} = imports.gi;
const D = NM.DeviceType;
const S = NM.DeviceState;
const NM_BUS = 'org.freedesktop.NetworkManager';

function kind(device) {
    if (!device.get_managed() || !device.is_real()) return null;
    switch (device.get_device_type()) {
        case D.ETHERNET:
            // A veth endpoint can be reported as Ethernet on older NM releases.
            if (device.is_software() || ['veth', 'bridge', 'tun', 'tap', 'dummy'].includes(device.get_driver()) ||
                /^(veth|docker\d|virbr|br-|tun\d|tap\d)/.test(device.get_iface())) return null;
            return 'wired';
        case D.MODEM: return 'mobile';
        case D.BT: return 'pan';
        case D.WIFI: return 'wifi';
        default: return null;
    }
}

function tunnel(type) {
    return type === 'vpn' || type === 'wireguard';
}

function traffic(nm, devices) {
    if (nm.nm_running === false) return 'offline';
    if (!nm.networking_enabled) return 'disabled';
    const primary = nm.get_primary_connection();
    const active = devices.filter(d => d.state === S.ACTIVATED);
    const routed = active.find(d => d.get_active_connection() === primary) ||
        active.find(d => d.get_active_connection()?.get_default() || d.get_active_connection()?.get_default6());
    if (routed) return kind(routed);
    if (active.length) return kind(active[0]);
    // Local bridges and tunnels can outlive the connection underneath them.
    const type = primary?.get_connection_type();
    if (!type || tunnel(type) || ['bridge', 'veth', 'tun', 'dummy', 'loopback'].includes(type)) return 'offline';
    return primary.state === NM.ActiveConnectionState.ACTIVATED ? 'other' : 'offline';
}

var Network = class Network {
    constructor(owner, nm) {
        this.owner = owner;
        this.nm = nm;
        this.links = [];
        this.pending = false;
        for (const signal of ['device-added', 'device-removed', 'connection-added', 'connection-removed',
            'notify::primary-connection', 'notify::active-connections', 'notify::networking-enabled', 'notify::nm-running',
            'notify::wwan-enabled', 'notify::wwan-hardware-enabled', 'notify::connectivity'])
            owner.watch(nm, signal, () => this.schedule());
        this.refresh();
    }

    schedule() {
        if (this.timer || this.owner.dead) return;
        this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            this.timer = 0;
            this.refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    clear() {
        for (const [obj, id] of this.links) GObject.signal_handler_disconnect(obj, id);
        this.links = [];
    }

    refresh() {
        this.clear();
        const watch = (obj, key) => this.links.push([obj, obj.connect('notify::' + key, () => this.schedule())]);
        for (const device of this.nm.get_devices()) {
            if (![D.ETHERNET, D.WIFI, D.MODEM, D.BT].includes(device.get_device_type())) continue;
            watch(device, 'managed');
            if (!kind(device)) continue;
            for (const prop of ['state', 'available-connections', 'ip4-config', 'ip6-config']) watch(device, prop);
            if (kind(device) === 'wired') {
                watch(device, 'carrier');
                watch(device, 'speed');
            }
        }
        for (const active of this.nm.get_active_connections()) watch(active, 'state');
        this.owner.change('network');
    }

    devices(page) {
        return this.nm.get_devices().filter(d => {
            const k = kind(d);
            return k && (!page || k === page || (page === 'mobile' && k === 'pan'));
        });
    }

    tunnels() {
        const active = this.nm.get_active_connections().filter(a => tunnel(a.get_connection_type()));
        const all = this.nm.get_connections().filter(p => tunnel(p.get_connection_type())).map(profile =>
            ({profile, active: active.find(a => a.get_uuid() === profile.get_uuid())}));
        for (const a of active)
            if (!all.some(t => t.active === a)) all.push({active: a, profile: null});
        return all;
    }

    visible(key, hidden = []) {
        if (hidden.includes(key)) return false;
        if (key === 'vpn') return !!this.tunnels().length;
        if (key === 'wired') return this.devices(key).some(d => d.get_carrier() || d.get_active_connection());
        return this.devices(key).length > 0;
    }

    get route() { return traffic(this.nm, this.devices()); }
    get limited() {
        return [NM.ConnectivityState.PORTAL, NM.ConnectivityState.LIMITED, NM.ConnectivityState.NONE]
            .includes(this.nm.get_connectivity());
    }

    status(_) {
        if (this.nm.nm_running === false) return _('Unavailable');
        if (this.pending) return _('Applying…');
        const route = this.route;
        if (route === 'disabled') return _('Networking disabled');
        if (route === 'offline') return _('Not connected');
        const label = {wifi: _('Wi-Fi'), wired: _('Ethernet'), pan: _('Bluetooth network'),
            mobile: _('Mobile broadband'), other: _('Network')}[route];
        return label + (this.limited ? ' · ' + _('Limited connectivity') : '') +
            (this.tunnels().some(t => t.active) ? ' · VPN' : '');
    }

    // Only act on the exact device, profile or connection selected by the user.
    run(start) {
        if (this.pending || this.owner.dead || this.nm.nm_running === false) return;
        this.pending = true;
        this.owner.change('network');
        const finish = error => {
            if (this.owner.dead) return;
            this.pending = false;
            if (error) this.owner.failure(error, 'Network change failed. Check Network settings.');
            this.schedule();
        };
        try { start(finish); } catch (e) { finish(e); }
    }

    setEnabled(on) {
        if (on === this.nm.networking_enabled) return;
        this.run(done => this.owner.call('system', NM_BUS, '/org/freedesktop/NetworkManager', NM_BUS,
            'Enable', new GLib.Variant('(b)', [on]), () => done(), done));
    }

    setMobile(on) {
        if (!this.nm.networking_enabled || !this.nm.wwan_hardware_enabled) return;
        this.run(done => this.owner.setProperty(NM_BUS, '/org/freedesktop/NetworkManager', NM_BUS,
            'WwanEnabled', on, () => done(), done));
    }

    activate(profile, device = null) {
        const nm = this.nm;
        if (!nm.networking_enabled || (device && !this.devices().includes(device))) return;
        if (device && kind(device) === 'wired' && !device.get_carrier()) return;
        if (device && kind(device) === 'mobile' && !(nm.wwan_hardware_enabled && nm.wwan_enabled)) return;
        if (profile) {
            if (!nm.get_connections().includes(profile)) return;
            if (device ? !device.get_available_connections().includes(profile) :
                !tunnel(profile.get_connection_type())) return;
        } else if (!device || kind(device) !== 'wired') return;
        this.run(done => {
            const op = profile ? 'activate_connection' : 'add_and_activate_connection';
            nm[op + '_async'](profile, device, null, this.owner.cancel, (client, res) => {
                try { client[op + '_finish'](res); done(); } catch (e) { done(e); }
            });
        });
    }

    disconnect(active, device = null) {
        if (!active || !this.nm.get_active_connections().includes(active)) return;
        if (device ? !this.devices().includes(device) || device.get_active_connection() !== active :
            !tunnel(active.get_connection_type())) return;
        this.run(done => {
            const cb = (source, result) => {
                try {
                    if (device) source.disconnect_finish(result);
                    else source.deactivate_connection_finish(result);
                    done();
                } catch (e) { done(e); }
            };
            if (device) device.disconnect_async(this.owner.cancel, cb);
            else this.nm.deactivate_connection_async(active, this.owner.cancel, cb);
        });
    }

    destroy() {
        if (this.timer) GLib.source_remove(this.timer);
        this.clear();
    }
};
