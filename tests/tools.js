// SPDX-License-Identifier: GPL-3.0-or-later
const {GLib} = imports.gi;
const ByteArray = imports.byteArray;
imports.searchPath.unshift('applets/system-monitor@haoenz/files/system-monitor@haoenz');
const {Sampler, cpuSample, scaled, preferredRoute, formatPower} = imports.sampler;

function check(condition, name) {
    if (!condition) throw new Error(name);
    print('OK  ' + name);
}

function extension(slug, modules, global = {}) {
    const uuid = slug + '@haoenz';
    const [, js] = GLib.file_get_contents('extensions/' + uuid + '/files/' + uuid + '/extension.js');
    const api = new Function('imports', 'global', ByteArray.toString(js) +
        '\nreturn {init, enable, disable};')(modules, global);
    api.init({uuid});
    return api;
}

const previous = cpuSample('cpu 10 0 10 80 0 0 0 0 2 0', {});
const next = cpuSample('cpu 15 0 15 90 0 0 0 0 9 0', previous.times);
check(next.usage.cpu === 50, 'Guest time is counted once');
check(!('cpu' in previous.usage), 'No fabricated CPU load on startup');
check(scaled(1024, '/s') === '1.0K/s' && scaled(undefined, '') === '—', 'Rate formatting');
check(formatPower('Discharging', '0', '11000000', '-2000000', null) === '↓22 W', 'Battery current and voltage');
check(formatPower('Charging', '1', null, null, null, '23000000') === '↑23 W', 'Direct battery power');
check(formatPower('Full', '1', null, null, '7000000') === '7 W', 'PPT while plugged in');
check(formatPower('Full', '1', null, null, null) === '—', 'Missing sensors');
const routes = ['eth0 00000000 0 0003 0 0 600 00000000', 'wlan0 00000000 0 0003 0 0 100 00000000'].join('\n');
check(preferredRoute(routes, ['eth0', 'wlan0'], false) === 'wlan0', 'Lowest route metric wins');
check(preferredRoute(routes, ['eth0'], false) === 'eth0', 'Disconnected route excluded');

function testKeyboard() {
    let now = 1000000;
    let wayland = true;
    const keys = new Map();
    const commands = [];
    const main = {actionMode: 1, keybindingManager: {
        addHotKey(name, key, callback) { keys.set(name, callback); return true; },
        removeHotKey(name) { keys.delete(name); },
    }};
    const fakeGLib = {
        get_home_dir: () => '/test', get_monotonic_time: () => now,
        build_filenamev: parts => parts.join('/'), FileTest: {IS_EXECUTABLE: 1},
        file_test: () => false, find_program_in_path: () => '/usr/bin/vicinae',
    };
    const api = extension('vicinae-double-tap', {
        gi: {GLib: fakeGLib, Meta: {is_wayland_compositor: () => wayland}, Cinnamon: {ActionMode: {NORMAL: 1}}},
        ui: {main}, misc: {util: {spawn: argv => commands.push(argv)}}, gettext: {bindtextdomain() {}},
    });
    api.enable();
    api.enable();
    check(keys.size === 2, 'A single binding for each Ctrl key');
    const tap = (side, elapsed = 100000) => { now += elapsed; keys.get('vicinae-double-tap-Control_' + side)(); };
    tap('L'); tap('R'); tap('R', 350001);
    check(!commands.length, 'Mixed keys and slow taps ignored');
    tap('R', 350000);
    check(JSON.stringify(commands) === '[["/usr/bin/vicinae","toggle"]]', 'Double tap and PATH lookup');
    tap('L'); main.actionMode = 0; tap('L'); main.actionMode = 1; tap('L');
    check(commands.length === 1, 'Non-normal desktop modes reset the gesture');
    api.disable();
    wayland = false;
    api.enable();
    check(!keys.size, 'Bindings removed on disable and skipped on X11');
}

function testTray() {
    let pending, changed;
    let name = 'wechat-work';
    const signals = new Map();
    function source() {
        return {
            connect(signal, callback) { signals.set(callback, signal); return callback; },
            disconnect(id) { signals.delete(id); },
        };
    }
    function icon(name) {
        const effects = new Map();
        return {proxy: {...source(), name}, icon_holder: {
            get_effect: key => effects.get(key), add_effect_with_name: (key, value) => effects.set(key, value),
            remove_effect_by_name: key => effects.delete(key),
        }, effects};
    }
    const work = icon('wechat-work'), personal = icon('wechat');
    const applet = {manager_container: source(), statusIcons: {work, personal}};
    const api = extension('wechat-work-tray', {
        gi: {GLib: {idle_add(_priority, fn) { pending = fn; return 1; }, source_remove() { pending = null; }},
            Clutter: {Color: class {}, ColorizeEffect: class {}}},
        ui: {appletManager: {getRunningInstancesForUuid: () => [applet]},
            settings: {ExtensionSettings: class {
                connect(_signal, fn) { changed = fn; }
                getValue() { return name; }
                finalize() {}
            }}},
    }, {settings: source()});
    api.enable();
    pending();
    check(work.effects.size === 1 && personal.effects.size === 0, 'Only the exact work icon is tinted');
    name = 'wechat'; changed(); pending();
    check(!work.effects.size && personal.effects.size === 1, 'A settings change reassigns the tint');
    name = ''; changed(); pending();
    check(!work.effects.size && !personal.effects.size, 'An empty name disables tinting');
    name = 'wechat-work'; changed(); pending();
    api.disable();
    check(!work.effects.size && !signals.size, 'Tray effects and signal handlers released');
}

testKeyboard();
testTray();
const loop = new GLib.MainLoop(null, false);
const sampler = new Sampler();
let failed = null;
sampler.sample().then(data => {
    check(data.top.includes('↑') && data.bottom.includes('↓') && data.details.includes('Memory'),
        'Live Linux sampling and English tooltip');
    sampler.cancel.cancel();
}).catch(error => { failed = error; }).finally(() => loop.quit());
loop.run();
if (failed) throw failed;
