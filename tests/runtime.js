// SPDX-License-Identifier: GPL-3.0-or-later
imports.searchPath.unshift('extensions/screen-seams@haoenz/files/screen-seams@haoenz');
const Geometry = imports.geometry;
const { GLib } = imports.gi;
const ByteArray = imports.byteArray;
const [, source] = GLib.file_get_contents('extensions/screen-seams@haoenz/files/screen-seams@haoenz/extension.js');

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

class Actor {
    constructor(properties = {}) {
        Object.assign(this, properties);
    }

    add_child() {}
    set_child_below_sibling() {}
    destroy() {}

    set_position(x, y) {
        Object.assign(this, { x, y });
    }

    set_size(width, height) {
        Object.assign(this, { width, height });
    }
}

function fixture() {
    const idles = [];
    const requests = [];
    const warnings = [];
    const grabs = new Map();
    const registered = new Map();
    const callbacks = new Map();
    let nextAction = 100;
    let geometryRuns = 0;
    let rejectRegistration = false;
    const values = {
        'boundary-kind': 'crossing',
        'crossing-style': 'paired',
        'crossing-color': '#2ee060',
        'pair-colors': { '[["DP-1"],["DP-2"]]': '#ff8822' },
        'display-mode': 'always',
        'line-width': 2,
        opacity: 85,
        proximity: 24,
    };
    const display = {
        get_n_monitors: () => 2,
        get_monitor_geometry: index => ({ x: index * 100, y: 0, width: 100, height: 100 }),
        get_monitor_scale: () => 1,
        grab_accelerator(accelerator) {
            if (grabs.has(accelerator))
                return 0;
            const action = nextAction++;
            grabs.set(accelerator, action);
            return action;
        },
        ungrab_accelerator(action) {
            for (const [accelerator, bound] of grabs) {
                if (bound === action)
                    grabs.delete(accelerator);
            }
        },
    };
    const color = value => ({ value, to_string: () => value });
    const library = {
        Clutter: { Actor, Color: { from_hls: () => color('#3ac4f200'),
            from_string: value => [true, color(value)] } },
        Gio: {
            Cancellable: class {
                cancel() { this.cancelled = true; }
                is_cancelled() { return !!this.cancelled; }
            },
            DBusCallFlags: { NONE: 0 },
            DBus: { session: { call(...args) { requests.push(args.at(-1)); } } },
        },
        GLib: { idle_add(_priority, callback) { return idles.push(callback); }, Variant: class {} },
        Meta: {
            is_wayland_compositor: () => false,
            BarrierDirection: {},
            KeyBindingFlags: { NONE: 0 },
            KeyBindingAction: { NONE: 0 },
            MonitorManager: { get: () => ({ get_monitor_for_connector: connector => connector === 'DP-1' ? 0 : 1 }) },
        },
    };
    const main = {
        layoutManager: { hotCornerManager: { corners: [] } },
        panelManager: { panels: [] },
        keybindingManager: {
            addHotKey(name, accelerator, callback) {
                if (rejectRegistration)
                    return false;
                const action = display.grab_accelerator(accelerator);
                if (!action)
                    return false;
                registered.set(name, action);
                callbacks.set(action, callback);
                return true;
            },
            removeHotKey(name) {
                const action = registered.get(name);
                display.ungrab_accelerator(action);
                callbacks.delete(action);
                registered.delete(name);
            },
        },
        notify: (_title, message) => warnings.push(message),
    };
    const Indicator = new Function('imports', 'require', 'global',
        ByteArray.toString(source) + '\nreturn Indicator;')(
        { gi: library, gettext: { dgettext: (_domain, text) => text }, ui: { extension: {}, main, settings: { ExtensionSettings: class {} } } },
        () => ({
            lineRectangle: Geometry.lineRectangle,
            monitorPairId: Geometry.monitorPairId,
            edgeSegments(...args) {
                geometryRuns++;
                return Geometry.edgeSegments(...args);
            },
        }),
        { display, ui_scale: 1, logWarning() {} });
    const indicator = new Indicator('screen-seams@haoenz');
    indicator._settings = { getValue: key => values[key] };
    indicator._actor = new Actor();
    indicator._pairEndpoint = { emit_signal() {} };
    return {
        indicator, values, requests, warnings, grabs,
        flush() { while (idles.length) idles.shift()(); },
        reply(index) {
            const result = [1, [], [[0, 0, 1, 0, true, [['DP-1']]],
                [100, 0, 1, 0, false, [['DP-2']]]], {}];
            requests[index]({ call_finish: () => ({ deep_unpack: () => result }) }, null);
        },
        reject(index) {
            requests[index]({ call_finish() { throw new Error('DisplayConfig unavailable'); } }, null);
        },
        rejectKeyRegistration(value) { rejectRegistration = value; },
        activate(action) { callbacks.get(action)?.(); },
        get geometryRuns() { return geometryRuns; },
    };
}

{
    const f = fixture();
    f.indicator._queueRefresh({ layout: true });
    f.flush();
    f.reject(0);
    f.flush();
    assert(f.geometryRuns === 1 && f.indicator._lines.size === 2,
        'An unavailable connector query must still render the monitor geometry.');
    print('OK  missing connector metadata does not leave the overlay unrendered');
}

{
    const f = fixture();
    f.indicator._queueRefresh({ layout: true });
    f.flush();
    f.indicator._queueRefresh({ layout: true });
    f.flush();
    f.reply(0);
    f.flush();
    assert(f.indicator._lines.size === 0, 'The cancelled layout reply rendered lines.');
    f.reply(1);
    f.flush();
    assert(f.geometryRuns === 1, 'Geometry should be computed once for the final layout.');
    assert(f.indicator._lines.size === 2, 'A shared edge should have two strips.');
    const actor = f.indicator._lines.values().next().value;
    assert(actor.background_color.value === '#ff8822', 'The first paint should already use the saved pair color.');
    f.values.opacity = 50;
    f.indicator._queueRefresh();
    f.flush();
    assert(f.indicator._lines.values().next().value === actor, 'Opacity changes should reuse the actor.');
    assert(actor.background_color.alpha === 128 && f.geometryRuns === 1 && f.requests.length === 2,
        'Opacity changes should update the color without recomputing the layout.');
    print('OK  cancelled layouts are ignored and opacity changes reuse the rendered strips');
}

{
    const f = fixture();
    const key = '<Super><Shift>b';
    f.grabs.set(key, 77);
    f.indicator._mode = 'toggle';
    f.indicator._syncHotkey(key);
    f.indicator._syncHotkey(key);
    assert(f.grabs.get(key) === 77 && f.warnings.length === 1, 'A conflict must preserve the original binding and warn once.');
    f.activate(77);
    assert(f.indicator._toggleVisible, 'An unrelated binding must not toggle the overlay.');
    f.grabs.delete(key);
    f.rejectKeyRegistration(true);
    f.indicator._syncHotkey(key);
    assert(!f.grabs.has(key), 'A failed hotkey registration must release the probe.');
    f.rejectKeyRegistration(false);
    f.indicator._syncHotkey(key);
    f.activate(f.grabs.get(key));
    assert(!f.indicator._toggleVisible && !f.indicator._actor.visible, 'After the conflict clears, the same key should work.');
    f.indicator._syncHotkey('');
    assert(!f.grabs.has(key), 'Leaving toggle mode must release the shortcut.');
    print('OK  shortcut conflicts preserve the original binding and allow a later retry');
}
