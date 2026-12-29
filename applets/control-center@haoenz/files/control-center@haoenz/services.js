// SPDX-License-Identifier: GPL-3.0-or-later
const {Cvc, Gio, GLib, NM, Pango} = imports.gi;
const {core: Core, wifi: Wifi, power: Power, network: Network, media: Media} = imports.ui.extension.getCurrentExtension().imports;
const PROPS = 'org.freedesktop.DBus.Properties';
const POWER = 'org.cinnamon.SettingsDaemon.Power';
const POWER_PATH = '/org/cinnamon/SettingsDaemon/Power';
const SCREEN = POWER + '.Screen';
const BLUEZ = 'org.bluez';
const OBJECTS = 'org.freedesktop.DBus.ObjectManager';
const BLUEMAN = 'org.blueman.Applet';
const BLUEMAN_PATH = '/org/blueman/Applet';
const ADAPTER = 'org.bluez.Adapter1';
const DEVICE = 'org.bluez.Device1';
const PROFILES = 'org.freedesktop.UPower.PowerProfiles';

function unpack(props, key) {
    return props?.[key]?.deep_unpack();
}

// Blueman addresses a root action by ID, then each child by its original
// zero-based index. Keep these paths intact when grouping the visible rows.
function bluetoothGroups(items) {
    const groups = [];
    let group = [];
    function append(props, path, sensitive) {
        let text = unpack(props, 'text');
        if (!text) {
            if (group.length) groups.push(group);
            group = [];
            return;
        }
        if (unpack(props, 'markup')) {
            try { text = Pango.parse_markup(text, -1, '\0')[2]; }
            catch (_) { /* Show malformed plugin labels as plain text. */ }
        }
        const children = unpack(props, 'submenu') || [];
        const enabled = sensitive && unpack(props, 'sensitive') !== false;
        group.push({text: Core.menuLabel(text), icon: unpack(props, 'icon_name') || 'bluetooth-symbolic',
            path, enabled, heading: children.length > 0, nested: path.length > 1});
        children.forEach((child, index) => append(child, [...path, index], enabled));
    }
    for (const item of items) append(item, [unpack(item, 'id')], true);
    if (group.length) groups.push(group);
    return groups;
}

// No main-loop blocking or shell calls when reading the desktop services.
var Controls = class Controls {
    constructor(change, failure) {
        this.change = change;
        this.failure = failure;
        this.cancel = new Gio.Cancellable();
        this.pending = new Map();
        this.links = [];
        this.devices = {input: new Map(), output: new Map()};
        this.active = {};
        this.bluetooth = null;
        this.bluetoothRequest = null;
        this.watchAdapter();
        this.brightness = null;
        this.battery = null;
        this.profile = null;
        this.power = new Power.Power(this);
        // Shift + wheel must start at the actual level even while the popup is closed.
        this.screenSignal = Gio.DBus.session.signal_subscribe(POWER, SCREEN, 'Changed', POWER_PATH, null,
            Gio.DBusSignalFlags.NONE, () => this.readBrightness());
        this.media = new Media.Media(this);
        this.sound = new Gio.Settings({schema_id: 'org.cinnamon.desktop.sound'});
        this.watch(this.sound, 'changed::allow-amplified-volume', () => change('devices'));
        this.night = new Gio.Settings({schema_id: 'org.cinnamon.settings-daemon.plugins.color'});
        this.watch(this.night, 'changed', (_, key) => {
            if (key.startsWith('night-light-')) change('night');
        });
        this.mixer = new Cvc.MixerControl({name: 'Cinnamon Control Center'});
        this.norm = this.mixer.get_vol_max_norm();
        for (const type of ['input', 'output']) {
            this.watch(this.mixer, type + '-added', (m, id) => {
                this.devices[type].set(id, m['lookup_' + type + '_id'](id));
                change('devices');
            });
            this.watch(this.mixer, type + '-removed', (m, id) => {
                this.devices[type].delete(id);
                change('devices');
            });
            this.watch(this.mixer, 'active-' + type + '-update', (m, id) => {
                this.active[type] = id;
                change('devices');
            });
        }
        for (const signal of ['state-changed', 'stream-added', 'stream-removed'])
            this.watch(this.mixer, signal, () => change('devices'));
        this.mixer.open();

        NM.Client.new_async(this.cancel, (_, res) => {
            try {
                const nm = NM.Client.new_finish(res);
                if (this.dead) return;
                this.wireless = new Wifi.Wireless(this, nm);
                this.wireless.show(this.page);
                this.network = new Network.Network(this, nm);
                change('wifi');
            } catch (e) {
                if (!this.dead) {
                    global.logWarning('Control Center Wi-Fi: ' + e.message);
                    change('wifi');
                }
            }
        });
    }

    watch(obj, signal, cb) {
        this.links.push([obj, obj.connect(signal, cb)]);
    }

    destroy() {
        this.dead = true;
        this.watchBluetoothMenu(false);
        if (this.adapterWatch) Gio.bus_unwatch_name(this.adapterWatch);
        for (const id of this.adapterSignals || []) Gio.DBus.system.signal_unsubscribe(id);
        this.wireless?.destroy();
        this.network?.destroy();
        if (this.screenSignal) Gio.DBus.session.signal_unsubscribe(this.screenSignal);
        this.power?.destroy();
        this.media?.watch(false);
        this.cancel.cancel();
        for (const [obj, id] of this.links) obj.disconnect(id);
        if (this.later) GLib.source_remove(this.later);
        if (this.bluetoothTimer) GLib.source_remove(this.bluetoothTimer);
        this.mixer.close();
    }

    call(bus, name, path, iface, operation, args, done, fail) {
        const onError = e => { if (!this.dead) (fail || this.failure)(e); };
        try {
            Gio.DBus[bus].call(name, path, iface, operation, args, null,
                Gio.DBusCallFlags.NO_AUTO_START, 5500, this.cancel, (connection, result) => {
                    if (this.dead) return;
                    let reply;
                    try { reply = connection.call_finish(result).deep_unpack(); }
                    catch (e) { onError(e); return; }
                    done(...reply);
                });
        } catch (e) { onError(e); }
    }

    update(key, value) {
        if (JSON.stringify(this[key]) === JSON.stringify(value)) return;
        this[key] = value;
        this.change(key);
    }

    read(key, bus, name, path, iface, op, args, decode) {
        if (this.dead) return;
        // A signal can arrive during the previous read. Coalesce the burst into
        // one more request, including while the popup's refresh timer is stopped.
        if (this.pending.has(key)) {
            this.pending.set(key, true);
            return;
        }
        this.pending.set(key, false);
        const commit = value => {
            const again = this.pending.get(key);
            this.pending.delete(key);
            if (key === 'brightness' && (this.later || this.writing)) return;
            this.update(key, value);
            if (again) this.read(key, bus, name, path, iface, op, args, decode);
        };
        this.call(bus, name, path, iface, op, args, data => commit(decode(data)), () => commit(null));
    }

    readBrightness() {
        if (!this.dead && !this.writing && !this.later)
            this.read('brightness', 'session', POWER, POWER_PATH, SCREEN, 'GetPercentage', null, Core.percent);
    }

    refresh() {
        this.readBrightness();
        this.power.refresh(this.page);
        this.read('profile', 'system', PROFILES, '/org/freedesktop/UPower/PowerProfiles', PROPS,
            'GetAll', new GLib.Variant('(s)', [PROFILES]), p => ({
                active: unpack(p, 'ActiveProfile'),
                options: (unpack(p, 'Profiles') || []).map(v => unpack(v, 'Profile')).filter(Boolean)
            }));
        this.readBluetooth();
    }

    watchAdapter() {
        const refresh = () => this.readBluetooth();
        this.adapterWatch = Gio.bus_watch_name(Gio.BusType.SYSTEM, BLUEZ, Gio.BusNameWatcherFlags.NONE,
            refresh, refresh);
        const listen = (iface, signal, arg, filter) => Gio.DBus.system.signal_subscribe(BLUEZ, iface, signal,
            null, arg, Gio.DBusSignalFlags.NONE, (_bus, _sender, _path, _iface, _name, args) => {
                if (filter(args.deep_unpack())) refresh();
            });
        this.adapterSignals = [
            listen(PROPS, 'PropertiesChanged', ADAPTER, ([, props, invalid]) =>
                'Powered' in props || 'PowerState' in props || invalid.includes('Powered')),
            listen(OBJECTS, 'InterfacesAdded', null, ([, props]) => ADAPTER in props),
            listen(OBJECTS, 'InterfacesRemoved', null, ([, names]) => names.includes(ADAPTER))
        ];
    }

    readBluetooth() {
        this.read('bluetooth', 'system', BLUEZ, '/', OBJECTS,
            'GetManagedObjects', null, objects => {
                const adapters = Object.keys(objects).filter(k => objects[k][ADAPTER]);
                const path = adapters[0];
                if (!path) return null;
                const devices = [];
                for (const [id, obj] of Object.entries(objects)) {
                    const props = obj[DEVICE];
                    if (!props || unpack(props, 'Adapter') !== path) continue;
                    if (unpack(props, 'Paired') || unpack(props, 'Connected'))
                        devices.push({path: id, name: unpack(props, 'Alias') || unpack(props, 'Name'),
                            connected: unpack(props, 'Connected'),
                            battery: unpack(obj['org.bluez.Battery1'], 'Percentage')});
                }
                const adapter = objects[path][ADAPTER];
                return {path, enabled: unpack(adapter, 'Powered'), devices, single: adapters.length === 1,
                    blocked: unpack(adapter, 'PowerState') === 'off-blocked'};
            });
    }

    setProperty(name, path, iface, key, value, done = () => this.refresh(), fail) {
        const variant = new GLib.Variant(typeof value === 'boolean' ? 'b' : 's', value);
        this.call('system', name, path, PROPS, 'Set',
            new GLib.Variant('(ssv)', [iface, key, variant]), done, fail);
    }

    setProfile(profile) {
        this.setProperty(PROFILES, '/org/freedesktop/UPower/PowerProfiles', PROFILES, 'ActiveProfile', profile);
    }

    toggleBluetooth() {
        const bt = this.bluetooth;
        if (!bt || this.bluetoothRequest) return;
        const enabled = !bt.enabled;
        this.bluetoothRequest = {path: bt.path, enabled};
        this.change('bluetooth');
        const verify = () => this.verifyBluetooth();
        const fail = error => this.finishBluetooth(error, bt.blocked);
        const direct = () => this.setProperty(BLUEZ, bt.path, ADAPTER, 'Powered', enabled, verify, fail);

        // Blueman coordinates rfkill and BlueZ. Its switch affects every
        // adapter, so retain per-adapter control on multi-adapter systems.
        if (!bt.single) return direct();
        this.call('session', BLUEMAN, BLUEMAN_PATH, BLUEMAN, 'SetBluetoothStatus',
            new GLib.Variant('(b)', [enabled]), verify, error => {
                const dbus = Gio.DBusError;
                if ([dbus.SERVICE_UNKNOWN, dbus.NAME_HAS_NO_OWNER, dbus.UNKNOWN_METHOD,
                    dbus.UNKNOWN_INTERFACE, dbus.UNKNOWN_OBJECT].some(code => error.matches?.(dbus, code)))
                    direct();
                else fail(error);
            });
    }

    // SetBluetoothStatus acknowledges the request before the radio changes.
    // Check Powered, including when the user has already closed the popup.
    verifyBluetooth(attempt = 0) {
        const {path, enabled} = this.bluetoothRequest;
        this.call('system', BLUEZ, path, PROPS, 'GetAll', new GLib.Variant('(s)', [ADAPTER]), props => {
            const blocked = unpack(props, 'PowerState') === 'off-blocked';
            if (unpack(props, 'Powered') === enabled) return this.finishBluetooth(null, blocked);
            if (attempt >= 5) return this.finishBluetooth(new Error('Bluetooth power change timed out'), blocked);
            this.bluetoothTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180 * (2 ** attempt), () => {
                this.bluetoothTimer = 0;
                this.verifyBluetooth(attempt + 1);
                return GLib.SOURCE_REMOVE;
            });
        }, error => this.finishBluetooth(error));
    }

    finishBluetooth(error, blocked) {
        const {path, enabled} = this.bluetoothRequest;
        if (!error && this.bluetooth?.path === path)
            this.bluetooth = {...this.bluetooth, enabled, blocked};
        this.bluetoothRequest = null;
        this.change('bluetooth');
        this.refresh();
        if (error) this.failure(error, blocked ?
            'Bluetooth is blocked. Check airplane mode and the wireless switch.' :
            'Could not switch Bluetooth. Check Bluetooth settings.');
    }

    watchBluetoothMenu(open) {
        if (!!this.bluetoothWatch === open) return;
        const reset = () => {
            if (this.menuSignal) Gio.DBus.session.signal_unsubscribe(this.menuSignal);
            this.menuSignal = 0;
            this.menuOwner = null;
            this.bluetoothMenu = null;
        };
        if (!open) {
            Gio.bus_unwatch_name(this.bluetoothWatch);
            this.bluetoothWatch = 0;
            reset();
            return;
        }
        // Activate Blueman on entry only. If unavailable, keep the BlueZ fallback.
        this.bluetoothWatch = Gio.bus_watch_name(Gio.BusType.SESSION, BLUEMAN, Gio.BusNameWatcherFlags.AUTO_START,
            (bus, _name, owner) => {
                reset();
                this.menuOwner = owner;
                let updated = false;
                const render = items => {
                    if (this.menuSignal !== signal) return;
                    this.bluetoothMenu = bluetoothGroups(items);
                    this.change('bluetooth');
                };
                const signal = this.menuSignal = bus.signal_subscribe(owner, BLUEMAN, 'MenuChanged',
                    BLUEMAN_PATH, null, Gio.DBusSignalFlags.NONE, (_bus, _sender, _path, _iface, _signal, args) => {
                        updated = true;
                        render(args.deep_unpack()[0]);
                    });
                this.call('session', owner, BLUEMAN_PATH, BLUEMAN, 'GetMenu', null,
                    items => { if (!updated) render(items); }, () => { if (!updated) render([]); });
            }, () => {
                reset();
                this.change('bluetooth');
            });
    }

    activateBluetoothItem(item) {
        if (!item.enabled || item.heading || !this.bluetoothMenu?.some(group => group.includes(item))) return false;
        this.call('session', this.menuOwner, BLUEMAN_PATH, BLUEMAN, 'ActivateMenuItem',
            new GLib.Variant('(ai)', [item.path]), () => this.refresh());
        return true;
    }

    connectBluetooth(device) {
        this.call('system', BLUEZ, device.path, DEVICE,
            device.connected ? 'Disconnect' : 'Connect', null, () => this.refresh());
    }

    // Coalesce slider updates and serialize writes so that the last position wins.
    setBrightness(value) {
        this.brightness = Math.max(1, Core.percent(value));
        this.desired = this.brightness;
        if (this.later || this.writing) return;
        this.later = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            this.later = 0;
            this.writeBrightness();
            return GLib.SOURCE_REMOVE;
        });
    }

    writeBrightness() {
        const level = this.desired;
        this.writing = true;
        this.call('session', POWER, POWER_PATH, SCREEN, 'SetPercentage',
            new GLib.Variant('(u)', [level]), actual => {
                this.writing = false;
                if (this.desired !== level) this.writeBrightness();
                else this.update('brightness', Core.percent(actual));
            }, e => {
                this.writing = false;
                this.failure(e);
                this.refresh();
            });
    }

    stream(input) {
        if (this.mixer.get_state() !== Cvc.MixerControlState.READY) return null;
        if (input) return this.mixer.get_default_source();
        const sink = this.mixer.get_default_sink();
        if (sink) return sink;
        const sinks = this.mixer.get_sinks();
        return sinks.length === 1 ? sinks[0] : null;
    }

    volume(stream) {
        return Math.round(100 * stream.volume / this.norm);
    }

    get volumeLimit() {
        return this.sound.get_boolean('allow-amplified-volume') ? 150 : 100;
    }

    setVolume(stream, value) {
        if (!stream) return;
        stream.volume = Math.round(this.norm * Math.max(0, Math.min(this.volumeLimit, value)) / 100);
        stream.push_volume();
        if (stream.is_muted && value > 0) stream.change_is_muted(false);
    }

    mute(stream) {
        if (stream) stream.change_is_muted(!stream.is_muted);
    }

    wifi() {
        return this.wireless?.device;
    }

    watchPage(page) {
        this.page = page;
        if (page === 'power' || page === 'brightness') this.power.refresh(page);
        this.media.watch(['home', 'media', 'volume'].includes(page));
        this.wireless?.show(page);
    }
};
