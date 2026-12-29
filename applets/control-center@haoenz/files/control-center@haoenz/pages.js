// SPDX-License-Identifier: GPL-3.0-or-later
const {Clutter, Gio, GLib, NM, St} = imports.gi;
const {Slider} = imports.ui.slider;
const {Tooltip} = imports.ui.tooltips;
const {box, label, icon, button, action, expand} = imports.ui.extension.getCurrentExtension().imports.widgets;
const {network: Network, power: Power, media: Media, wifi: Wifi} = imports.ui.extension.getCurrentExtension().imports;

function enabled(actor, on) {
    if (!on) {
        actor.reactive = actor.can_focus = false;
        actor.opacity = 96;
    }
    return actor;
}

function heading(title, subtitle, glyph) {
    const row = box('ctc-summary-line');
    row.add_child(icon(glyph, 21));
    const text = box('ctc-summary-text', true);
    text.add_child(label(title, 'ctc-name'));
    if (subtitle) text.add_child(label(subtitle, 'ctc-detail'));
    expand(row, text);
    return row;
}

function cover(player) {
    const uri = player.getProcessedArtUrl();
    // Delegate image loading to the desktop. Never fetch a track or guess a cover URL.
    if (uri && /^(file|https):\/\//i.test(uri)) {
        const file = Gio.File.new_for_uri(uri);
        return new St.Icon({gicon: new Gio.FileIcon({file}), icon_size: 48, y_align: Clutter.ActorAlign.CENTER,
            icon_type: St.IconType.FULLCOLOR});
    }
    return icon('audio-x-generic', 38);
}

var Pages = class Pages {
    constructor(view) {
        this.v = view;
        this.c = view.c;
        this.tr = view.tr;
    }

    toggle(parent, title, on, click, sensitive = true) {
        const row = box('ctc-inline');
        expand(row, label(title, 'ctc-name'));
        row.add_child(new imports.ui.popupMenu.Switch(!!on).actor);
        const desc = title + ' · ' + (on ? this.tr('On') : this.tr('Off'));
        const toggle = button(row, desc, click, 'ctc-inline-button');
        toggle.x_fill = true;
        parent.add_child(enabled(toggle, sensitive));
    }

    brightness() {
        const {v, c, tr: _} = this;
        const p = c.power;
        if (p.ambient) {
            const on = p.settings.get_boolean('ambient-enabled');
            this.toggle(v.body, _('Automatic brightness'), on,
                () => p.settings.set_boolean('ambient-enabled', !on), p.settings.is_writable('ambient-enabled'));
        }
        if (p.keyboard !== null) {
            v.body.add_child(label(v.names.keyboard, 'ctc-name'));
            const card = box('ctc-card ctc-levels', true);
            v.level(card, 'keyboard', null, true);
            v.body.add_child(card);
        }
    }

    power() {
        const {v, c, tr: _} = this;
        const devices = c.power.devices;
        const system = devices.filter(d => d.main);
        if (!system.length && c.battery) system.push(c.battery);
        if (!system.length) v.body.add_child(label(c.onBattery ? _('Battery') : _('AC power'), 'ctc-name'));
        for (const [index, b] of system.entries()) {
            const card = box('ctc-card ctc-inspector', true);
            const title = system.length > 1 ? _('Battery') + ' ' + (index + 1) : _('Battery');
            const row = heading(b.name || title, Power.status(b, _), Power.icon(b));
            if (b.level != null) row.add_child(label(b.level + '%', 'ctc-title'));
            card.add_child(row);
            if (b.health != null) v.wifiField(card, _('Battery health'), b.health + '%');
            if (Number.isInteger(b.cycles) && b.cycles >= 0) v.wifiField(card, _('Charge cycles'), String(b.cycles));
            if ([1, 2].includes(b.state) && b.rate > 0) v.wifiField(card, b.state === 1 ? _('Charging power') : _('Discharge power'),
                b.rate.toFixed(1) + ' W');
            for (const [field, value] of [[_('Energy remaining'), b.energy], [_('Full capacity'), b.full],
                [_('Design capacity'), b.design]])
                if (value > 0) v.wifiField(card, field, value.toFixed(1) + ' Wh');
            v.body.add_child(card);
        }
        const other = devices.filter(d => !d.main);
        for (const d of c.bluetooth?.devices || []) {
            if (d.connected && Number.isFinite(d.battery) && !other.some(b => b.name === d.name))
                other.push({name: d.name, level: d.battery});
        }
        if (other.length) {
            v.body.add_child(label(_('Device batteries'), 'ctc-name'));
            const card = box('ctc-card ctc-inspector', true);
            for (const d of other) {
                const state = {3: _('Low'), 4: _('Critical'), 6: _('Normal'), 7: _('High'), 8: _('Full')}[d.coarse];
                v.wifiField(card, d.name || _('Device'), state || (d.level != null ? d.level + '%' : _('Unknown')));
            }
            v.body.add_child(card);
        }
        v.link(v.names.brightness, 'display-brightness', () => v.show('brightness', 'power'));
        v.link(v.names.profile, 'battery', () => v.show('profile', 'power'));
        v.link(_('Power settings'), 'preferences-system', () => v.launch('cinnamon-settings', 'power'));
    }

    mediaCard(detail = false) {
        const {v, c, tr: _} = this;
        const m = c.media, p = m.current;
        if (!p?.getMediaServerPlayerProxy()) return;
        const card = box('ctc-card ctc-media', true);
        const top = box('ctc-media-head');
        const text = box('ctc-media-text', true);
        const artist = p.getArtist(), title = p.getTitle() || p.getIdentity();
        const source = [artist, p.getAlbum()].filter(Boolean).join(' · ') || p.getIdentity();
        text.add_child(label(title, 'ctc-name'));
        text.add_child(label(source, 'ctc-detail'));
        top.add_child(cover(p));
        expand(top, text);
        if (!detail) top.add_child(icon('go-next'));
        const caption = title + ' · ' + source;
        if (detail) card.add_child(top);
        else {
            const select = button(top, caption, () => v.show('media'), 'ctc-media-open');
            select.x_fill = true;
            new Tooltip(select, caption);
            card.add_child(select);
        }
        const proxy = p.getMediaServerPlayerProxy();
        const controls = box('ctc-transport');
        const add = (glyph, title, on, cb, selected = false) => {
            const b = action(glyph, title, () => {
                if (m.current === p && p.getMediaServerPlayerProxy()) cb();
            }, 'ctc-action' + (selected ? ' ctc-active' : ''));
            controls.add_child(enabled(b, on));
        };
        const loop = proxy.LoopStatus;
        if (typeof proxy.Shuffle === 'boolean')
            add('media-playlist-shuffle', _('Shuffle'), p.canControl(), () => {
                proxy.Shuffle = !proxy.Shuffle;
            }, proxy.Shuffle);
        add('media-skip-backward', _('Previous track'), p.canGoPrevious(), () => p.previous());
        add(p.isPlaying() ? 'media-playback-pause' : 'media-playback-start', p.isPlaying() ? _('Pause') : _('Play'),
            p.isPlaying() ? p.canPause() : p.canPlay(), () => p.isPlaying() ? p.pause() : p.play(), true);
        add('media-skip-forward', _('Next track'), p.canGoNext(), () => p.next());
        if (Media.nextLoop(loop)) {
            const text = {None: _('Repeat off'), Playlist: _('Repeat all'), Track: _('Repeat track')};
            add(loop === 'Track' ? 'media-playlist-repeat-song' : 'media-playlist-repeat', text[loop],
                p.canControl(), () => { proxy.LoopStatus = Media.nextLoop(loop); }, loop !== 'None');
        }
        if (detail) add('media-playback-stop', _('Stop'), p.canControl(), () => p.stop());
        controls.x_align = Clutter.ActorAlign.CENTER;
        card.add_child(controls);
        const length = p.getLengthSeconds();
        if (length > 0) {
            const line = box('ctc-timeline');
            const elapsed = label('0:00', 'ctc-detail');
            line.add_child(elapsed);
            const slider = new Slider(0);
            slider.actor.accessible_name = _('Playback position');
            slider.actor.add_style_class_name('ctc-slider');
            const track = p.getTrackId();
            let target = null;
            if (p.canSeek()) {
                slider.actor.can_focus = true;
                slider.connect('drag-begin', () => v.drag(true));
                slider.connect('value-changed', (_s, fraction) => {
                    elapsed.text = Media.clock(length * fraction);
                    if (v.dragging) target = fraction;
                    else m.seek(p, track, fraction);
                });
                slider.connect('drag-end', () => {
                    if (target !== null) m.seek(p, track, target);
                    target = null;
                    v.drag(false);
                });
            } else slider.actor.reactive = false;
            expand(line, slider.actor);
            line.add_child(label(Media.clock(length), 'ctc-detail'));
            card.add_child(line);
            const update = () => {
                if (p !== m.current || track !== p.getTrackId() || v.dragging) return;
                const time = m.progress();
                slider.setValue(Math.min(1, time / length));
                const value = Media.clock(time);
                if (value !== elapsed.text) elapsed.text = value;
            };
            v.sliders.push(update);
            update();
        }
        v.body.add_child(card);
    }

    media() {
        const {v, c, tr: _} = this;
        const m = c.media, p = m.current;
        if (p) {
            this.mediaCard(true);
            if (m.players.length > 1) {
                v.body.add_child(label(_('Choose player'), 'ctc-name'));
                for (const player of m.players) v.link(player.getIdentity() +
                    (player.getTitle() ? ' · ' + player.getTitle() : ''), 'audio-x-generic',
                    () => m.choose(player), player === p);
            }
            if (p.canRaise()) v.link(_('Open player') + ' · ' + p.getIdentity(), 'go-next', () => {
                p.raise();
                v.owner.menu.close(false);
            });
            if (p.canQuit()) v.link(_('Quit player') + ' · ' + p.getIdentity(), 'window-close', () => p.quit());
        } else v.body.add_child(label(_('No active player'), 'ctc-detail'));
        const apps = Media.launchers();
        if (apps.length) v.body.add_child(label(_('Launch player'), 'ctc-name'));
        for (const app of apps) v.link(app.get_display_name(), 'media-playback-start', () => {
            try {
                app.launch([], global.create_app_launch_context());
                v.owner.menu.close(false);
            } catch (e) { c.failure(e); }
        });
    }

    networkLink(key, parent = 'home') {
        const {v, c, tr: _} = this;
        const n = c.network;
        const active = key === 'vpn' ? n.tunnels().filter(t => t.active).map(t => t.active) :
            n.devices(key).map(d => d.get_active_connection()).filter(Boolean);
        const title = key === 'vpn' ? 'VPN' : v.names[key];
        const glyph = {vpn: 'network-vpn', wired: 'network-wired', mobile: 'network-cellular-connected'}[key];
        const unplugged = key === 'wired' && !n.devices(key).some(d => d.get_carrier());
        const detail = active.map(a => a.get_id()).join(' · ') || (unplugged ? _('Cable unplugged') : _('Not connected'));
        const row = heading(title, detail, glyph);
        row.add_child(icon('go-next'));
        const control = button(row, title, () => v.show(key, parent), 'ctc-card ctc-link');
        control.x_fill = true;
        v.body.add_child(control);
    }

    addressFields(card, device) {
        const {v, tr: _} = this;
        const ip = Wifi.ipInfo(device);
        for (const addr of ip.addresses) v.wifiField(card, addr.includes(':') ? 'IPv6' : 'IPv4', addr, true);
        for (const gateway of ip.gateways) v.wifiField(card, _('Gateway'), gateway, true);
        for (const dns of ip.dns) v.wifiField(card, 'DNS', dns, true);
    }

    networkDevice(device) {
        const {v, c, tr: _} = this;
        const n = c.network, type = Network.kind(device);
        const current = device.get_active_connection();
        const cable = type !== 'wired' || device.get_carrier();
        const mobileOff = type === 'mobile' && (!n.nm.wwan_hardware_enabled || !n.nm.wwan_enabled);
        const title = {wired: _('Ethernet'), pan: _('Bluetooth network'), mobile: _('Mobile broadband')}[type];
        const profiles = device.get_available_connections().filter(p => !Network.tunnel(p.get_connection_type()));
        const card = box('ctc-card ctc-inspector', true);
        let status = !cable ? _('Cable unplugged') : mobileOff ? _('Off') : _('Not connected');
        if (current) {
            status = current.get_id();
            if (device.state === NM.DeviceState.DEACTIVATING) status += ' · ' + _('Disconnecting…');
            else if (device.state !== NM.DeviceState.ACTIVATED) status += ' · ' + _('Connecting…');
        }
        if (device.state === NM.DeviceState.FAILED) status = _('Connection failed');
        card.add_child(heading(title + ' · ' + device.get_iface(), status,
            type === 'wired' ? 'network-wired' : type === 'pan' ? 'bluetooth' : 'network-cellular-connected'));
        if (type === 'wired' && cable && device.get_speed() > 0)
            v.wifiField(card, _('Link speed'), device.get_speed() + ' Mb/s');
        if (current) this.addressFields(card, device);
        v.body.add_child(card);
        if (current && !n.pending)
            v.link(_('Disconnect') + ' · ' + current.get_id(), 'network-offline', () => n.disconnect(current, device));
        if (!cable || mobileOff || n.pending) return;
        for (const profile of profiles) {
            if (profile.get_uuid() === current?.get_uuid()) continue;
            v.link(_('Connect') + ' · ' + profile.get_id(), 'network-transmit-receive',
                () => n.activate(profile, device));
        }
        if (!profiles.length && !current && type === 'wired')
            v.link(_('Connect automatically'), 'network-wired', () => n.activate(null, device));
        if (!profiles.length && !current && type !== 'wired')
            v.body.add_child(label(_('Set up a connection in Network Connections.'), 'ctc-detail'));
    }

    network(key) {
        const {v, c, tr: _} = this;
        const n = c.network;
        if (!n || n.nm.nm_running === false) {
            v.body.add_child(label(_('Unavailable'), 'ctc-detail'));
        } else {
            const online = n.nm.networking_enabled;
            if (key === 'network' || !online) {
                this.toggle(v.body, _('Networking'), online, () => {
                    if (!online) return n.setEnabled(true);
                    this.confirmOff = true;
                    v.redraw();
                }, !n.pending);
                if (online && this.confirmOff) {
                    v.body.add_child(label(_('This disconnects all managed networks.'), 'ctc-wifi-danger'));
                    const row = box('ctc-pair');
                    for (const [title, accept] of [[_('Cancel'), false], [_('Disable networking'), true]]) {
                        expand(row, button(label(title), title, () => {
                            this.confirmOff = false;
                            if (accept) n.setEnabled(false);
                            v.redraw();
                        }, 'ctc-done'));
                    }
                    v.body.add_child(row);
                }
            }
            v.body.add_child(label(n.status(_), 'ctc-name'));
            if (online && key === 'network') {
                if (c.wifi()) v.link(v.names.wifi, 'network-wireless-signal-excellent', () => v.show('wifi', key));
                if (n.devices('wired').length) this.networkLink('wired', key);
                if (n.devices('mobile').length) this.networkLink('mobile', key);
                this.networkLink('vpn', key);
            } else if (online && key === 'vpn') {
                const tunnels = n.tunnels();
                if (!tunnels.length) v.body.add_child(label(_('No saved VPN or WireGuard connections'), 'ctc-detail'));
                for (const {active, profile} of tunnels) {
                    const name = active?.get_id() || profile.get_id();
                    const type = (active?.get_connection_type() || profile.get_connection_type()) === 'wireguard' ?
                        'WireGuard' : 'VPN';
                    const closing = active?.state === NM.ActiveConnectionState.DEACTIVATING;
                    const state = !active ? _('Not connected') : closing ? _('Disconnecting…') :
                        active.state === NM.ActiveConnectionState.ACTIVATED ? _('Connected') : _('Connecting…');
                    const card = box('ctc-card ctc-inspector', true);
                    this.toggle(card, name, !!active, () => {
                        if (active) n.disconnect(active);
                        else n.activate(profile);
                    }, !n.pending && !closing);
                    card.add_child(label(type + ' · ' + state, 'ctc-detail'));
                    if (active) this.addressFields(card, active);
                    v.body.add_child(card);
                }
            } else if (online && ['wired', 'mobile'].includes(key)) {
                const devices = n.devices(key);
                if (!devices.length) v.body.add_child(label(_('Unavailable'), 'ctc-detail'));
                if (devices.some(d => Network.kind(d) === 'mobile'))
                    this.toggle(v.body, _('Mobile broadband'), n.nm.wwan_enabled,
                        () => n.setMobile(!n.nm.wwan_enabled), !n.pending && n.nm.wwan_hardware_enabled);
                for (const d of devices) this.networkDevice(d);
            }
        }
        if (GLib.find_program_in_path('nm-connection-editor'))
            v.link(_('Network Connections'), 'document-edit', () => v.launch('nm-connection-editor'));
        v.link(_('Network settings'), 'preferences-system', () => v.launch('cinnamon-settings', 'network'));
    }
};
