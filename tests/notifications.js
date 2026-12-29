// SPDX-License-Identifier: GPL-3.0-or-later
const dir = 'extensions/notification-plus@haoenz/files/notification-plus@haoenz';
imports.searchPath.unshift(dir);
const Groups = imports.groups;
const {GLib} = imports.gi;
const code = imports.byteArray.toString(GLib.file_get_contents(dir + '/extension.js')[1]);

function check(ok, name) {
    if (!ok) throw new Error(name);
    print('OK  ' + name);
}
check(Groups.heading('消息', '林夏', true).title === '消息 · 林夏' &&
    Groups.heading('邮件', '邮件', true).title === '邮件' &&
    Groups.heading('Calendar', 'Planning meeting in ten minutes', true).source === 'Calendar' &&
    Groups.heading('Mail', 'Mail: inbox', true).source === '', 'Adaptive headings avoid repeated app names');
check(Groups.sourceKey({app: {get_id: () => 'org.test.Editor.desktop'}}) ===
    Groups.sourceKey({desktopEntryHint: 'org.test.Editor'}) &&
    Groups.sourceKey({title: 'Chat'}) !== Groups.sourceKey({title: 'Calendar'}), 'Group by application with a title fallback');

const wechat = {title: 'WeChat', desktopEntryHint: 'wechat'};
check([wechat, {app: {get_id: () => 'com.tencent.WeChat.desktop'}}, {title: '微信'},
    {desktopEntryHint: 'wechat-work.desktop'}].every(s => Groups.conversationKey(s, ' 甲：A  B ') === '甲：A  B') &&
    Groups.conversationKey({title: 'WeChat', desktopEntryHint: 'org.test.Mail'}, '甲') === null,
    'Match WeChat sources and preserve punctuation and spaces in conversation titles');
check(['', '  ', 'WeChat', '微信', '你收到了一条消息', '你收到了一条新消息。', 'You have a new message.']
    .every(title => Groups.conversationKey(wechat, title) === null), 'Keep generic and private notifications separate');
function message(title, time) {
    return {notification: {source: wechat, _titleLabel: {clutter_text: {text: title}}, _timestamp: new Date(time)}};
}
const earlier = message('甲', 1), newer = message('甲', 3), tied = message('乙', 3);
const hidden = message('微信', 4);
const chats = Groups.history([newer, earlier, tied, hidden, message('微信', 5)], false);
check(chats.length === 4 && chats[0].items[0] === tied && chats[1].items[0] === newer &&
    chats[1].items[1] === earlier && chats[2].items[0] === hidden,
    'Use notification timestamps, then arrival order, without merging private notifications');

const bounds = {x: -1440, y: 35, width: 1440, height: 865};
const sizes = [[380, 80], [380, 100], [380, 135]];
const top = Groups.positions(bounds, sizes, false, 1);
const bottom = Groups.positions(bounds, sizes, true, 1);
check(top[0][0] === -398 && top[0][1] === 49 && top[1][1] === 139 &&
    bottom[0][1] === 806 && bottom[1][1] === 696 && bottom[2][1] === 551,
    'Top and bottom stacking on an offset display');
check(Groups.monitorIndex('active-screen', 2, 1, 0, 3) === 0 &&
    Groups.monitorIndex('fixed-screen', 3, 1, 0, 3) === 2 &&
    Groups.monitorIndex('fixed-screen', 4, 1, 0, 3) === 1, 'Monitor choice and disconnected display fallback');

// Simulate the Cinnamon tray, a monotonic clock and notification signals.
class Signals {
    constructor() { this.callbacks = new Map(); }
    connect(name, fn) { this.callbacks.set(fn, name); return fn; }
    disconnect(fn) { this.callbacks.delete(fn); }
    emit(name, ...args) {
        for (const [fn, key] of this.callbacks) if (key === name) fn(this, ...args);
    }
}
let time = 0;
let id = 0;
const jobs = new Map();
function timer(ms, fn) { jobs.set(++id, {at: time + ms, fn}); return id; }
function advance(ms) {
    const end = time + ms;
    while (true) {
        const next = [...jobs].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        jobs.delete(next[0]);
        time = next[1].at;
        next[1].fn();
    }
    time = end;
}
const clock = {get_monotonic_time: () => time * 1000, timeout_add: (_, ms, fn) => timer(ms, fn),
    idle_add: (_, fn) => timer(0, fn), source_remove: key => jobs.delete(key)};
let active = 0;
class Card {
    constructor() {
        this.actor = {hover: false, get_preferred_height: () => [80, 80]};
        active++;
    }
    draw(width) { this.actor.width = width; }
    setBlur(enabled) { this.blur = enabled; }
    place() {}
    leave(fn) { this.end = timer(160, fn); }
    destroy() { jobs.delete(this.end); active--; }
}
let enabled = true;
const settings = Object.assign(new Signals(), {
    get_boolean: key => key === 'display-notifications' ? enabled : false,
    get_string: () => 'primary-screen', get_int: () => 4,
});
const layoutManager = Object.assign(new Signals(), {monitors: [{}], primaryMonitor: {index: 0},
    currentMonitor: {index: 0}, getWorkAreaForMonitor: () => bounds, _chrome: {modifyActorParams() {}}});
const saved = [];
const original = () => {};
const tray = {settings, _notificationQueue: [], _notificationsEnabled: true, _isAppEnabled: s => !s.muted,
    _showNotification: original, _updateState() { if (this._notificationQueue.length) this._showNotification(); },
    emit(name, n) { if (name === 'notify-applet-update') saved.push(n); }};
const Tray = {extensionsHandlingNotifications: 1, Urgency: {HIGH: 2, CRITICAL: 3},
    NOTIFICATION_CRITICAL_TIMEOUT_WITH_APPLET: 10, NotificationDestroyedReason: {DISMISSED: 2, EXPIRED: 1}};
let sounds = 0;
class ExtensionSettings extends Signals {
    getValue(key) { return this[key] ?? true; }
    toggle(key) { this[key] = !this.getValue(key); this.emit('settings-changed'); }
    finalize() { this.callbacks.clear(); }
}
class Centers {
    constructor(changed) { this.changed = changed; }
    show(active) { this.active = active; this.changed(); }
    setBlur(enabled) { this.blur = enabled; }
    stop() { this.stopped = true; }
}
const api = new Function('imports', 'global', code + '\nreturn {enable, disable};')({
    gi: {GLib: clock}, ui: {settings: {ExtensionSettings}, messageTray: Tray,
        main: {messageTray: tray, layoutManager, soundManager: {play() { sounds++; }}},
        extension: {getCurrentExtension: () => ({imports: {groups: Groups, card: {Card}, center: {Centers}}})}},
}, {ui_scale: 1, logError(error) { throw error; }});
function send(n) {
    tray._notificationQueue.push(n);
    tray._notificationQueue.sort((a, b) => b.urgency - a.urgency);
    tray._updateState();
    return n;
}
function post(title, urgent = false) {
    return send(Object.assign(new Signals(), {source: {title}, urgency: urgent ? 3 : 1, silent: !urgent,
        destroy() { this._destroyed = true; this.emit('destroy'); }}));
}
const extension = api.enable();
const stack = extension.banners;
const center = {ignoreTransientNotifications: true};
const existing = [post('Chat'), post('Chat'), post('Tasks'), post('Mail'), post('Waiting')];
extension.centers.show(center);
check(!active && !stack.groups.length && !tray._notificationQueue.length && !stack.handlers.size &&
    existing.every(n => saved.filter(s => s === n).length === 1),
    'Opening the center transfers visible and overflow banners exactly once');
const silent = post('Silent');
const audible = send(Object.assign(new Signals(), {source: {title: 'Sound'}, urgency: 1, silent: false}));
check(!active && saved.includes(silent) && saved.includes(audible) && sounds === 1,
    'New arrivals go straight to history with the original sound policy');
const transient = send(Object.assign(new Signals(), {source: {title: 'Transient'}, urgency: 1, isTransient: true}));
const warning = post('Warning', true);
check(active === 2 && stack.find(transient) && stack.find(warning), 'Never lose ignored transients or suppress critical warnings');
extension.centers.show(null);
const regular = post('Warning');
extension.centers.show(center);
check(stack.find(warning)?.items.length === 1 && saved.includes(regular) && !saved.includes(warning),
    'Opening the center splits a mixed card without dismissing its critical item');
extension.centers.show(null);
advance(10500);
check(!active && !stack.handlers.size && !tray._notificationQueue.length && saved.filter(n => n === audible).length === 1,
    'Closing never replays ordinary notifications as banners');
const first = post('Chat'), other = post('Mail'), third = post('Music'), fourth = post('Calendar');
const latest = post('Chat');
const chat = stack.find(first);
check(active === 3 && chat.items.length === 2 && chat.counter === '1/2' &&
    tray._notificationQueue[0] === fourth, 'Three cards, queued overflow and same-app coalescing');
send(latest);
check(chat.items.length === 2 && latest.callbacks.size === 2, 'Updating an existing notification does not add a copy');
chat.next();
check(chat.current === first && chat.counter === '2/2', 'Browse earlier notifications');
stack.dismiss(chat);
check(first._destroyed && chat.current === latest && chat.items.length === 1, 'Close only the selected item');
advance(1200);
chat.card.actor.hover = true;
stack.pause(chat);
const arrived = post('Chat');
check(chat.current === latest && chat.counter === '2/2', 'A hovered action stays attached to its notification');
advance(5000);
check(!saved.includes(latest) && saved.includes(other) && saved.includes(third) &&
    stack.find(fourth) && active === 2, 'Expiry sends originals to history and opens the next card');
chat.card.actor.hover = false;
stack.resume(chat);
advance(3999);
check(stack.find(latest) && !saved.includes(latest), 'Another arrival renews the group timeout during hover');
advance(1);
check(saved.includes(latest) && saved.includes(arrived) && !saved.includes(first), 'Group entries retain separate history');
advance(200);
const timed = post('Timer');
const timedGroup = stack.find(timed);
advance(1500);
timedGroup.card.actor.hover = true;
stack.pause(timedGroup);
advance(6000);
timedGroup.card.actor.hover = false;
stack.resume(timedGroup);
advance(2499);
check(stack.find(timed) && !saved.includes(timed), 'Hover pauses the countdown');
advance(1);
check(saved.includes(timed), 'Leaving a card resumes the exact remaining duration');
advance(200);
const oldest = post('Old');
const second = post('Second');
post('Third');
tray._busy = true;
const waiting = post('Second');
const urgent = post('Urgent', true);
check(stack.find(urgent) && saved.includes(oldest) && stack.find(second).current === second &&
    tray._notificationQueue[0] === waiting, 'A critical arrival can preempt a card while normal updates wait');
tray._busy = false;
tray._updateState();
advance(9999);
check(stack.find(urgent) && saved.includes(waiting), 'Critical notifications outlast normal ones');
advance(201);
check(saved.includes(urgent) && !active, 'Critical timeout hands off to the notification applet');
Tray.extensionsHandlingNotifications = 0;
const pinned = post('Pinned', true);
advance(60000);
check(stack.find(pinned) && !saved.includes(pinned), 'Without a history applet a critical notification stays visible');
pinned.destroy();
advance(200);
Tray.extensionsHandlingNotifications = 1;
const resident = post('Resident');
resident.resident = true;
const companion = post('Resident');
const residentCard = stack.find(resident).card;
// Focusing an app clears its non-resident notifications in Cinnamon.
companion.destroy();
check(stack.find(resident).current === resident && stack.find(resident).card === residentCard &&
    stack.find(resident).counter === '1/1' && !stack.leaving.size,
    'Clearing non-resident messages keeps the surviving card on screen');
resident.emit('done-displaying');
check(saved.includes(resident) && !resident._destroyed, 'Resident actions preserve history');
advance(200);
post('First'); post('Second'); post('Third'); post('Fourth');
enabled = false;
settings.emit('changed', 'display-notifications');
advance(200);
check(!active && !tray._notificationQueue.length && !stack.handlers.size, 'Disabling notifications drains waiting items');
enabled = true;
const last = post('Last');
const prefs = extension.preferences, centers = extension.centers;
prefs.toggle('blur');
check(!stack.blur && !stack.find(last).card.blur && !centers.blur,
    'Changing blur updates a visible banner and the center together');
prefs.toggle('center');
check(centers.stopped && !extension.centers && stack.find(last) && tray._showNotification === stack.hook,
    'The native center can coexist with enhanced banners');
prefs.toggle('center');
prefs.toggle('banners');
check(saved.includes(last) && !active && !extension.banners && tray._showNotification === original &&
    extension.centers && !extension.centers.blur, 'Restore native banners without losing messages or disabling center styling');
prefs.toggle('banners');
post('Reenabled');
check(active === 1 && settings.callbacks.size === 1 && layoutManager.callbacks.size === 1,
    'Re-enabling banners installs a single hook');
api.disable();
check(!active && !jobs.size && !extension.banners.handlers.size && !settings.callbacks.size &&
    extension.centers.stopped && !prefs.callbacks.size &&
    !layoutManager.callbacks.size && tray._showNotification === original, 'Disable restores the tray and releases actors, handlers and timers');
