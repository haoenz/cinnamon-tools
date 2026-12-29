// SPDX-License-Identifier: GPL-3.0-or-later
const dir = 'extensions/notification-plus@haoenz/files/notification-plus@haoenz';
const code = imports.byteArray.toString(imports.gi.GLib.file_get_contents(dir + '/backdrop.js')[1]);

function check(ok, name) {
    if (!ok) throw new Error(name);
    print('OK  ' + name);
}

const pending = new Set();
const signals = new Map();
const errors = [], copies = [];
let draws = 0, allocations = 0, redraws = 0;
let supported = true;
const GLib = {
    idle_add(_, fn) { pending.add(fn); return fn; },
    source_remove(fn) { pending.delete(fn); },
};
const Cogl = {
    blit_framebuffer(fb, target, x, y, dx, dy, w, h) {
        copies.push([x, y, w, h]);
        return supported;
    },
};
const Cinnamon = {GLSLEffect: class { get_pipeline() {} }};
const stage = {width: 5120, height: 2520};
const {attach, sampleRect} = new Function('imports', 'global', 'allocate', code +
    '\ncreateBuffer = allocate; return {attach, sampleRect};')({gi: {GLib, Cogl, Cinnamon}},
    {stage, ui_scale: 1, logError: error => errors.push(error)},
    rect => { allocations++; return {...rect}; });

const fb = {
    get_width: () => 1920, get_height: () => 1080,
    get_viewport4fv: () => [-640, -1440, 5120, 2520],
    draw_textured_rectangle() { draws++; },
};
const box = {x: 2162, y: 2391, width: 380, height: 80};
const rect = sampleRect(box, stage, fb.get_viewport4fv(), fb);
check(rect.x === 1522 && rect.y === 951 && rect.width === 380 && rect.height === 80,
    'Translate the card into an offset framebuffer');
check(!sampleRect(box, stage, [0, 0, 5120, 2520], fb) &&
    !sampleRect({...box, x: 2200}, stage, fb.get_viewport4fv(), fb),
    'Skip other views and cards crossing framebuffer edges');
const scaled = sampleRect({x: 1670, y: 184, width: 304, height: 94}, {width: 2000, height: 600},
    [-3200, 0, 4000, 1200], fb);
check(scaled.x === 140 && scaled.y === 368 && scaled.width === 608 && scaled.height === 188,
    'Scale both the position and the sample size on a high-DPI view');
const actor = {
    ...box, opacity: 255, is_in_clone_paint: () => false,
    get_transformed_position() { return [this.x - 0.0001, this.y + 0.0001]; },
    connect(key, callback) { signals.set(key, callback); return key; },
    disconnect(key) { signals.delete(key); },
    queue_redraw() { redraws++; },
};
function paint(...rects) {
    const clip = {numRectangles: () => rects.length, getRectangle: i => rects[i]};
    signals.get('paint')(actor, {get_framebuffer: () => fb, get_redraw_clip: () => clip});
}
const strip = {...box, width: 4};
const other = {...box, y: 20};
attach(actor);
paint(other);
check(!draws && !copies.length && !pending.size, 'Unrelated damage does not copy, draw or schedule a frame');
paint(other, box);
paint(strip);
paint(strip);
check(draws === 3 && copies.length === 1 && pending.size === 1 && !redraws,
    'Partial damage reuses one complete texture and coalesces redraws');
for (const fn of pending) fn();
pending.clear();
paint(strip);
check(redraws === 1 && !pending.size, 'A second partial frame cannot start a redraw loop');
paint(box);
check(allocations === 1 && copies.length === 2, 'A full repaint refreshes the same texture');
actor.x -= 10;
paint({...strip, x: actor.x});
check(draws === 5 && pending.size === 1, 'Never replay a previous location after the card moves');
signals.get('destroy')();
check(!pending.size, 'Destroy cancels a pending background refresh');
signals.clear();
const detach = attach(actor);
paint({...strip, x: actor.x});
detach();
check(!signals.size && !pending.size, 'Closing a menu releases its paint handler and pending refresh');
const failed = attach(actor);
supported = false;
paint({...box, x: actor.x});
check(errors.length === 1 && !signals.has('paint') && draws === 5, 'A graphics error leaves the CSS card usable');
failed();
check(!signals.size, 'Detaching after graphics fallback is safe');
