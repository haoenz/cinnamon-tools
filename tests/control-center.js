// SPDX-License-Identifier: GPL-3.0-or-later
const {GLib} = imports.gi;
const dir = 'applets/control-center@haoenz/files/control-center@haoenz';
imports.searchPath.unshift(dir);
const core = imports.core;
const source = file => imports.byteArray.toString(GLib.file_get_contents(dir + '/' + file)[1]);
const schema = JSON.parse(source('settings-schema.json'));

function check(ok, message) {
    if (!ok) throw new Error(message);
    print('OK  ' + message);
}

function equal(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

const prefs = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, v.default]));
check(prefs.wifiSignalUnit === 'percent' && equal(Object.values(schema.wifiSignalUnit.options), ['percent', 'dbm']),
    'Offer Wi-Fi strength in dBm while keeping percentages as the default');
check(equal(core.rows(prefs.layout, prefs.hidden), [
    ['wifi', 'bluetooth'], ['night', 'profile'], ['media'], ['volume'], ['brightness'], ['wired'], ['vpn'], ['mobile'], ['displays'], ['tray']
]), 'Control Center defaults and tile pairing');
check(equal(core.rows(['wifi', 'volume', 'night', 'night', 'old'], ['bluetooth', 'profile', 'microphone']),
    [['wifi'], ['media'], ['volume'], ['night'], ['brightness'], ['wired'], ['vpn'], ['mobile'], ['displays'], ['tray']]), 'Handle stale layout keys and respect full rows');
check(equal(core.moduleOrder(['volume', 'tray', 'wifi']).slice(0, 8), ['media', 'volume', 'wired', 'vpn', 'mobile', 'displays', 'tray', 'wifi']),
    'Insert displays before the tray in existing layouts without changing other modules');
check(equal(core.rows([], core.MODULES), []) &&
    equal(core.toggle(core.toggle([], 'wifi'), 'wifi'), []), 'All modules may be hidden and restored');
check(equal(core.move(prefs.layout, 'wifi', -1), prefs.layout) &&
    core.move(prefs.layout, 'wifi', 1)[1] === 'wifi' && prefs.layout[0] === 'wifi', 'Move without mutating preferences');
check(equal(core.moveTray(['mail', 'chat', 'music'], ['mail', 'music', 'web'], 'music', -1),
    ['music', 'chat', 'mail', 'web']), 'Keep positions of inactive tray apps');
check(core.percent(-1) === 0 && core.percent(120) === 100 && core.percent(41.9) === 42,
    'Round and clamp slider percentages');

let listeners = 0;
class Actor {
    constructor(visible = true) { this.visible = visible; }
    connect() { return ++listeners; }
    disconnect() { listeners--; }
    hide() { this.visible = false; }
    show() { this.visible = true; }
    is_finalized() { return false; }
}

function item(name) {
    const proxy = Object.assign(new Actor(), {name});
    return {proxy, actor: new Actor()};
}

const host = {panel: 1, manager_container: new Actor(),
    statusIcons: {mail: item('Mail'), chat: item('org.x.StatusIcon.WeChat-Work'), player: item('Player')}};
const {mail, chat, player} = host.statusIcons;
const sound = {panel: 1, actor: new Actor()};
const powerButton = {panel: 1, actor: new Actor()};
const networkButton = {panel: 1, actor: new Actor()};
const other = {panel: 2, actor: new Actor()};
const system = new Actor();
let editing = false;
system.get_boolean = () => editing;
const replacements = [];
const modules = {
    gi: {GLib, GObject: {signal_handler_is_connected: () => true}},
    ui: {
        main: {systrayManager: {
            registerTrayIconReplacement(role, uuid) { replacements.push([role, uuid]); },
            unregisterTrayIconReplacement(uuid) { replacements.push(['release', uuid]); }
        }},
        extension: {Type: {APPLET: new Actor()}, getCurrentExtension: () => ({uuid: 'control-center@haoenz', imports: {core}})},
        appletManager: {getRunningInstancesForUuid: name =>
            ({'xapp-status@cinnamon.org': [host], 'sound@cinnamon.org': [sound, other],
                'power@cinnamon.org': [powerButton], 'network@cinnamon.org': [networkButton]}[name] || [])}
    }
};
class Clone {
    constructor(options) { Object.assign(this, options); }
    set_pivot_point(x, y) { this.pivot = [x, y]; }
    set_scale(x, y) { this.scale = [x, y]; }
}
modules.gi.Clutter = {Clone, ActorAlign: {CENTER: 1}};
modules.gi.St = {IconType: {FULLCOLOR: 1}, Icon: class {
    constructor(options) { Object.assign(this, options); }
}};
const {Tray, image} = new Function('imports', 'global', source('tray.js') +
    '\nreturn {Tray, image};')(modules, {settings: system, ui_scale: 1});
const holder = Object.assign(new Actor(), {
    child: {}, mapped: false, get_preferred_size: () => [24, 24, 24, 24],
    width: 24, height: 35, has_allocation: () => true
});
mail.icon_holder = holder;
const graphic = image({icon: mail}, 24);
check(graphic.source === holder && !graphic.reactive && equal(graphic.scale, [1, 1]),
    'Mirror the original styled tray graphic and leave events on the button');
holder.mapped = true;
const editorIcon = image({icon: mail}, 20);
check(editorIcon.source === holder && editorIcon.width === 20 && equal(editorIcon.scale, [1, 35 / 24]),
    'Preserve icon proportions when the source fills the panel height');
player.icon_holder = new Actor();
player.proxy.icon_name = 'mail';
check(image({icon: player}, 24).icon_name === 'mail', 'Use a fallback while the host loads its graphic');
const replacement = new modules.gi.St.Icon();
let initialized = false;
replacement.get_stage = () => ({});
replacement.ensure_style = () => { initialized = true; };
const input = {
    proxy: {icon_name: 'fcitx-rime'},
    icon_holder: {
        visible: true, mapped: false, child: replacement,
        get_preferred_size: () => initialized ? [24, 24, 24, 24] : [0, 0, 0, 0]
    }
};
check(image({icon: input}, 24).source === input.icon_holder && initialized,
    'Initialize replacement icons before mirroring them under a hidden panel button');
input.icon_holder.get_preferred_size = () => [0, 0, 0, 0];
const fallback = image({icon: input}, 20);
check(fallback.icon_name === 'fcitx-rime' && fallback.icon_size === 20,
    'Use the current theme icon when the tray host still measures zero');
const bluetooth = host.statusIcons.bluetooth = item('blueman');
const controlsForPanel = {stream: () => ({}), network: {nm: {nm_running: true}},
    battery: {}, bluetooth: {enabled: false}};
const tray = new Tray({panel: 1, settings: {getValue: k => prefs[k]}, controls: controlsForPanel}, () => {});
tray.sync();
check(!mail.actor.visible && !player.actor.visible && chat.actor.visible, 'Keep pinned WeChat visible');
check(!sound.actor.visible && !powerButton.actor.visible && !networkButton.actor.visible && other.actor.visible &&
    tray.bluetoothHidden, 'Take over the four available components on the current panel');
prefs.pins = ['mail'];
prefs.hidden = ['wifi', 'profile'];
tray.sync();
check(mail.actor.visible && !chat.actor.visible && networkButton.actor.visible &&
    !powerButton.actor.visible && !sound.actor.visible,
    'Return the network applet when Wi-Fi is hidden and keep power independent of the profile tile');
prefs.hidden = ['volume', 'power'];
tray.sync();
check(!networkButton.actor.visible && powerButton.actor.visible && sound.actor.visible,
    'Return sound and power independently when the corresponding controls are hidden');
controlsForPanel.network.nm.nm_running = false;
controlsForPanel.stream = () => null;
prefs.hidden = [];
tray.sync();
check(networkButton.actor.visible && sound.actor.visible && !powerButton.actor.visible,
    'Restore the native network and sound controls while services are unavailable');
check(equal(replacements, [['blueman', 'control-center@haoenz']]),
    'Manage the native Bluetooth icon even when the radio is off');
prefs.hidden = ['bluetooth'];
tray.sync();
tray.sync();
check(replacements.length === 2 && equal(replacements[1], ['release', 'control-center@haoenz']) &&
    bluetooth.actor.visible && !tray.items.some(i => i.icon === bluetooth),
    'Release Blueman to the panel even with collection enabled and no pin');
controlsForPanel.stream = () => ({});
controlsForPanel.network.nm.nm_running = true;
player.proxy.visible = false;
prefs.hidden = ['tray', 'volume'];
tray.sync();
check(chat.actor.visible && !player.actor.visible && sound.actor.visible && tray.bluetoothHidden,
    'Disabling tray collection restores controls and respects hidden proxies');
prefs.hidden = [];
editing = true;
tray.sync();
check(mail.actor.visible && chat.actor.visible && sound.actor.visible && powerButton.actor.visible &&
    networkButton.actor.visible && !tray.bluetoothHidden && !tray.managed.size,
    'Panel edit mode exposes native buttons and suppresses status shortcuts');
editing = false;
tray.sync();
check(tray.replaced.size === 3 && tray.bluetoothHidden, 'Resume takeover after leaving panel edit mode');
tray.destroy();
check(replacements.length === 6 && equal(replacements[5], ['release', 'control-center@haoenz']),
    'Release the Blueman tray replacement when Control Center is removed');
prefs.hidden = ['bluetooth'];
const visibleTray = new Tray(tray.owner, () => {});
visibleTray.sync();
visibleTray.destroy();
check(replacements.length === 6, 'Leave Blueman alone when Bluetooth starts hidden');
check(chat.actor.visible && sound.actor.visible && networkButton.actor.visible && powerButton.actor.visible &&
    listeners === 0, 'Unload restores buttons and releases all tray signals');

const Controls = new Function('imports', source('services.js') + '\nreturn Controls;')(modules);
const controls = Object.create(Controls.prototype);
const writes = [];
controls.call = (_bus, _name, _path, _iface, _op, args, complete) =>
    writes.push({value: args.deep_unpack()[0], complete});
controls.change = () => {};
controls.desired = 45;
controls.writeBrightness();
controls.setBrightness(76);
controls.setBrightness(86);
writes[0].complete(45);
writes[1].complete(85);
check(equal(writes.map(w => w.value), [45, 86]) && controls.brightness === 85 && !controls.writing,
    'Coalesce brightness writes and respect the hardware result');

// Exercise the same tile and choice constructors as Cinnamon without changing the host profile.
class Widget {
    constructor(props) { this.children = []; Object.assign(this, props); }
    add(child) { this.children.push(child); }
    add_child(child) { this.add(child); }
    set_child(child) { this.child = child; }
    destroy_all_children() { this.children = []; }
    connect(name, callback) { this[name] = callback; }
}
Object.assign(modules.gi.St, {ButtonMask: {ONE: 1, TWO: 2, THREE: 4},
    Button: Widget, BoxLayout: Widget, Label: Widget, Widget});
class Tooltip {
    constructor(item, title) { this.item = item; item.tip = this; this.set_text(title); }
    set_text(title) { this.text = title; }
}
Object.assign(modules.ui, {tooltips: {Tooltip}, slider: {}, popupMenu: {Switch: class {
    constructor() { this.actor = new Widget(); }
}}});
const wifi = new Function('imports', source('wifi.js') + '\nreturn {signalIcon, signalText};')({gi: {NM: {}}});
const widgets = new Function('imports', source('widgets.js') +
    '\nreturn {box, label, icon, button, action, expand};')(modules);
modules.ui.extension.getCurrentExtension = () => ({imports: {core, wifi, widgets}});
modules.misc = {};
const View = new Function('imports', source('view.js') + '\nreturn View;')(modules);
const view = Object.create(View.prototype);
view.profiles = {'power-saver': 'Power saver', balanced: 'Balanced', performance: 'Performance'};
view.names = {profile: 'Power mode'};
view.tr = text => text;
const options = Object.keys(view.profiles);
let request;
view.c = {setProfile(id) { request = id; }};
for (const active of options) {
    view.c.profile = {active, options};
    const tile = view.tile('profile');
    const toggle = tile.children[0];
    const glyph = 'power-profile-' + active + '-symbolic';
    check(tile.style_class === 'ctc-tile' && toggle.child.style_class.includes('ctc-' + active) &&
        toggle.child.children[0].icon_name === glyph, 'Neutral tile with the current power icon and accent for ' + active);
    toggle.clicked();
    check(request === (active === 'power-saver' ? 'balanced' : 'power-saver'), 'Keep quick toggle from ' + active);
    view.body = new Widget();
    view.details('profile');
    const choices = view.body.children;
    check(choices.length === options.length && choices.every((choice, i) => {
        const id = options[i];
        const icons = choice.child.children.map(w => w.icon_name).filter(Boolean);
        const expected = ['power-profile-' + id + '-symbolic'];
        if (id === active) expected.push('object-select-symbolic');
        choice.clicked();
        return request === id && equal(icons, expected) && choice.style_class.includes('ctc-' + id) &&
            choice.style_class.includes('ctc-profile-selected') === (id === active);
    }), 'Show only profile choices with a check on ' + active + ' and no settings link');
}
view.c.profile = null;
check(view.tile('profile').children[0].child.children[0].icon_name === 'battery-symbolic',
    'Use a neutral battery when no system profile is available');
view.body = new Widget();
view.details('profile');
check(view.body.children.length === 1 && view.body.children[0].text === 'Unavailable',
    'Show only the unavailable state if the profile service is missing');

// Destroying and recreating a hovered Cinnamon button clears its hover until the next motion.
let guest = {key: 'guest', name: 'Guest', type: 'open', band: '5 GHz', ap: {strength: 42}};
const wireless = {enabled: true, status: () => 'Not connected', networks: () => [guest],
    activate: net => { request = net; }};
const scroll = {height: -1, get natural_height_set() { return this.height >= 0; },
    get_preferred_height: () => [0, 300 + 46 * wireless.networks().length]};
Object.assign(view, {page: 'wifi', owner: {trayMenu: {}}, scroll, header: new Widget(), footer: new Widget(),
    settings: {getValue: key => prefs[key]}, c: {wireless, wifi: () => true, stream: () => null}});
view.redraw();
const firstNetwork = () => view.body.children.find(w => w.style_class.includes('ctc-wifi-list')).children[0];
const button = firstNetwork();
button.hover = true;
guest = {...guest, ap: {strength: 86}, band: '6 GHz', generation: 6, version: 'Wi-Fi 6'};
view.redraw();
const badge = button.child.children[0];
check(firstNetwork() === button && button.hover && badge.children[0].children[0].icon_name ===
    'network-wireless-signal-excellent-symbolic' && badge.children[0].children[1].text === '6' &&
    badge.children[1].text === '6 GHz' && button.child.children[2].text === '86%' &&
    button.accessible_name === button.tip.text && button.tip.text.includes('86%'),
    'Update Wi-Fi signal, band, generation and hover description without replacing the button');
button.clicked();
check(request === guest, 'A reused Wi-Fi button connects to the latest access point');
guest = {...guest, connection: {}};
view.redraw();
check(firstNetwork().style_class === 'ctc-wifi-saved', 'Rebuild the row when a saved network gains a details button');
wireless.networks = () => [guest, {...guest, key: 'cafe', name: 'Cafe', connection: null}];
view.redraw();
check(!scroll.natural_height_set && view.wifiList.rows.size === 2,
    'Let the Wi-Fi list grow naturally when a scan discovers more networks');
wireless.networks = () => [];
view.redraw();
check(!scroll.natural_height_set && !view.wifiList, 'Let the list shrink when scan results disappear');
wireless.enabled = false;
view.redraw();
check(!scroll.natural_height_set, 'Keep automatic sizing when Wi-Fi is disabled');

view.body = new Widget();
view.c.bluetoothMenu = [[{text: 'Reconnect to…', icon: 'document-open-recent-symbolic'},
    {text: 'Office', icon: 'bluetooth-symbolic', nested: true}]];
view.tr = s => s === 'Reconnect to…' ? '重新连接到…' : 'Unexpected device translation';
view.bluetoothPage();
const [reconnect, office] = view.body.children[0].children;
check(reconnect.accessible_name === '重新连接到…' && office.accessible_name === 'Office',
    'Localize untranslated Blueman commands without translating device names');
