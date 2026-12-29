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

function testWeChat() {
    let pending, changed;
    let name = 'wechat-work';
    const signals = new Map();
    let nextId = 1;
    function source() {
        return {
            connect(signal, callback) {
                const id = nextId++;
                signals.set(id, {source: this, signal, callback});
                return id;
            },
            disconnect(id) { signals.delete(id); },
            emit(key, ...args) {
                for (const {source, signal, callback} of signals.values()) {
                    if (source === this && [signal].flat().includes(key)) callback(this, ...args);
                }
            },
        };
    }
    function holder() {
        const effects = new Map();
        return {
            effects, is_finalized: () => false,
            get_effect: key => effects.get(key), add_effect_with_name: (key, value) => effects.set(key, value),
            remove_effect_by_name: key => effects.delete(key),
        };
    }
    function window(pid, wmClass = 'wechat') {
        return {get_pid: () => pid, get_wm_class: () => wmClass, get_wm_class_instance: () => wmClass};
    }
    function group(...metaWindows) {
        return {groupState: {...source(), metaWindows}, iconBox: holder()};
    }

    const work = {proxy: {...source(), name: 'wechat-work'}, icon_holder: holder()};
    const personal = {proxy: {...source(), name: 'wechat'}, icon_holder: holder()};
    const tray = {manager_container: source(), statusIcons: {work, personal}};
    const workWindow = window(42), personalWindow = window(43);
    const job = group(workWindow), home = group(personalWindow), pinned = group();
    const denied = group(window(44)), unrelated = group(window(45, 'other'));
    const workspace = {container: source(), appGroups: [job, home, pinned, denied, unrelated]};
    const grouped = {actor: source(), workspaces: [workspace]};
    const button = {metaWindow: workWindow, _iconBox: holder()};
    const classic = {manager_container: source(), _windows: [button]};
    const applets = {
        'xapp-status@cinnamon.org': [tray],
        'grouped-window-list@cinnamon.org': [grouped],
        'window-list@cinnamon.org': [classic],
    };
    const reads = [];
    const api = extension('wechat-work-tray', {
        byteArray: ByteArray,
        gi: {GLib: {
            idle_add(_priority, fn) { pending = fn; return 1; }, source_remove() { pending = null; },
            path_get_basename: GLib.path_get_basename,
            file_get_contents(path) {
                reads.push(path);
                if (path === '/proc/42/cmdline') return [true, new TextEncoder().encode('wechat-work\0--arg\0')];
                if (path === '/proc/43/cmdline') return [true, new TextEncoder().encode('/app/wechat\0wechat-work\0')];
                throw new Error('Process unavailable');
            },
        }, Clutter: {Color: class {}, ColorizeEffect: class {}}},
        ui: {appletManager: {getRunningInstancesForUuid: uuid => applets[uuid]},
            extension: {Type: {APPLET: source()}},
            settings: {ExtensionSettings: class {
                connect(_signal, fn) { changed = fn; }
                getValue() { return name; }
                finalize() {}
            }}},
    }, {settings: source()});
    function refresh() {
        const callback = pending;
        pending = null;
        callback();
    }

    api.enable();
    refresh();
    check(work.icon_holder.effects.size === 1 && !personal.icon_holder.effects.size, 'Only the work tray icon is tinted');
    check(job.iconBox.effects.size === 1 && !home.iconBox.effects.size && button._iconBox.effects.size === 1,
        'Both window lists distinguish identical WeChat classes by argv[0] alone');
    check(!pinned.iconBox.effects.size && !denied.iconBox.effects.size && !unrelated.iconBox.effects.size &&
        reads.join() === '/proc/42/cmdline,/proc/43/cmdline,/proc/44/cmdline',
        'Skip pinned, inaccessible and unrelated windows and reuse the work window lookup');

    job.groupState.metaWindows.push(personalWindow);
    job.groupState.emit('metaWindows');
    refresh();
    check(!job.iconBox.effects.size, 'A mixed group is never marked as work');
    job.groupState.metaWindows.pop();
    job.groupState.emit('metaWindows');
    refresh();
    check(job.iconBox.effects.size === 1, 'Restore the tint when only work windows remain');

    const extra = group(window(0, 'wechat-work'));
    workspace.appGroups.push(extra);
    workspace.container.emit('actor-added');
    refresh();
    check(extra.iconBox.effects.size === 1, 'New buttons with a distinct work window class are tinted');
    workspace.appGroups.pop();
    workspace.container.emit('actor-removed');
    refresh();
    check(!extra.iconBox.effects.size, 'A removed button loses the tint');

    work.proxy.name = 'other';
    work.proxy.emit('g-properties-changed', {deep_unpack: () => ({Name: 'other'})});
    refresh();
    check(!work.icon_holder.effects.size && job.iconBox.effects.size, 'Tray name changes do not affect running windows');
    work.proxy.name = 'wechat-work';
    name = 'wechat'; changed(); refresh();
    check(!job.iconBox.effects.size && home.iconBox.effects.size && personal.icon_holder.effects.size,
        'A settings change reassigns both tints');
    name = ''; changed(); refresh();
    check(!home.iconBox.effects.size && !personal.icon_holder.effects.size, 'An empty name disables tinting');
    name = 'wechat-work'; changed(); refresh();
    changed();
    api.disable();
    check(!work.icon_holder.effects.size && !job.iconBox.effects.size && !button._iconBox.effects.size &&
        !signals.size && !pending, 'Disable removes all tints, listeners and pending refreshes');
}

testKeyboard();
testWeChat();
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
