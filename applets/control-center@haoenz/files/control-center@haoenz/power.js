// SPDX-License-Identifier: GPL-3.0-or-later
const {Gio, GLib} = imports.gi;
const UP = 'org.freedesktop.UPower';
const ROOT = '/org/freedesktop/UPower';
const DEVICE = UP + '.Device';
const DISPLAY = ROOT + '/devices/DisplayDevice';
const POWER = 'org.cinnamon.SettingsDaemon.Power';
const PATH = '/org/cinnamon/SettingsDaemon/Power';
const PROPS = 'org.freedesktop.DBus.Properties';

function battery(p) {
    const get = k => p[k]?.deep_unpack();
    if (get('IsPresent') === false || get('Type') === 1) return null;
    const state = get('State');
    const full = get('EnergyFull'), design = get('EnergyFullDesign'), rate = get('EnergyRate');
    const capacity = get('Capacity') || (design > 0 ? full * 100 / design : 0);
    const percentage = get('Percentage');
    const seconds = state === 1 ? get('TimeToFull') : state === 2 ? get('TimeToEmpty') : 0;
    return {
        level: Number.isFinite(percentage) && percentage >= 0 ? Math.round(percentage) : null,
        state, seconds: seconds > 0 ? seconds : 0, full, design, energy: get('Energy'), rate,
        health: capacity > 0 ? Math.min(100, Math.round(capacity)) : null,
        cycles: get('ChargeCycles'), type: get('Type'), main: !!get('PowerSupply'),
        name: get('Model') || '', low: get('WarningLevel') >= 3,
        coarse: get('BatteryLevel')
    };
}

function duration(seconds, _) {
    if (!(seconds > 0)) return '';
    const minutes = Math.max(1, Math.round(seconds / 60));
    const h = Math.floor(minutes / 60);
    return [h ? h + ' ' + _('h') : '', minutes % 60 ? (minutes % 60) + ' ' + _('min') : '']
        .filter(Boolean).join(' ');
}

function status(b, _) {
    const state = ['', _('Charging'), _('Discharging'), _('Fully discharged'), _('Charged'),
        _('Charging paused'), _('Pending discharge')][b.state];
    const time = duration(b.seconds, _);
    if (time && b.state === 1) return _('%s until full').replace('%s', time);
    if (time && b.state === 2) return _('%s remaining').replace('%s', time);
    return state || '';
}

function summary(b, _) {
    return [b.level == null ? '' : b.level + '%', status(b, _)].filter(Boolean).join(' · ') || _('Battery');
}

function icon(b) {
    if (!b || b.level === null) return 'ac-adapter';
    const level = b.level >= 90 ? 'full' : b.level >= 40 ? 'good' : b.level >= 15 ? 'low' : 'caution';
    return 'battery-' + level + (b.state === 1 ? '-charging' : '');
}

var Power = class Power {
    constructor(owner) {
        this.owner = owner;
        this.devices = [];
        this.keyboard = null;
        this.settings = new Gio.Settings({schema_id: 'org.cinnamon.settings-daemon.plugins.power'});
        owner.watch(this.settings, 'changed::ambient-enabled', () => owner.change('brightness'));
        this.signal = Gio.DBus.system.signal_subscribe(UP, PROPS, 'PropertiesChanged', DISPLAY, DEVICE,
            Gio.DBusSignalFlags.NONE, () => this.display());
        this.supplySignal = Gio.DBus.system.signal_subscribe(UP, PROPS, 'PropertiesChanged', ROOT, UP,
            Gio.DBusSignalFlags.NONE, () => this.supply());
    }

    supply() {
        // A plugged-in laptop may pause charging or briefly discharge under load.
        this.owner.read('onBattery', 'system', UP, ROOT, PROPS, 'Get',
            new GLib.Variant('(ss)', [UP, 'OnBattery']), value => value.unpack());
    }

    display() {
        this.owner.read('battery', 'system', UP, DISPLAY, PROPS, 'GetAll',
            new GLib.Variant('(s)', [DEVICE]), battery);
    }

    refresh(page) {
        this.display();
        this.supply();
        if (page === 'power') this.batteries();
        if (page !== 'brightness') return;
        this.owner.call('session', POWER, PATH, PROPS, 'Get', new GLib.Variant('(ss)',
            [POWER + '.Screen', 'AmbientLightSupported']), v => this.update('ambient', v.unpack()),
            () => this.update('ambient', false));
        if (this.sending) return;
        const token = this.keyboardRead = {};
        const read = n => {
            if (this.keyboardRead === token) this.update('keyboard', n >= 0 && n <= 100 ? n : null);
        };
        this.owner.call('session', POWER, PATH, POWER + '.Keyboard', 'GetPercentage', null, read, () => read(-1));
    }

    update(key, value) {
        if (this[key] === value) return;
        this[key] = value;
        this.owner.change('brightness');
    }

    setKeyboard(level) {
        if (this.keyboard === null) return;
        this.keyboardRead = null;
        this.keyboard = Math.max(0, Math.min(100, Math.round(level)));
        if (this.sending) return;
        const send = () => {
            const n = this.keyboard;
            this.sending = true;
            this.owner.call('session', POWER, PATH, POWER + '.Keyboard', 'SetPercentage',
                new GLib.Variant('(u)', [n]), actual => {
                    this.sending = false;
                    if (this.keyboard !== n) send();
                    else this.update('keyboard', actual);
                }, e => { this.sending = false; this.owner.failure(e); this.refresh('brightness'); });
        };
        send();
    }

    batteries() {
        if (this.loading) return;
        this.loading = true;
        const finish = list => {
            this.loading = false;
            if (JSON.stringify(this.devices) === JSON.stringify(list)) return;
            this.devices = list;
            this.owner.change('power');
        };
        this.owner.call('system', UP, ROOT, UP, 'EnumerateDevices', null, paths => {
            const devices = [];
            let remaining = paths.length;
            if (!remaining) return finish([]);
            paths.forEach((path, i) => {
                const receive = p => {
                    const b = p && battery(p);
                    if (b) devices[i] = b;
                    if (!--remaining) finish(devices.filter(Boolean).sort((a, b) => Number(b.main) - Number(a.main)));
                };
                this.owner.call('system', UP, path, PROPS, 'GetAll',
                    new GLib.Variant('(s)', [DEVICE]), receive, () => receive(null));
            });
        }, () => finish([]));
    }

    destroy() {
        Gio.DBus.system.signal_unsubscribe(this.signal);
        Gio.DBus.system.signal_unsubscribe(this.supplySignal);
    }
};
