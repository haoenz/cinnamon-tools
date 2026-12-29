// SPDX-License-Identifier: GPL-3.0-or-later
var MODULES = ['wifi', 'bluetooth', 'night', 'profile', 'media', 'volume', 'brightness', 'wired', 'vpn', 'mobile', 'displays', 'tray', 'microphone'];
var TILES = ['wifi', 'bluetooth', 'night', 'profile', 'microphone'];

// Ignore stale keys and append newly shipped controls without changing existing order.
function ordered(keys, saved) {
    return [...new Set([...(Array.isArray(saved) ? saved : []), ...keys])].filter(k => keys.includes(k));
}

function move(keys, key, delta) {
    const i = keys.indexOf(key);
    const next = keys.slice();
    if (i >= 0 && i + delta >= 0 && i + delta < next.length) {
        next.splice(i, 1);
        next.splice(i + delta, 0, key);
    }
    return next;
}

// Reordering running apps should not discard the positions of apps that are closed.
function moveTray(saved, running, key, delta) {
    const next = move(running, key, delta);
    const all = [...new Set([...saved, ...running])];
    let i = 0;
    return all.map(name => running.includes(name) ? next[i++] : name);
}

function toggle(keys, key) {
    return keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key];
}

function moduleOrder(keys) {
    if (Array.isArray(keys) && keys.includes('tray') && !keys.includes('displays')) {
        keys = keys.slice();
        keys.splice(keys.indexOf('tray'), 0, 'displays');
    }
    const next = Array.isArray(keys) ? keys.slice() : [];
    for (const [key, before] of [['media', 'volume'], ['wired', 'displays'], ['vpn', 'displays'], ['mobile', 'displays']])
        if (!next.includes(key) && next.includes(before)) next.splice(next.indexOf(before), 0, key);
    return ordered(MODULES, next);
}

function rows(keys, hidden) {
    const result = [];
    for (const key of moduleOrder(keys)) {
        if (hidden.includes(key)) continue;
        const last = result[result.length - 1];
        if (last && last.length === 1 && TILES.includes(last[0]) && TILES.includes(key))
            last.push(key);
        else result.push([key]);
    }
    return result;
}

function trayName(name) {
    return (name || '').replace(/^org\.x\.StatusIcon\./i, '').trim().toLowerCase();
}

function menuLabel(text) {
    return text.replace(/\s*\(_[A-Za-z0-9]\)(?=…?$)/u, '').replace(/_(.)/gu, '$1');
}

function percent(value) {
    return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

// A hidden actor is still owned by its original applet. Track only our own changes.
var Visibility = class Visibility {
    constructor() {
        this.hidden = new Map();
    }

    sync(targets) {
        for (const [actor, visible] of this.hidden) {
            if (!targets.has(actor)) {
                this.hidden.delete(actor);
                if (!actor.is_finalized() && visible()) actor.show();
            }
        }
        for (const [actor, visible] of targets) {
            if (actor.is_finalized()) continue;
            if (actor.visible) {
                this.hidden.set(actor, visible);
                actor.hide();
            }
        }
    }
};
