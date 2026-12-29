// SPDX-License-Identifier: GPL-3.0-or-later
const {Gio, GLib} = imports.gi;
const Mpris = imports.misc.mprisPlayer;
const PLAYER = 'org.mpris.MediaPlayer2.Player';

function clock(seconds) {
    const n = Math.max(0, Math.floor(seconds || 0));
    const pad = s => String(s).padStart(2, '0');
    return (n >= 3600 ? Math.floor(n / 3600) + ':' + pad(Math.floor(n / 60) % 60) : Math.floor(n / 60)) +
        ':' + pad(n % 60);
}

function nextLoop(mode) {
    return {None: 'Playlist', Playlist: 'Track', Track: 'None'}[mode];
}

function launchers() {
    const apps = new Map();
    for (const mime of ['audio/mpeg', 'audio/ogg', 'audio/flac', 'video/mp4', 'x-scheme-handler/spotify']) {
        for (const app of Gio.AppInfo.get_all_for_type(mime) || []) {
            if (app.should_show()) apps.set(app.get_id(), app);
        }
    }
    return [...apps.values()].sort((a, b) => a.get_display_name().localeCompare(b.get_display_name()));
}

// Cinnamon owns the player manager and its proxies. Subscribe only while visible.
var Media = class Media {
    constructor(owner) {
        this.owner = owner;
        this.listeners = [];
        this.players = [];
    }

    watch(open) {
        if (!open) {
            this.release();
            this.players = [];
            this.current = null;
            this.manager = null;
            return;
        }
        if (this.manager) return;
        this.manager = Mpris.getMprisPlayerManager();
        this.bind();
    }

    release() {
        for (const remove of this.listeners) remove();
        this.listeners = [];
        this.reset();
    }

    listen(obj, signal, handler) {
        const id = obj.connect(signal, handler);
        this.listeners.push(() => obj.disconnect(id));
    }

    bind() {
        this.release();
        const refresh = () => { this.bind(); this.owner.change('media'); };
        for (const signal of ['player-added', 'player-removed']) this.listen(this.manager, signal, refresh);
        this.players = this.manager.getPlayers().filter(p => p.isReady());
        if (!this.players.some(p => p.getOwner() === this.choice)) this.choice = null;
        for (const p of this.players) {
            const change = () => { this.select(); this.owner.change('media'); };
            for (const event of ['status-changed', 'metadata-changed', 'capabilities-changed'])
                this.listen(p, event, change);
            const proxy = p.getMediaServerPlayerProxy();
            if (!proxy) continue;
            const id = proxy.connectSignal('Seeked', (_o, _s, [position]) => {
                if (p === this.current) this.setTime(position);
            });
            this.listeners.push(() => proxy.disconnectSignal(id));
            this.listen(proxy, 'g-properties-changed', (_o, properties) => {
                const updated = properties.deep_unpack();
                if (updated.Shuffle || updated.LoopStatus || updated.Rate) change();
            });
        }
        this.select();
    }

    select() {
        this.current = this.players.find(p => p.getOwner() === this.choice) ||
            this.players.find(p => p.isPlaying()) || this.players.find(p => p.isPaused()) || this.players[0];
        this.reset();
    }

    choose(player) {
        if (!this.players.includes(player)) return;
        this.choice = player.getOwner();
        this.select();
        this.owner.change('media');
    }

    reset() {
        this.position = this.when = this.requested = 0;
        this.token = {};
    }

    setTime(microseconds) {
        this.token = {};
        this.position = Math.max(0, microseconds / 1000000);
        this.when = GLib.get_monotonic_time();
        this.requested = this.when;
    }

    progress() {
        const p = this.current;
        if (!p || p.isStopped() || !p.getLength()) return 0;
        const now = GLib.get_monotonic_time();
        if (!this.requested || now - this.requested > 3000000) {
            this.requested = now;
            const token = this.token = {};
            this.owner.call('session', p.getOwner(), '/org/mpris/MediaPlayer2',
                'org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', [PLAYER, 'Position']),
                v => { if (token === this.token) this.setTime(v.unpack()); }, () => {});
        }
        const rate = p.getMediaServerPlayerProxy()?.Rate ?? 1;
        const elapsed = p.isPlaying() && this.when ? (now - this.when) / 1000000 * rate : 0;
        return Math.max(0, Math.min(p.getLengthSeconds(), this.position + elapsed));
    }

    seek(player, track, fraction) {
        if (player !== this.current || !player.canSeek() || !player.getLength() || track !== player.getTrackId()) return;
        const target = Math.round(player.getLength() * Math.min(1, Math.max(0, fraction)));
        if (track && track.startsWith('/')) player.setPosition(track, target);
        else player.seek(target - Math.round(this.progress() * 1000000));
        this.setTime(target);
    }
};
