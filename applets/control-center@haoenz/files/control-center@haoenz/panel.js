// SPDX-License-Identifier: GPL-3.0-or-later
const {St} = imports.gi;
const Main = imports.ui.main;
const Power = imports.ui.extension.getCurrentExtension().imports.power;

function routeIcon(route, wireless) {
    if (route === 'wifi') return wireless?.icon || 'network-wireless-signal-good';
    if (route === 'wired' || route === 'other') return 'network-wired';
    if (route === 'mobile') return 'network-cellular-connected';
    if (route === 'pan') return 'network-transmit-receive';
    return 'network-offline';
}

// A hidden native applet is still running. Temporarily transfer its accelerator
// and return it when that applet becomes visible or Control Center unloads.
var Shortcuts = class Shortcuts {
    constructor(owner) {
        this.owner = owner;
        this.borrowed = new Map();
        this.bindings = new Map();
    }

    bind(name, accel, page) {
        if (this.bindings.get(name) === accel) return;
        const keys = Main.keybindingManager;
        const id = 'control-center-' + name;
        if (accel) keys.addXletHotKey(this.owner, id, accel, () => this.owner.openPage(page));
        else keys.removeXletHotKey(this.owner, id);
        this.bindings.set(name, accel);
    }

    sync() {
        const {tray, settings} = this.owner;
        const open = settings.getValue('keyOpen');
        this.bind('open', open, null);
        for (const [name, key, page] of [['sound', 'keySound', 'volume'], ['network', 'keyNetwork', 'network']]) {
            const instances = tray.instances(name);
            const native = instances[0];
            const wanted = settings.getValue(key);
            const clash = native && wanted && native.keyOpen?.split('::').includes(wanted);
            const take = clash && tray.replaced.has(native) && typeof native._setKeybinding === 'function';
            const previous = this.borrowed.get(name);
            if (previous && (!take || previous !== native)) {
                this.bind(name, '', page);
                if (instances.includes(previous)) previous._setKeybinding();
                this.borrowed.delete(name);
            }
            if (take && !this.borrowed.has(name)) {
                Main.keybindingManager.removeXletHotKey(native, name + '-open');
                this.borrowed.set(name, native);
            }
            this.bind(name, (clash && !take) || wanted === open ? '' : wanted, page);
        }
    }

    destroy() {
        for (const name of this.bindings.keys())
            Main.keybindingManager.removeXletHotKey(this.owner, 'control-center-' + name);
        for (const [name, native] of this.borrowed)
            if (this.owner.tray.instances(name).includes(native)) native._setKeybinding();
        this.borrowed.clear();
    }
};

// A managed component always has an entry inside Control Center. Its panel
// shortcut is optional and follows the live state of that component.
function panelEntries(c, managed, _) {
    const entries = [];
    const net = c.network;
    if (managed.has('network') && net) {
        const route = net.route;
        if (route !== 'offline' && route !== 'disabled')
            entries.push({page: 'network', icon: routeIcon(route, c.wireless), hint: net.status(_), warn: net.limited});
    }
    if (managed.has('bluetooth') && c.bluetooth?.enabled)
        entries.push({page: 'bluetooth', icon: 'bluetooth', hint: _('Bluetooth') + ' · ' + _('On')});
    if (managed.has('sound') && c.stream(false)?.is_muted)
        entries.push({page: 'volume', icon: 'audio-volume-muted', hint: _('Sound') + ' · ' + _('Muted')});
    const input = managed.has('microphone') && c.stream(true);
    if (input) {
        const muted = input.is_muted;
        const recording = c.mixer.get_source_outputs().some(s => !s.is_event_stream && !s.is_muted);
        if (muted || recording) entries.push({page: 'microphone',
            icon: muted ? 'microphone-sensitivity-muted' : 'audio-input-microphone',
            hint: _('Microphone') + ' · ' + (muted ? _('Muted') : _('In use')), warn: recording && !muted});
    }
    const b = c.battery;
    if (managed.has('power') && c.onBattery)
        entries.push({page: 'power', icon: b ? Power.icon(b) : 'battery', hint: b ? Power.summary(b, _) : _('Battery'),
            warn: b && (b.low || (b.level != null && b.level <= 15))});
    return entries;
}

var Indicators = class Indicators {
    constructor(owner) {
        this.owner = owner;
        this.box = new St.BoxLayout({style_class: 'ctc-panel-icons', visible: false});
        // Grow towards the inside of the panel without replacing the home button.
        owner.actor.insert_child_at_index(this.box, 0);
        this.buttons = new Map();
        this.links = [];
    }

    clear() {
        for (const [stream, id] of this.links) stream.disconnect(id);
        this.links = [];
    }

    follow(output, input) {
        if (this.output === output && this.input === input) return;
        this.clear();
        this.output = output;
        this.input = input;
        for (const stream of [output, input]) {
            if (stream) this.links.push([stream, stream.connect('notify::is-muted', () => this.owner.changed('panel'))]);
        }
    }

    makeButton(page, index) {
        const b = new St.Button({style_class: 'ctc-panel-shortcut', can_focus: true,
            track_hover: true, button_mask: St.ButtonMask.ONE});
        b.set_child(new St.Icon({icon_type: St.IconType.SYMBOLIC}));
        b.connect('clicked', () => this.owner.openPage(page));
        this.buttons.set(page, b);
        this.box.insert_child_at_index(b, index);
        return b;
    }

    sync() {
        const a = this.owner, c = a.controls, managed = a.tray.managed;
        this.follow(c.stream(false), c.stream(true));
        const entries = panelEntries(c, managed, a.tr);
        const wifi = entries.some(e => e.page === 'network') && c.network.route === 'wifi';
        if (wifi !== c.panelWifi) {
            c.panelWifi = wifi;
            c.wireless?.watchPoints();
        }
        this.box.vertical = !!a.actor.vertical;
        const size = Math.max(14, Math.min(22, Math.round(a._panelHeight / global.ui_scale * 0.56)));
        const warnings = a.settings.getValue('panelWarnings');
        for (const [page, button] of this.buttons) {
            if (entries.some(e => e.page === page)) continue;
            this.buttons.delete(page);
            button.destroy();
        }
        // Update in place so a signal-strength change cannot interrupt a click.
        entries.forEach(({page, icon, hint, warn}, i) => {
            const button = this.buttons.get(page) || this.makeButton(page, i);
            button.accessible_name = hint;
            const glyph = button.get_child();
            glyph.icon_name = icon + '-symbolic';
            glyph.icon_size = size;
            glyph.style_class = warnings && warn ? 'ctc-panel-warning' : '';
        });
        this.box.visible = entries.length > 0;
        a.set_applet_tooltip([a.tr('Control Center'), ...entries.map(e => e.hint)].join('\n'));
    }

    destroy() {
        this.clear();
        this.buttons.clear();
        this.box.destroy();
    }
};
