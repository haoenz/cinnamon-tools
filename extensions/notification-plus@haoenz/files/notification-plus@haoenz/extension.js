// SPDX-License-Identifier: GPL-3.0-or-later
const {GLib} = imports.gi;
const Main = imports.ui.main;
const Tray = imports.ui.messageTray;
const Me = imports.ui.extension.getCurrentExtension();
const Groups = Me.imports.groups;
const {Card} = Me.imports.card;
const {Centers} = Me.imports.center;
const LIMIT = 3;
let instance = null;

function init(meta) {
    // Use the installer’s catalog revision to avoid stale translations on reload.
    const folder = GLib.build_filenamev([meta.path, 'locale', meta.version]);
    const current = folder + '/current';
    const revision = GLib.file_test(current, GLib.FileTest.IS_REGULAR) &&
        imports.byteArray.toString(GLib.file_get_contents(current)[1]);
    const locale = revision && /^[0-9a-f]{16}$/.test(revision) ? folder + '/' + revision
        : GLib.get_home_dir() + '/.local/share/locale';
    imports.gettext.bindtextdomain(meta.uuid, locale);
}

function enable() {
    if (!instance) {
        instance = new NotificationPlus();
        try { instance.sync(); }
        catch (error) { disable(); throw error; }
    }
    return instance;
}

function disable() {
    const active = instance;
    instance = null;
    active?.stop();
}

class NotificationPlus {
    constructor() {
        this.preferences = new imports.ui.settings.ExtensionSettings({}, Me.uuid);
        this.preferences.connect('settings-changed', () => this.sync());
    }

    sync() {
        const blur = this.preferences.getValue('blur');
        if (this.preferences.getValue('banners')) {
            if (!this.banners) {
                this.banners = new Banners(Main.messageTray);
                this.banners.start();
            }
            this.banners.blur = blur;
            for (const g of this.banners.groups) g.card.setBlur(blur);
        } else {
            this.banners?.stop();
            this.banners = null;
        }

        if (this.preferences.getValue('center')) {
            if (!this.centers) this.centers = new Centers(() => this.syncCenter());
            this.centers.setBlur(blur);
        } else {
            this.centers?.stop();
            this.centers = null;
        }
        this.syncCenter();
    }

    syncCenter() {
        this.banners?.setCenter(this.centers?.active);
    }

    stop() {
        this.preferences.finalize();
        this.centers?.stop();
        this.banners?.stop();
    }
}

function critical(n) {
    return n.urgency === Tray.Urgency.CRITICAL;
}

class Banners {
    constructor(tray) {
        this.tray = tray;
        this.settings = tray.settings;
        this.groups = [];
        this.leaving = new Set();
        this.handlers = new Map();
        this.signals = [];
        this.pending = 0;
    }

    start() {
        const tray = this.tray;
        if (!Array.isArray(tray._notificationQueue) || typeof tray._showNotification !== 'function' ||
            typeof tray._updateState !== 'function' || typeof tray._isAppEnabled !== 'function')
            throw new Error('Notification Plus needs Cinnamon 6.8 MessageTray');
        // Hook only the presentation step on this tray. Cinnamon still performs
        // application filtering, urgency sorting, replacement and presence checks.
        this.previous = Object.getOwnPropertyDescriptor(tray, '_showNotification');
        this.hook = () => this.drain();
        tray._showNotification = this.hook;
        const connect = (obj, name, cb) => this.signals.push([obj, obj.connect(name, cb)]);
        connect(Main.layoutManager, 'monitors-changed', () => this.layout());
        connect(this.settings, 'changed', (settings, key) => {
            if (key === 'display-notifications' && !this.settings.get_boolean(key)) {
                const queued = tray._notificationQueue.splice(0);
                for (const g of [...this.groups]) this.finish(g, false);
                for (const n of queued) this.history(n);
            } else if (key === 'fullscreen-notifications') {
                for (const g of this.groups) this.syncFullscreen(g);
            } else if (['bottom-notifications', 'notification-screen-display', 'notification-fixed-screen'].includes(key)) {
                this.layout();
            }
        });
    }

    stop() {
        this.stopped = true;
        if (this.hook && this.tray._showNotification === this.hook) {
            if (this.previous) Object.defineProperty(this.tray, '_showNotification', this.previous);
            else delete this.tray._showNotification;
        }
        if (this.pending) GLib.source_remove(this.pending);
        this.pending = 0;
        for (const [obj, id] of this.signals) obj.disconnect(id);
        this.signals = [];
        for (const g of [...this.groups]) this.finish(g, false);
        for (const card of this.leaving) card.destroy();
        this.leaving.clear();
        this.tray._updateState();
    }

    wake() {
        if (this.stopped || this.pending) return;
        this.pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.pending = 0;
            this.tray._updateState();
            return GLib.SOURCE_REMOVE;
        });
    }

    toHistory(n) {
        // Never swallow a transient that the applet would discard.
        return this.center && !critical(n) && !(n.isTransient && this.center.ignoreTransientNotifications);
    }

    setCenter(applet) {
        if (this.center === applet) return;
        this.center = applet;
        if (!applet) return;
        for (const card of this.leaving) card.destroy();
        this.leaving.clear();
        for (const g of [...this.groups]) {
            const items = g.items.filter(n => this.toHistory(n));
            if (items.length === g.items.length) {
                this.finish(g, false);
            } else if (items.length) {
                // Critical and ordinary messages can share the same card.
                for (const n of items) this.detach(n);
                this.refresh(g);
                for (const n of items) this.history(n);
            }
        }
        // Drain overflow before the first layout, even if there were no cards.
        this.tray._updateState();
    }

    drain() {
        if (this.draining || this.stopped) return;
        this.draining = true;
        const queue = this.tray._notificationQueue;
        try {
            while (queue.length) {
                const full = this.groups.length + this.leaving.size >= LIMIT;
                let index = 0;
                if (full) {
                    // Leave overflow in Cinnamon's queue, but merge new arrivals
                    // with visible groups even if another app is waiting.
                    index = queue.findIndex(n => (!this.tray._busy || critical(n)) &&
                        (this.toHistory(n) || this.find(n)));
                    if (index < 0 && critical(queue[0]) && Tray.extensionsHandlingNotifications > 0) {
                        const old = this.groups.find(g => !g.items.some(critical) && !g.card.actor.hover);
                        if (old) { this.finish(old, false); continue; }
                    }
                    if (index < 0) break;
                }
                const n = queue[index];
                if (this.tray._busy && !critical(n)) break;
                queue.splice(index, 1);
                if (n._destroyed) continue;
                if (!this.tray._notificationsEnabled || !this.tray._isAppEnabled(n.source)) {
                    n.destroy(Tray.NotificationDestroyedReason.DISMISSED);
                    continue;
                }
                try {
                    this.present(n);
                } catch (error) {
                    // Keep the native banner available if the shell API changes.
                    global.logError(error);
                    if (this.handlers.has(n)) this.detach(n);
                    if (!n._destroyed) queue.unshift(n);
                    disable();
                    return;
                }
            }
        } finally {
            this.draining = false;
        }
    }

    find(n) {
        const key = Groups.sourceKey(n.source);
        return this.groups.find(g => g.key === key || g.items.includes(n));
    }

    present(n) {
        if (this.toHistory(n)) {
            const handler = this.handlers.get(n);
            if (handler) this.removed(handler.g, n);
            this.history(n);
            this.playSound(n);
            return;
        }
        let g = this.find(n);
        if (!g) {
            g = new Groups.Group(Groups.sourceKey(n.source));
            g.fullscreen = critical(n) || this.settings.get_boolean('fullscreen-notifications');
            g.card = new Card(this, g, g.fullscreen);
            this.groups.push(g);
        }
        if (!this.handlers.has(n)) {
            const destroyed = n.connect('destroy', () => this.removed(g, n));
            const done = n.connect('done-displaying', () => {
                if (n.resident && g.items.includes(n)) {
                    this.removed(g, n);
                    this.history(n);
                }
            });
            this.handlers.set(n, {g, destroyed, done});
        }
        g.add(n, g.card.actor.hover || (g.current && critical(g.current) && !critical(n)));
        if (critical(n) && !g.card.actor.hover) g.current = n;
        this.refresh(g);
        this.playSound(n);
    }

    playSound(n) {
        if (!n.silent || n.urgency >= Tray.Urgency.HIGH) Main.soundManager.play('notification');
    }

    area() {
        const lm = Main.layoutManager;
        const i = Groups.monitorIndex(this.settings.get_string('notification-screen-display'),
            this.settings.get_int('notification-fixed-screen'), lm.primaryMonitor.index,
            lm.currentMonitor.index, lm.monitors.length);
        return lm.getWorkAreaForMonitor(i);
    }

    syncFullscreen(g) {
        const fullscreen = critical(g.current) || this.settings.get_boolean('fullscreen-notifications');
        if (g.fullscreen !== fullscreen) {
            Main.layoutManager._chrome.modifyActorParams(g.card.actor, {visibleInFullscreen: fullscreen});
            g.fullscreen = fullscreen;
        }
    }

    refresh(g) {
        const urgent = g.items.some(critical);
        this.syncFullscreen(g);
        const width = Math.min(380 * global.ui_scale, this.area().width - 36 * global.ui_scale);
        g.card.draw(width, critical(g.current));
        this.layout();
        this.pause(g);
        g.left = urgent ? (Tray.extensionsHandlingNotifications > 0 ?
            Tray.NOTIFICATION_CRITICAL_TIMEOUT_WITH_APPLET * 1000 : Infinity) :
            this.settings.get_int('notification-duration') * 1000;
        this.resume(g);
    }

    layout() {
        if (this.stopped || !this.groups.length) return;
        const ordered = [...this.groups].reverse();
        const sizes = ordered.map(g => {
            const a = g.card.actor;
            return [a.width, a.get_preferred_height(a.width)[1]];
        });
        const bottom = this.settings.get_boolean('bottom-notifications');
        const points = Groups.positions(this.area(), sizes, bottom, global.ui_scale);
        ordered.forEach((g, i) => g.card.place(...points[i], bottom));
    }

    pause(g) {
        if (!g.timer) return;
        GLib.source_remove(g.timer);
        g.timer = 0;
        g.left = Math.max(1, g.deadline - Math.floor(GLib.get_monotonic_time() / 1000));
    }

    resume(g) {
        if (this.stopped || !this.groups.includes(g) || g.card.actor.hover ||
            g.timer || !Number.isFinite(g.left)) return;
        g.deadline = Math.floor(GLib.get_monotonic_time() / 1000) + g.left;
        g.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, g.left, () => {
            g.timer = 0;
            this.finish(g, true);
            return GLib.SOURCE_REMOVE;
        });
    }

    detach(n) {
        const handler = this.handlers.get(n);
        if (!handler) return;
        this.handlers.delete(n);
        handler.g.remove(n);
        n.disconnect(handler.destroyed);
        n.disconnect(handler.done);
    }

    removed(g, n) {
        this.detach(n);
        if (g.current) this.refresh(g);
        else this.finish(g, true);
    }

    dismiss(g) {
        g.current?.destroy(Tray.NotificationDestroyedReason.DISMISSED);
    }

    history(n) {
        if (n._destroyed) return;
        if (Tray.extensionsHandlingNotifications > 0) this.tray.emit('notify-applet-update', n);
        else if (n.isTransient) n.destroy(Tray.NotificationDestroyedReason.EXPIRED);
    }

    finish(g, animate) {
        const i = this.groups.indexOf(g);
        if (i < 0) return;
        this.groups.splice(i, 1);
        this.pause(g);
        const items = [...g.items];
        for (const n of items) this.detach(n);
        const card = g.card;
        if (animate) {
            this.leaving.add(card);
            card.leave(() => {
                this.leaving.delete(card);
                card.destroy();
                this.wake();
            });
        } else {
            card.destroy();
        }
        this.layout();
        for (const n of items) this.history(n);
        this.wake();
    }
}
