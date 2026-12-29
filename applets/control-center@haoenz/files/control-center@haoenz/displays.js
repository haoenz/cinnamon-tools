// SPDX-License-Identifier: GPL-3.0-or-later
const {GLib} = imports.gi;
const SERVICE = 'org.cinnamon.Muffin.DisplayConfig';
const PATH = '/org/cinnamon/Muffin/DisplayConfig';
const VERIFY = 0;
const PERSISTENT = 2;

function prop(props, key) {
    return props[key]?.deep_unpack();
}

function readState(serial, physical, logical, props) {
    const monitors = physical.map(([spec, list, info]) => {
        const modes = list.map(([id, width, height, rate, scale, scales, flags]) => ({
            id, width, height, rate, scale, scales,
            current: prop(flags, 'is-current'), preferred: prop(flags, 'is-preferred'),
            interlaced: prop(flags, 'is-interlaced')
        }));
        return {spec, modes, builtin: prop(info, 'is-builtin'),
            current: modes.find(m => m.current), preferred: modes.find(m => m.preferred) || modes[0]};
    });
    monitors.sort((a, b) => Number(!!b.builtin) - Number(!!a.builtin) || a.spec[0].localeCompare(b.spec[0]));
    const groups = logical.map(([x, y, scale, transform, primary, specs]) => ({
        x, y, scale, transform, primary, outputs: specs.map(spec => {
            const monitor = monitors.find(m => m.spec[0] === spec[0]);
            return {spec, mode: monitor?.current?.id};
        })
    }));
    // A hot-plug can briefly leave logical displays without a current mode.
    if (groups.some(g => !g.outputs.length || g.outputs.some(o => !o.mode))) return null;
    const mode = prop(props, 'layout-mode');
    return {serial, monitors, layout: {mode, groups}, canMirror: prop(props, 'supports-mirroring') !== false,
        canChangeMode: prop(props, 'supports-changing-layout-mode')};
}

function groupFor(layout, monitor) {
    return layout.groups.find(g => g.outputs.some(o => o.spec[0] === monitor.spec[0]));
}

// A dock may assign different DP connector numbers after reconnecting. Only
// follow a monitor to a new connector when its hardware identity is unique.
function resolve(state, saved) {
    if (!saved?.groups?.length || (state.layout.mode !== saved.mode && !state.canChangeMode)) return null;
    const used = new Set();
    const groups = [];
    for (const group of saved.groups) {
        const outputs = [];
        for (const {spec, mode} of group.outputs) {
            const candidates = state.monitors.filter(m =>
                m.spec[1] === spec[1] && m.spec[2] === spec[2] && m.spec[3] === spec[3]);
            const monitor = candidates.length === 1 ? candidates[0] : candidates.find(m => m.spec[0] === spec[0]);
            const found = monitor?.modes.find(m => m.id === mode);
            if (!found || used.has(monitor) || !found.scales.includes(group.scale)) return null;
            used.add(monitor);
            outputs.push({spec: monitor.spec, mode});
        }
        if (!outputs.length) return null;
        groups.push({...group, outputs});
    }
    return groups.filter(g => g.primary).length === 1 ? {mode: saved.mode, groups} : null;
}

function signature(layout) {
    return JSON.stringify([layout.mode, layout.groups.map(g =>
        [g.x, g.y, g.scale, g.transform, g.primary, g.outputs.map(o => [o.spec[0], o.mode]).sort()]).sort()]);
}

function dimensions(mode, group, output) {
    const scale = mode === 1 ? group.scale : 1;
    const size = [Math.round(output.width / scale), Math.round(output.height / scale)];
    return group.transform % 2 ? size.reverse() : size;
}

function diagram(state, layout, width, height) {
    const screens = layout.groups.map(g => {
        const indices = g.outputs.map(o => state.monitors.findIndex(m => m.spec[0] === o.spec[0]));
        const mode = state.monitors[indices[0]].modes.find(m => m.id === g.outputs[0].mode);
        const [w, h] = dimensions(layout.mode, g, mode);
        return {x: g.x, y: g.y, w, h, primary: g.primary, label: indices.map(i => i + 1).join(' + ')};
    });
    const w = Math.max(...screens.map(r => r.x + r.w));
    const h = Math.max(...screens.map(r => r.y + r.h));
    const factor = Math.min(width / w, height / h);
    return screens.map(r => ({
        x: Math.round((width - w * factor) / 2 + r.x * factor),
        y: Math.round((height - h * factor) / 2 + r.y * factor),
        width: Math.max(1, Math.round(r.w * factor) - 2), height: Math.max(1, Math.round(r.h * factor) - 2),
        primary: r.primary, label: r.label
    }));
}

function singleGroup(state, monitor) {
    const current = groupFor(state.layout, monitor);
    const mode = current?.outputs.length === 1 ? monitor.current : monitor.preferred;
    if (!mode) return null;
    return {x: 0, y: 0, primary: true, transform: current?.transform || 0,
        scale: current?.outputs.length === 1 ? current.scale : mode.scale,
        outputs: [{spec: monitor.spec, mode: mode.id}]};
}

function only(state, monitor) {
    const group = singleGroup(state, monitor);
    return group && {mode: state.layout.mode, groups: [group]};
}

function primary(state, monitor) {
    const target = groupFor(state.layout, monitor);
    if (!target) return null;
    return {mode: state.layout.mode, groups: state.layout.groups.map(g => ({...g, primary: g === target}))};
}

function extend(state, previous) {
    const {monitors, layout} = state;
    if (monitors.length < 2) return null;
    if (layout.groups.length === monitors.length) return layout;
    const saved = resolve(state, previous);
    if (saved?.groups.length === monitors.length) return saved;
    const groups = [];
    let x = 0;
    for (const monitor of monitors) {
        const group = singleGroup(state, monitor);
        if (!group) return null;
        group.x = x;
        group.primary = !!groupFor(layout, monitor)?.primary && !groups.some(g => g.primary);
        groups.push(group);
        const mode = monitor.modes.find(m => m.id === group.outputs[0].mode);
        x += dimensions(layout.mode, group, mode)[0];
    }
    if (!groups.some(g => g.primary)) groups[0].primary = true;
    return {mode: layout.mode, groups};
}

function mirror(state) {
    const {monitors, layout} = state;
    if (!state.canMirror || monitors.length < 2) return null;
    if (layout.groups.length === 1 && layout.groups[0].outputs.length === monitors.length) return layout;
    // Match pixel dimensions across displays, keeping each display's own refresh rate.
    const choices = monitors.map(m => m.modes.filter(v => !v.interlaced && v.scales.includes(1))
        .sort((a, b) => b.width * b.height - a.width * a.height || b.rate - a.rate));
    for (const {width, height} of choices[0]) {
        const modes = choices.map(list => list.find(m => m.width === width && m.height === height));
        if (modes.every(Boolean)) {
            const outputs = monitors.map((m, i) => ({spec: m.spec, mode: modes[i].id}));
            return {mode: layout.mode, groups: [{x: 0, y: 0, scale: 1, transform: 0, primary: true, outputs}]};
        }
    }
    return null;
}

function parameters(state, target, method) {
    const groups = target.groups.map(g => [g.x, g.y, g.scale, g.transform, g.primary,
        g.outputs.map(o => [o.spec[0], o.mode, {}])]);
    const options = {};
    if (state.canChangeMode && target.mode) options['layout-mode'] = new GLib.Variant('u', target.mode);
    return new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [state.serial, method, groups, options]);
}

var Displays = class Displays {
    constructor(owner) {
        this.owner = owner;
        this.generation = 0;
        this.state = null;
    }

    call(method, args, done, fail) {
        this.owner.controls.call('session', SERVICE, PATH, SERVICE, method, args, done, fail);
    }

    refresh() {
        const generation = ++this.generation;
        const update = state => {
            if (generation !== this.generation) return;
            if (!this.state && !state) return;
            this.state = state;
            this.owner.changed('displays');
        };
        this.call('GetCurrentState', null, (...args) => update(readState(...args)), () => update(null));
    }

    apply(target) {
        const state = this.state;
        if (this.busy || !state || !target || signature(target) === signature(state.layout)) return;
        this.busy = true;
        const finish = error => {
            this.busy = false;
            this.refresh();
            if (error) this.owner.controls.failure(error, 'Could not apply this layout. Check the connected displays.');
        };
        const apply = (method, done) => this.call('ApplyMonitorsConfig', parameters(state, target, method), done, finish);
        apply(VERIFY, () => {
            if (state !== this.state) return finish(new Error('Display configuration changed'));
            if (state.layout.groups.length === state.monitors.length && target.groups.length < state.monitors.length) {
                const prefs = this.owner.settings;
                prefs.setValue('displayLayouts', {...prefs.getValue('displayLayouts'), extended: state.layout});
            }
            // Release the popup grab before Cinnamon opens its timed revert dialog.
            this.owner.menu.close(false);
            apply(PERSISTENT, () => finish());
        });
    }
};
