// SPDX-License-Identifier: GPL-3.0-or-later
// The queue contains Cinnamon Notification objects. Replaces use object identity.
function sourceKey(source) {
    const id = source.app?.get_id() || source.desktopEntryHint;
    if (id) return 'id:' + id.replace(/\.desktop$/, '');
    const name = (source.title || source.initialTitle || '').trim();
    return name ? 'name:' + name : source;
}

function heading(app, title, hasBody) {
    app = (app || '').replace(/\s+/g, ' ').trim();
    title = (title || '').replace(/\s+/g, ' ').trim();
    if (!app || !title || title === app || title.startsWith(app + ' · ') ||
        title.startsWith(app + '：') || title.startsWith(app + ': '))
        return {source: '', title: title || app};
    // A short sender fits beside the app. Reserve a full line for longer titles.
    const units = Array.from(app + title).reduce((n, ch) => n + (ch.charCodeAt(0) < 128 ? 1 : 2), 0);
    if (hasBody && units <= 19)
        return {source: '', title: app + ' · ' + title};
    return {source: app, title};
}

var Group = class Group {
    constructor(key) {
        this.key = key;
        this.items = [];
        this.current = null;
    }

    add(item, hovered) {
        // Preserve arrival order for the history applet, even while browsing.
        if (!this.items.includes(item)) this.items.push(item);
        if (!this.current || !hovered) this.current = item;
    }

    next() {
        const index = this.items.indexOf(this.current);
        this.current = this.items[(index + this.items.length - 1) % this.items.length];
    }

    remove(item) {
        const i = this.items.indexOf(item);
        if (i < 0) return;
        this.items.splice(i, 1);
        if (this.current === item) this.current = this.items[this.items.length - 1] || null;
    }

    get counter() {
        return (this.items.length - this.items.indexOf(this.current)) + '/' + this.items.length;
    }
};

function monitorIndex(mode, number, primary, active, count) {
    if (mode === 'active-screen') return active;
    if (mode === 'fixed-screen' && number >= 1 && number <= count) return number - 1;
    return primary;
}

// Newest first. Work areas already exclude panels and can have negative origins.
function positions(area, sizes, bottom, scale) {
    const gap = 10 * scale;
    let edge = bottom ? area.y + area.height - 14 * scale : area.y + 14 * scale;
    return sizes.map(([width, height]) => {
        const x = area.x + area.width - width - 18 * scale;
        const y = bottom ? edge - height : edge;
        edge += (height + gap) * (bottom ? -1 : 1);
        return [Math.round(x), Math.round(y)];
    });
}
