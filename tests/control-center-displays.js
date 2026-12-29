// SPDX-License-Identifier: GPL-3.0-or-later
const {GLib} = imports.gi;
imports.searchPath.unshift('applets/control-center@haoenz/files/control-center@haoenz');
const D = imports.displays;

function check(ok, message) {
    if (!ok) throw new Error(message);
    print('OK  ' + message);
}

const flag = value => new GLib.Variant('b', value);
const mode = (w, h, rate, current, preferred) => [w + 'x' + h + '@' + rate, w, h, rate, 1, [1, 1.25],
    {'is-current': flag(current), 'is-preferred': flag(preferred)}];

function configuration(single = false, port = 'DP-2') {
    const panel = ['eDP-1', 'ACME', 'Panel', '1'];
    const left = [port, 'ACME', 'Left', '2'];
    const right = ['DP-3', 'ACME', 'Right', '3'];
    const monitors = [
        [left, [mode(2560, 1440, 144, !single, true), mode(1920, 1080, 120, false, false)], {}],
        [right, [mode(2560, 1440, 60, !single, true), mode(1920, 1080, 60, false, false)], {}],
        [panel, [mode(1920, 1080, 60, true, true)], {'is-builtin': flag(true)}]
    ];
    const logical = single ? [[0, 0, 1, 0, true, [panel], {}]] : [
        [640, 1440, 1, 0, true, [panel], {}],
        [0, 0, 1, 0, false, [left], {}],
        [2560, 439, 1, 0, false, [right], {}]
    ];
    return D.readState(27, monitors, logical, {'layout-mode': new GLib.Variant('u', 1),
        'supports-changing-layout-mode': flag(true)});
}

const state = configuration();
const [panel, left, right] = state.monitors;
const snapshot = JSON.parse(JSON.stringify(state.layout));
const restored = D.extend(configuration(true), snapshot);
check(D.signature(restored) === D.signature(snapshot) && restored.groups[1].outputs[0].mode.endsWith('@144'),
    'Restore a staggered three-display layout with independent refresh rates');
const moved = D.resolve(configuration(true, 'DP-7'), snapshot);
check(moved.groups[1].outputs[0].spec[0] === 'DP-7' && snapshot.groups[1].outputs[0].spec[0] === 'DP-2',
    'Resolve a reconnected monitor by identity without rewriting the preset');
const missing = configuration(true);
missing.monitors.pop();
check(!D.resolve(missing, snapshot), 'Disable a preset with a missing display');
const ambiguous = configuration(true, 'DP-8');
ambiguous.monitors.push({...left, spec: ['DP-9', ...left.spec.slice(1)]});
check(!D.resolve(ambiguous, snapshot), 'Avoid guessing between identical replacement displays');
const changed = configuration();
changed.monitors[1].modes.shift();
check(!D.resolve(changed, snapshot), 'Reject a missing refresh mode');
const single = D.only(state, right);
check(single.groups.length === 1 && single.groups[0].x === 0 && single.groups[0].y === 0 &&
    single.groups[0].primary && single.groups[0].outputs[0].spec[0] === 'DP-3',
    'A single external monitor becomes primary at the origin');
const switched = D.primary(state, left);
check(switched.groups.filter(g => g.primary).length === 1 && switched.groups[1].primary &&
    D.groupFor(switched, panel).y === 1440 && state.layout.groups[0].primary,
    'Change only the primary flag');
const mirror = D.mirror(state);
check(mirror.groups.length === 1 && mirror.groups[0].outputs.map(o => o.mode).join() ===
    '1920x1080@60,1920x1080@120,1920x1080@60', 'Mirror on a shared resolution without requiring a shared rate');
const incompatible = configuration();
incompatible.monitors[1].modes.pop();
check(!D.mirror(incompatible), 'Do not offer mirroring without a shared resolution');
const rotated = configuration(true);
rotated.layout.groups[0].scale = 1.25;
rotated.layout.groups[0].transform = 1;
check(D.extend(rotated, null).groups[1].x === 864,
    'Account for rotation and fractional scaling when building an extended desktop');
const map = D.diagram(state, state.layout, 304, 98);
check(map[0].primary && map[0].y > map[1].y && map[2].x > map[0].x &&
    map.every(r => r.x >= 0 && r.y >= 0 && r.x + r.width <= 304 && r.y + r.height <= 98),
    'Fit the spatial preview without moving the internal panel above the other screens');

const calls = [];
let settings = {saved: [{name: 'Desk', layout: snapshot}]};
const owner = {
    controls: {call(bus, service, path, iface, method, args, done, fail) {
        calls.push({method, args: args?.recursiveUnpack(), done, fail});
    }, failure() { calls.push({method: 'error'}); }},
    menu: {close() { calls.push({method: 'close'}); }},
    settings: {getValue: () => settings, setValue: (_, value) => { settings = value; }},
    changed() {}
};
const displays = new D.Displays(owner);
displays.state = state;
displays.apply(state.layout);
displays.apply(single);
displays.apply(mirror);
check(calls.length === 1 && calls[0].method === 'ApplyMonitorsConfig' && calls[0].args[1] === 0,
    'Skip the current layout and verify a new one only once');
calls[0].done();
check(calls[1].method === 'close' && calls[2].args[1] === 2 && calls[2].args[0] === 27 &&
    calls[2].args[3]['layout-mode'] === 1 && settings.extended === state.layout && settings.saved.length === 1,
    'Keep the previous layout and release the menu before native confirmation');
calls[2].done();
check(!displays.busy && calls[3].method === 'GetCurrentState', 'Read back changes after applying');
calls.length = 0;
displays.apply(single);
calls[0].fail(new Error('unsupported'));
check(!displays.busy && calls.every(c => c.method !== 'close' && c.args?.[1] !== 2),
    'Never apply or grab focus when verification fails');
calls.length = 0;
displays.apply(single);
displays.state = configuration(true);
calls[0].done();
check(calls.every(c => c.args?.[1] !== 2), 'Abort when monitors change during verification');
