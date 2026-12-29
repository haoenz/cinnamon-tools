// SPDX-License-Identifier: GPL-3.0-or-later
// The queue contains Cinnamon Notification objects. Replaces use object identity.
function sourceKey(source) {
    const id = source.app?.get_id() || source.desktopEntryHint;
    if (id) return 'id:' + id.replace(/\.desktop$/, '');
    const name = (source.title || source.initialTitle || '').trim();
    return name ? 'name:' + name : source;
}

// WeChat's desktop notification supplies a display name, not a conversation
// ID. Keep the original title intact, including punctuation and internal spaces.
const WECHAT = /^(?:(?:com\.tencent\.)?(?:wechat|weixin)|wechat-work|微信)(?:\.desktop)?$/i;
const PRIVATE = /^(?:(?:你)?收到(?:了)?一条新?消息|(?:收到)?新消息|you (?:have )?received a (?:new )?message|you have a new message|new message)[。.!！]?$/i;

function conversationKey(source, title) {
    const app = source.desktopEntryHint || source.app?.get_id() || source.title;
    const name = (title || '').trim();
    if (!WECHAT.test(app) || !name || WECHAT.test(name) || PRIVATE.test(name)) return null;
    return name;
}

// Only WeChat is grouped. Keep its conversations together at the newest
// WeChat entry, leaving the other apps in the applet's preferred order.
function history(entries, newestFirst) {
    const chats = new Map(), others = [], messages = [];
    for (const entry of entries) {
        const n = entry.notification;
        const key = conversationKey(n.source, n._titleLabel.clutter_text.text);
        if (key === null) others.push({key, items: [entry]});
        else messages.push({key, entry, index: others.length, time: n._timestamp.getTime()});
    }
    if (newestFirst) others.reverse();
    if (!messages.length) return others;
    // Native history is oldest first. Break timestamp ties by arrival order.
    messages.reverse().sort((a, b) => b.time - a.time);
    for (const {key, entry} of messages) {
        if (!chats.has(key)) chats.set(key, {key, items: []});
        chats.get(key).items.push(entry);
    }
    const index = messages[0].index;
    others.splice(newestFirst ? others.length - index : index, 0, ...chats.values());
    return others;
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
