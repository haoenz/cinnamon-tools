// SPDX-License-Identifier: GPL-3.0-or-later
const {Clutter, Gio, GLib, Pango, St} = imports.gi;
const Main = imports.ui.main;
const Util = imports.misc.util;
const {Tooltip} = imports.ui.tooltips;
const {Slider} = imports.ui.slider;
const Me = imports.ui.extension.getCurrentExtension();
const Core = Me.imports.core;
const Tray = Me.imports.tray;
const Displays = Me.imports.displays;
const Wifi = Me.imports.wifi;
const CENTER = Clutter.ActorAlign.CENTER;
const ALL_BUTTONS = St.ButtonMask.ONE | St.ButtonMask.TWO | St.ButtonMask.THREE;
const ICONS = {
    wifi: 'network-wireless-signal-excellent', bluetooth: 'bluetooth',
    night: 'weather-clear-night', profile: 'battery',
    microphone: 'audio-input-microphone', volume: 'audio-volume-high',
    brightness: 'display-brightness', keyboard: 'keyboard-brightness', media: 'audio-x-generic',
    power: 'battery', wired: 'network-wired', vpn: 'network-vpn', mobile: 'network-cellular-connected', tray: 'view-grid', displays: 'video-display'
};

const {box, label, icon, button, action, expand} = Me.imports.widgets;
const Power = Me.imports.power;

function wifiAccent(wifi) {
    return wifi?.tone ? ' ctc-wifi-' + wifi.tone + '-bg' : '';
}

function wifiIcon(net) {
    const badge = new St.BoxLayout({vertical: true, style_class: 'ctc-wifi-icon', y_align: CENTER});
    const top = new St.BoxLayout({x_align: CENTER});
    const signal = icon(Wifi.signalIcon(net.ap.strength), 21);
    const generation = new St.Label({style_class: 'ctc-wifi-generation', y_align: Clutter.ActorAlign.START});
    const band = label('', 'ctc-wifi-band');
    top.add_child(signal);
    top.add_child(generation);
    badge.add_child(top);
    badge.add_child(band);
    const update = next => {
        const glyph = Wifi.signalIcon(next.ap.strength) + '-symbolic';
        if (signal.icon_name !== glyph) signal.icon_name = glyph;
        // Reserve both label slots even while optional radio data is missing.
        const version = String(next.generation || '');
        if (generation.text !== version) generation.text = version;
        const frequency = next.band || '';
        if (band.text !== frequency) band.text = frequency;
        band.opacity = frequency ? 255 : 0;
        const description = [next.version, next.band].filter(Boolean).join(' · ');
        if (badge.accessible_name !== description) badge.accessible_name = description;
    };
    update(net);
    return {badge, update};
}

var View = class View {
    constructor(owner) {
        this.owner = owner;
        this.c = owner.controls;
        this.tray = owner.tray;
        this.settings = owner.settings;
        const _ = this.tr = owner.tr;
        this.names = {
            home: _('Control Center'), edit: _('Edit controls'), tray: _('System tray'),
            wifi: _('Wi-Fi'), bluetooth: _('Bluetooth'), night: _('Night Light'),
            profile: _('Power mode'), microphone: _('Microphone'),
            volume: _('Sound'), brightness: _('Brightness'), displays: _('Display layouts'),
            power: _('Battery and power'), keyboard: _('Keyboard backlight'), media: _('Media'),
            network: _('Network'), wired: _('Ethernet'), mobile: _('Mobile and Bluetooth networks'),
            vpn: _('VPN and WireGuard')
        };
        this.pages = new Me.imports.pages.Pages(this);
        this.profiles = {'power-saver': _('Power saver'), balanced: _('Balanced'), performance: _('Performance')};
        this.schedules = {auto: _('Sunset to sunrise'), manual: _('Custom schedule'), always: _('Always on')};
        // Cinnamon can reuse pre-reload theme nodes until the first :hover.
        // Give each release a fresh style ancestry for both button states.
        const root = box('ctc-root ctc-version-' + Me.meta.version.replace(/\./g, '-'), true);
        this.header = box('ctc-header');
        root.add_child(this.header);
        this.scroll = new St.ScrollView({overlay_scrollbars: true, hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC});
        const bar = this.scroll.get_vscroll_bar();
        bar.connect('scroll-start', () => this.drag(true));
        bar.connect('scroll-stop', () => this.drag(false));
        this.body = box('ctc-body', true);
        // Match the popup's actual text contrast, including custom Cinnamon themes.
        root.connect('style-changed', () => {
            const {red, green, blue} = root.get_theme_node().get_foreground_color();
            if (0.299 * red + 0.587 * green + 0.114 * blue < 128)
                this.body.add_style_class_name('ctc-light');
            else this.body.remove_style_class_name('ctc-light');
        });
        this.scroll.add_actor(this.body);
        root.add_child(this.scroll);
        this.footer = box('ctc-footer');
        root.add_child(this.footer);
        this.stack = new St.Widget({layout_manager: new Clutter.BinLayout()});
        this.stack.add_child(root);
        owner.menu.addActor(this.stack);
        this.sliders = [];
    }

    launch(...command) {
        this.owner.menu.close(false);
        Util.spawn(command);
    }

    save(key, value) {
        this.settings.setValue(key, value);
        this.owner.changed('settings');
    }

    show(page, back = null) {
        this.clearWifiDetail();
        this.backPage = back;
        this.pages.confirmOff = false;
        this.page = page;
        this.c.watchPage(page);
        this.c.watchBluetoothMenu(page === 'bluetooth');
        this.removing = null;
        this.naming = false;
        const monitor = Main.layoutManager.findMonitorForActor(this.owner.actor);
        const limit = Math.max(120, Math.floor(monitor.height / global.ui_scale) - 220);
        this.scroll.set_style('max-height: ' + limit + 'px;');
        this.scroll.get_vscroll_bar().get_adjustment().set_value(0);
        this.redraw();
    }

    drag(active) {
        this.owner.menu.passEvents = this.dragging = active;
        if (!active && this.deferred) this.owner.changed('redraw');
    }

    redraw() {
        if (this.dragging || this.owner.trayMenu.active) {
            this.deferred = true;
            return;
        }
        this.deferred = false;
        this.sliders = [];
        this.inputMuted = this.c.stream(true)?.is_muted;
        const wifi = this.page === 'wifi';
        if (wifi && this.c.wireless) this.c.wireless.unit = this.settings.getValue('wifiSignalUnit');
        const networks = wifi ? this.c.wireless?.networks() || [] : [];
        const detail = this.focusNet && networks.find(n => n.key === this.focusNet.key &&
            n.connection === this.focusNet.connection && n.device === this.focusNet.device &&
            n.active === this.focusNet.active);
        if (this.focusNet && !detail) this.clearWifiDetail();
        // Keep the buttons under the pointer alive across signal and scan updates.
        const layout = wifi && !detail && networks.length ? this.wifiLayout(networks) : null;
        if (layout && layout === this.wifiList?.layout) {
            for (const net of networks) this.wifiList.rows.get(net.key)(net);
            this.updateWifiRefresh();
            return;
        }
        this.wifiList = layout ? {layout, rows: new Map()} : null;
        for (const actor of [this.header, this.body, this.footer]) actor.destroy_all_children();
        const _ = this.tr;
        const home = this.page === 'home';
        if (!home) this.header.add_child(action('go-previous', _('Back'), () => {
            if (detail) this.selectWifi(null);
            else this.show(this.backPage || 'home');
        }));
        expand(this.header, label(detail ? detail.name : this.names[this.page],
            detail ? 'ctc-title ctc-wifi-title' : 'ctc-title'));
        if (home) this.header.add_child(action('document-edit', this.names.edit, () => this.show('edit')));
        else if (wifi && !detail) {
            const [enabled, status, toggle] = this.tileState('wifi');
            const power = button(new imports.ui.popupMenu.Switch(enabled).actor,
                this.names.wifi + ' · ' + status, toggle, 'ctc-wifi-toggle');
            if (!this.c.wifi() || this.c.wireless.blocked) power.reactive = power.can_focus = false;
            if (this.c.network && this.backPage !== 'network')
                this.header.add_child(action('network-wired', _('All connections'), () => this.show('network', 'wifi')));
            this.header.add_child(power);
        } else this.header.add_child(button(label(_('Done')), _('Done'), () => this.show('home'), 'ctc-done'));

        if (home) this.home();
        else if (detail) this.wifiDetail(detail);
        else if (wifi) this.wifiPage(networks);
        else if (this.page === 'power') this.pages.power();
        else if (this.page === 'media') this.pages.media();
        else if (['network', 'wired', 'vpn', 'mobile'].includes(this.page)) this.pages.network(this.page);
        else if (this.page === 'displays') this.displayPage();
        else if (this.page === 'edit' || this.page === 'tray') this.editor(this.page === 'tray');
        else this.details(this.page);
        this.footer.visible = home;
        if (home) this.bottom();
    }

    home() {
        const layout = this.settings.getValue('layout');
        const hidden = this.settings.getValue('hidden');
        const skip = ['wired', 'vpn', 'mobile'].filter(key => !this.c.network?.visible(key));
        if (!this.c.media.current) skip.push('media');
        const rows = Core.rows(layout, hidden.concat(skip));
        if (!rows.length) this.link(this.names.edit, 'list-add', () => this.show('edit'));
        let sliders = null;
        for (const row of rows) {
            if (['volume', 'brightness'].includes(row[0])) {
                if (!sliders) {
                    sliders = box('ctc-card ctc-levels', true);
                    this.body.add_child(sliders);
                }
                this.level(sliders, row[0], this.c.stream(false));
                continue;
            }
            sliders = null;
            if (row[0] === 'tray') this.grid();
            else if (row[0] === 'displays') this.displayLink();
            else if (row[0] === 'media') this.pages.mediaCard();
            else if (['wired', 'vpn', 'mobile'].includes(row[0])) this.pages.networkLink(row[0]);
            else {
                const pair = box('ctc-pair');
                for (const key of row) expand(pair, this.tile(key));
                this.body.add_child(pair);
            }
        }
    }

    tileState(key) {
        const _ = this.tr;
        const c = this.c;
        if (key === 'wifi' && !c.wifi() && c.network)
            return [false, c.network.status(_), () => this.show('network')];
        if (key === 'wifi' && c.wifi()) {
            const w = c.wireless;
            return [w.enabled, w.status(_), () => {
                if (w.blocked) this.show('network');
                else c.setProperty('org.freedesktop.NetworkManager', '/org/freedesktop/NetworkManager',
                    'org.freedesktop.NetworkManager', 'WirelessEnabled', !w.enabled);
            }];
        }
        if (key === 'bluetooth' && c.bluetooth) {
            const {enabled, devices} = c.bluetooth;
            if (c.bluetoothRequest)
                return [enabled, c.bluetoothRequest.enabled ? _('Turning on…') : _('Turning off…'), () => {}];
            const connected = devices.filter(d => d.connected);
            return [enabled, enabled ? connected[0]?.name || _('On') : _('Off'), () => c.toggleBluetooth()];
        }
        if (key === 'night') {
            const enabled = c.night.get_boolean('night-light-enabled');
            return [enabled, enabled ? this.schedules[c.night.get_string('night-light-schedule-mode')] : _('Off'),
                () => c.night.set_boolean('night-light-enabled', !enabled)];
        }
        if (key === 'profile' && c.profile) {
            const id = c.profile.active;
            const target = id === 'power-saver' ? 'balanced' : 'power-saver';
            return [false, this.profiles[id] || id, () => {
                if (c.profile.options.includes(target)) c.setProfile(target);
                else this.show(key);
            }];
        }
        if (key === 'microphone' && c.stream(true)) {
            const stream = c.stream(true);
            return [!stream.is_muted, stream.is_muted ? _('Muted') : _('On'), () => {
                c.mute(stream);
                this.owner.changed('microphone');
            }];
        }
        return [false, _('Unavailable'), () => this.show(key)];
    }

    profileAppearance(id) {
        if (!this.profiles[id]) return {glyph: ICONS.profile, style: ''};
        return {glyph: 'power-profile-' + id, style: ' ctc-' + id};
    }

    tile(key) {
        const [active, description, toggle] = this.tileState(key);
        const tile = box('ctc-tile' + (active ? ' ctc-active' : '') +
            (key === 'wifi' ? wifiAccent(this.c.wireless) : ''));
        const mode = key === 'profile' ? this.profileAppearance(this.c.profile?.active) : null;
        const row = box('ctc-tile-inner' + (mode?.style || ''));
        const overview = key === 'wifi' && this.c.network && (!this.c.wifi() || !this.c.network.nm.networking_enabled);
        const dest = overview ? 'network' : key;
        const glyph = overview ? Me.imports.panel.routeIcon(this.c.network.route, this.c.wireless) :
            key === 'wifi' ? this.c.wireless?.icon || 'network-wireless-offline' : mode?.glyph;
        row.add_child(icon(glyph || ICONS[key], 21));
        const text = box('ctc-tile-text', true);
        text.add_child(label(this.names[dest], 'ctc-name'));
        text.add_child(label(description, 'ctc-detail'));
        expand(row, text);
        expand(tile, button(row, this.names[dest] + ' · ' + description, toggle, 'ctc-toggle'));
        tile.add_child(action('go-next', this.names[dest], () => this.show(dest), 'ctc-next'));
        return tile;
    }

    level(parent, key, stream, detail = false) {
        const _ = this.tr;
        const c = this.c;
        const light = key === 'brightness' || key === 'keyboard';
        const maximum = light || key === 'microphone' ? 100 : c.volumeLimit;
        const row = box('ctc-level');
        parent.add_child(row);
        const name = this.names[key];
        const muted = key === 'microphone' ? 'microphone-sensitivity-muted' : 'audio-volume-muted';
        const glyph = icon(ICONS[key], 19);
        if (light && detail) row.add_child(glyph);
        else if (light) row.add_child(button(glyph, name, () => this.show(key)));
        else row.add_child(button(glyph, _('Mute or unmute'), () => {
            c.mute(stream);
            this.updateSliders();
        }));
        const read = () => key === 'keyboard' ? c.power.keyboard : light ? c.brightness : c.volume(stream);
        if (light ? read() === null : !stream) {
            expand(row, label(name + ' · ' + _('Unavailable'), 'ctc-detail'));
        } else {
            const slider = new Slider(Math.min(1, read() / maximum));
            slider.actor.can_focus = true;
            slider.actor.accessible_name = name;
            slider.actor.y_align = CENTER;
            slider.actor.add_style_class_name('ctc-slider');
            const value = label('', 'ctc-value');
            let last = -1;
            const update = () => {
                const n = read();
                if (!light) glyph.icon_name = (stream.is_muted ? muted : ICONS[key]) + '-symbolic';
                if (n === last || n === null) return;
                last = n;
                value.text = n + '%';
                if (n > 100) value.add_style_class_name('ctc-wifi-limited');
                else value.remove_style_class_name('ctc-wifi-limited');
                if (!this.dragging) slider.setValue(Math.min(1, n / maximum));
            };
            slider.connect('value-changed', (_, v) => {
                if (key === 'keyboard') c.power.setKeyboard(v * 100);
                else if (light) c.setBrightness(v * 100);
                else c.setVolume(stream, v * maximum);
                update();
            });
            slider.connect('drag-begin', () => this.drag(true));
            slider.connect('drag-end', () => this.drag(false));
            expand(row, slider.actor);
            row.add_child(value);
            this.sliders.push(update);
            update();
        }
        if (!detail) row.add_child(action('go-next', name, () => this.show(key)));
    }

    updateSliders() {
        if (this.dragging) return;
        for (const update of this.sliders) update();
        if (this.c.stream(true)?.is_muted !== this.inputMuted) this.owner.changed('microphone');
    }

    grid() {
        const tray = box('ctc-card ctc-tray', true);
        const head = box('ctc-tray-title');
        expand(head, label(this.names.tray, 'ctc-name'));
        head.add_child(action('view-pin', this.tr('Manage panel icons'), () => this.show('tray')));
        tray.add_child(head);
        const items = this.tray.items.filter(item => !this.tray.collect || !item.pinned);
        if (!items.length) tray.add_child(label(this.emptyTray(), 'ctc-detail'));
        let row;
        items.forEach((item, i) => {
            if (i % 6 === 0) {
                row = box('ctc-icons');
                tray.add_child(row);
            }
            const proxy = item.icon.proxy;
            const name = proxy.tooltip_text?.replace(/<[^>]*>/g, '') || proxy.label || item.name;
            const cell = button(Tray.image(item, 24), name,
                (actor, n) => this.owner.trayMenu.activate(item, actor, n), 'ctc-cell', ALL_BUTTONS);
            cell.connect('scroll-event', (actor, e) => item.icon.onScrollEvent(actor, e));
            row.add_child(cell);
        });
        this.body.add_child(tray);
    }

    emptyTray() {
        return this.tray.host ? this.tr('No hidden icons') : this.tr('Add XApp Status to this panel');
    }

    editor(tray) {
        const _ = this.tr;
        const keys = tray ? this.tray.order : Core.moduleOrder(this.settings.getValue('layout'));
        // The power entry is fixed in the footer, outside the sortable home rows.
        const rows = tray ? keys : [...keys, 'power'];
        const field = tray ? 'pins' : 'hidden';
        const selected = this.settings.getValue(field);
        if (tray && !keys.length) this.body.add_child(label(this.emptyTray(), 'ctc-detail'));
        if (tray && keys.length) this.body.add_child(label(_('Pin icons to keep them on the panel.'), 'ctc-detail'));
        rows.forEach((key, i) => {
            const row = box('ctc-card ctc-edit');
            const item = tray && this.tray.items.find(t => t.name === key);
            row.add_child(tray ? Tray.image(item, 20) : icon(ICONS[key], 20));
            const titleKey = key === 'wifi' ? this.names.network + ' · ' + this.names.wifi : this.names[key];
            expand(row, label(tray ? item.icon.proxy.name : titleKey, 'ctc-name'));
            const fixed = !tray && key === 'power';
            for (const delta of fixed ? [] : [-1, 1]) {
                const up = delta === -1;
                const b = action(up ? 'go-up' : 'go-down', up ? _('Move up') : _('Move down'), () => {
                    if (tray) this.save('trayOrder', Core.moveTray(this.settings.getValue('trayOrder'), keys, key, delta));
                    else this.save('layout', Core.move(keys, key, delta));
                });
                if (i + delta < 0 || i + delta >= keys.length) {
                    b.reactive = b.can_focus = false;
                    b.opacity = 55;
                }
                row.add_child(b);
            }
            const on = tray === selected.includes(key);
            const title = tray ? (on ? _('Unpin') : _('Pin to panel')) : (on ? _('Hide') : _('Show'));
            row.add_child(action(tray ? 'view-pin' : on ? 'object-select' : 'list-add', title,
                () => this.save(field, Core.toggle(selected, key)), 'ctc-action' + (on ? ' ctc-active' : '')));
            this.body.add_child(row);
        });
    }

    link(title, glyph, click, selected = false) {
        const row = box('ctc-link-inner');
        row.add_child(icon(glyph, 18));
        expand(row, label(title, 'ctc-name'));
        row.add_child(icon(selected ? 'object-select' : 'go-next'));
        this.body.add_child(button(row, title, click, 'ctc-card ctc-link' + (selected ? ' ctc-active' : '')));
    }

    profileChoice(id) {
        const selected = id === this.c.profile.active;
        const title = this.profiles[id] || id;
        const mode = this.profileAppearance(id);
        const row = box('ctc-link-inner');
        row.add_child(icon(mode.glyph, 20));
        expand(row, label(title, 'ctc-name'));
        if (selected) row.add_child(icon('object-select', 18));
        const style = 'ctc-card ctc-link' + mode.style + (selected ? ' ctc-profile-selected' : '');
        this.body.add_child(button(row, title, () => this.c.setProfile(id), style));
    }

    displayMap(state, layout, compact) {
        const size = global.ui_scale;
        const w = compact ? 54 : 304;
        const h = compact ? 30 : 98;
        const map = new St.Widget({width: w * size, height: h * size, y_align: CENTER, x_align: CENTER,
            layout_manager: new Clutter.FixedLayout()});
        for (const r of Displays.diagram(state, layout, w, h)) {
            const panel = new St.Bin({style_class: 'ctc-monitor' + (r.primary ? ' ctc-main-monitor' : ''),
                width: r.width * size, height: r.height * size, x: r.x * size, y: r.y * size});
            if (!compact && r.width > 20 && r.height > 18) panel.set_child(label(r.label, 'ctc-name'));
            map.add_child(panel);
        }
        return map;
    }

    displayLink() {
        const _ = this.tr;
        const state = this.owner.displays.state;
        if (!state?.layout.groups.length) {
            this.link(this.names.displays, ICONS.displays, () => this.launch('cinnamon-settings', 'display'));
            return;
        }
        const {layout} = state;
        const saved = this.settings.getValue('displayLayouts').saved;
        const active = saved.find(p => {
            const target = Displays.resolve(state, p.layout);
            return target && Displays.signature(target) === Displays.signature(layout);
        });
        const status = layout.groups.length > 1 ? _('Extend') + ' · ' + layout.groups.length :
            layout.groups[0].outputs.length > 1 ? _('Mirror') : _('Single display');
        const row = box('ctc-display-link');
        row.add_child(this.displayMap(state, layout, true));
        expand(row, label(this.names.displays, 'ctc-name'));
        row.add_child(label(active?.name || status, 'ctc-display-status'));
        row.add_child(icon('go-next'));
        this.body.add_child(button(row, this.names.displays, () => this.show('displays'), 'ctc-card ctc-display-open'));
    }

    displayPage() {
        const _ = this.tr;
        const displays = this.owner.displays;
        const state = displays.state;
        const prefs = this.settings.getValue('displayLayouts');
        const settings = () => this.launch('cinnamon-settings', 'display');
        if (!state?.layout.groups.length) {
            this.link(_('Display settings'), 'preferences-system', settings);
            return;
        }
        const {layout, monitors} = state;
        const selected = target => target && Displays.signature(target) === Displays.signature(layout);
        const choice = (text, target) => {
            const btn = button(label(text), text, () => displays.apply(target),
                'ctc-choice' + (selected(target) ? ' ctc-active' : ''));
            if (!target) {
                btn.reactive = btn.can_focus = false;
                btn.opacity = 95;
            }
            return btn;
        };

        const card = box('ctc-card ctc-displays', true);
        card.add_child(this.displayMap(state, layout, false));
        if (monitors.length > 1) {
            const modes = box('ctc-display-row');
            expand(modes, choice(_('Extend'), Displays.extend(state, prefs.extended)));
            expand(modes, choice(_('Mirror'), Displays.mirror(state)));
            card.add_child(modes);
        }
        monitors.forEach((monitor, index) => {
            const group = Displays.groupFor(layout, monitor);
            const row = box('ctc-display-row');
            row.add_child(label(String(index + 1), 'ctc-display-index' + (group?.primary ? ' ctc-active' : '')));
            const details = box('ctc-display-info', true);
            const name = monitor.builtin ? _('Built-in display') : monitor.spec[0];
            details.add_child(label(name, 'ctc-name'));
            const m = monitor.current;
            details.add_child(label(m ? m.width + ' × ' + m.height + ' · ' + Math.round(m.rate) + ' Hz' : _('Off'),
                'ctc-detail'));
            expand(row, details);
            if (monitors.length > 1) {
                if (layout.groups.length > 1) row.add_child(choice(_('Primary'), Displays.primary(state, monitor)));
                row.add_child(choice(_('Only this'), Displays.only(state, monitor)));
            }
            card.add_child(row);
        });
        this.body.add_child(card);

        const presets = box('ctc-card ctc-displays', true);
        const head = box('ctc-display-row');
        expand(head, label(_('Saved layouts'), 'ctc-name'));
        head.add_child(button(label(_('Save current')), _('Save current'), () => {
            this.naming = !this.naming;
            this.removing = null;
            this.redraw();
        }, 'ctc-done'));
        presets.add_child(head);
        this.body.add_child(presets);
        if (this.naming) {
            const row = box('ctc-display-row');
            const entry = new St.Entry({hint_text: _('Layout name'), can_focus: true,
                accessible_name: _('Layout name'), style_class: 'ctc-layout-name'});
            entry.clutter_text.set_max_length(32);
            const save = () => {
                let name = entry.get_text().trim();
                if (!name) {
                    let index = 1;
                    do { name = _('Layout') + ' ' + index++; } while (prefs.saved.some(p => p.name === name));
                }
                if (prefs.saved.some(p => p.name === name)) {
                    Main.notify(this.names.displays, _('This name is already in use.'));
                    return;
                }
                this.owner.menu.actor.grab_key_focus();
                this.naming = false;
                this.save('displayLayouts', {...prefs, saved: [...prefs.saved, {name, layout}]});
            };
            entry.clutter_text.connect('activate', save);
            expand(row, entry);
            row.add_child(action('object-select', _('Save'), save, 'ctc-action ctc-active'));
            row.add_child(action('window-close', _('Cancel'), () => {
                this.owner.menu.actor.grab_key_focus();
                this.naming = false;
                this.redraw();
            }));
            presets.add_child(row);
            const allocated = row.connect('notify::allocation', () => {
                row.disconnect(allocated);
                const y = presets.y + row.y;
                this.scroll.get_vscroll_bar().get_adjustment().clamp_page(y, y + row.height + 8);
            });
            entry.clutter_text.grab_key_focus();
        }
        for (const preset of prefs.saved) {
            const target = Displays.resolve(state, preset.layout);
            const row = box('ctc-display-row');
            if (this.removing === preset.name) {
                expand(row, label(preset.name, 'ctc-name ctc-preset-name'));
                row.add_child(button(label(_('Delete')), _('Delete'), () => {
                    this.removing = null;
                    this.save('displayLayouts', {...prefs, saved: prefs.saved.filter(p => p !== preset)});
                }, 'ctc-done'));
                row.add_child(action('window-close', _('Cancel'), () => { this.removing = null; this.redraw(); }));
            } else {
                const item = box('ctc-display-row');
                item.add_child(target ? this.displayMap(state, target, true) : icon('dialog-warning'));
                expand(item, label(preset.name, 'ctc-name ctc-preset-name'));
                if (!target) item.add_child(label(_('Unavailable'), 'ctc-detail'));
                else item.add_child(icon(selected(target) ? 'object-select' : 'go-next'));
                const use = button(item, preset.name, () => displays.apply(target), 'ctc-done');
                if (!target) use.reactive = use.can_focus = false;
                expand(row, use);
                row.add_child(action('edit-delete', _('Delete'), () => {
                    this.naming = false;
                    this.removing = preset.name;
                    this.redraw();
                }));
            }
            presets.add_child(row);
        }
        this.link(_('Display settings'), 'preferences-system', settings);
    }

    clearWifiDetail() {
        this.hidePassword();
        this.focusNet = null;
        this.forgetPending = false;
    }

    selectWifi(net) {
        this.clearWifiDetail();
        this.focusNet = net;
        this.scroll.get_vscroll_bar().get_adjustment().set_value(0);
        this.redraw();
    }

    hidePassword() {
        if (!this.secret) return;
        this.secret.cancel.cancel();
        if (this.secret.timer) GLib.source_remove(this.secret.timer);
        if (this.secret.label && !this.secret.label.is_finalized()) this.secret.label.text = '';
        this.secret = null;
    }

    togglePassword(net) {
        if (this.secret) {
            this.hidePassword();
            this.redraw();
            return;
        }
        const secret = this.secret = {cancel: new Gio.Cancellable()};
        this.redraw();
        this.c.wireless.reveal(net, secret.cancel, value => {
            if (this.secret !== secret) return;
            secret.value = value;
            secret.timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
                secret.timer = 0;
                this.hidePassword();
                this.redraw();
                return GLib.SOURCE_REMOVE;
            });
            this.redraw();
        });
    }

    wifiField(card, name, value, copy = false) {
        const row = box('ctc-wifi-field');
        row.add_child(label(name, 'ctc-detail'));
        const text = label(value, 'ctc-wifi-value');
        if (value.length > 21) {
            text.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            text.clutter_text.line_wrap = true;
            text.clutter_text.line_wrap_mode = Pango.WrapMode.CHAR;
        }
        expand(row, text);
        if (copy) {
            const copyButton = action('edit-copy', this.tr('Copy') + ' · ' + name, () => {
                St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, value);
                copyButton.get_child().icon_name = 'object-select-symbolic';
            }, 'ctc-wifi-copy');
            row.add_child(copyButton);
        }
        card.add_child(row);
    }

    wifiDetail(net) {
        const _ = this.tr;
        const wifi = this.c.wireless;
        const profile = net.connection;
        const summary = box('ctc-card ctc-wifi-summary' + (net.active ? ' ctc-active' + wifiAccent(wifi) : ''));
        const {badge: radio} = wifiIcon(net);
        summary.add_child(radio);
        if (net.version) {
            radio.reactive = true;
            new Tooltip(radio, [net.linkVersion ? _('Current link') : _('Access point'),
                net.version, net.band].filter(Boolean).join(' · '));
        }
        const summaryText = box('ctc-wifi-summary-text', true);
        const state = net.active ? wifi.status(_) : _('Saved');
        const status = state === net.name ? _('Connected') : state;
        summaryText.add_child(label(status + ' · ' + Wifi.signalText(net, wifi.unit), 'ctc-name'));
        const type = net.type === 'open' ? _('Open') : net.type === 'unknown' ? _('Secured') : net.type;
        const channel = net.band && imports.gi.NM.utils_wifi_freq_to_channel(net.ap.frequency);
        const info = [channel && channel < 1000 ? _('Channel') + ' ' + channel : '', type].filter(Boolean);
        summaryText.add_child(label(info.join(' · '), 'ctc-detail'));
        expand(summary, summaryText);
        this.body.add_child(summary);
        if (net.active) {
            const ip = Wifi.ipInfo(net.device);
            const card = box('ctc-card ctc-wifi-fields', true);
            for (const addr of ip.addresses) this.wifiField(card, addr.includes(':') ? 'IPv6' : 'IPv4', addr, true);
            for (const gateway of ip.gateways) this.wifiField(card, _('Gateway'), gateway, true);
            for (const server of ip.dns) this.wifiField(card, 'DNS', server, true);
            if (net.device.bitrate) this.wifiField(card, _('Link speed'),
                Math.round(net.device.bitrate / 100) / 10 + ' Mbps');
            if (card.get_n_children()) this.body.add_child(card);
        }

        const use = (kind, done = () => {}) => wifi.manage(net, kind, () => {
            if (this.focusNet?.connection === profile) done();
        });
        if (profile) {
            const automatic = profile.get_setting_connection().get_autoconnect();
            const row = box('ctc-link-inner');
            expand(row, label(_('Connect automatically'), 'ctc-name'));
            row.add_child(new imports.ui.popupMenu.Switch(automatic).actor);
            const auto = button(row, _('Connect automatically') + ' · ' + (automatic ? _('On') : _('Off')),
                () => use('auto'), 'ctc-card ctc-link');
            if (wifi.busy) auto.can_focus = auto.reactive = false;
            this.body.add_child(auto);
            if (Wifi.passwordField(profile)) {
                const show = this.secret ? _('Hide password') : _('Show password');
                const secretRow = box('ctc-link-inner');
                expand(secretRow, label(show, 'ctc-name'));
                secretRow.add_child(icon(this.secret ? 'view-conceal' : 'view-reveal'));
                this.body.add_child(button(secretRow, show, () => this.togglePassword(net), 'ctc-card ctc-link'));
                if (this.secret) {
                    const text = this.secret.value === undefined ? _('Loading…') :
                        this.secret.value || _('Password unavailable');
                    const secretLabel = this.secret.label = label(text, 'ctc-card ctc-wifi-secret');
                    secretLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
                    secretLabel.clutter_text.line_wrap = true;
                    secretLabel.clutter_text.line_wrap_mode = Pango.WrapMode.CHAR;
                    secretLabel.connect('destroy', () => { if (this.secret?.label === secretLabel) this.secret.label = null; });
                    this.body.add_child(secretLabel);
                }
            }
        }
        const actions = box('ctc-pair');
        const choice = (title, click, danger = false) => {
            const b = button(label(title), title, click, 'ctc-card ctc-choice' + (danger ? ' ctc-wifi-danger' : ''));
            if (wifi.busy) b.reactive = b.can_focus = false;
            expand(actions, b);
        };
        const back = () => this.selectWifi(null);
        if (this.forgetPending) {
            const warning = box('ctc-card ctc-wifi-fields', true);
            warning.add_child(label(_('Forget network') + ' · ' + net.name, 'ctc-name ctc-wifi-warning'));
            warning.add_child(label(net.active ? _('This disconnects and deletes the saved profile.') :
                _('This deletes the saved profile.'), 'ctc-detail ctc-wifi-warning'));
            this.body.add_child(warning);
            choice(_('Forget'), () => use('forget', back), true);
            choice(_('Cancel'), () => { this.forgetPending = false; this.redraw(); });
        } else {
            if (net.active) choice(_('Disconnect'), () => use('disconnect', back));
            else choice(_('Connect'), () => { back(); wifi.activate(net); });
            if (profile) choice(_('Forget network'), () => {
                this.hidePassword();
                this.forgetPending = true;
                this.redraw();
            }, true);
        }
        this.body.add_child(actions);
        if (this.forgetPending) {
            const bar = this.scroll.get_vscroll_bar().get_adjustment();
            actions.connect('notify::allocation', () => bar.set_value(Math.max(0, bar.upper - bar.page_size)));
        }
    }

    wifiLayout(networks) {
        const wifi = this.c.wireless;
        return JSON.stringify([wifi.unit, wifi.status(this.tr), wifi.tone, wifi.notice,
            wifi.busy, wifi.attempt?.key, wifi.scanFailed, networks.every(n => n.active) && !!wifi.scanning,
            networks.map(n => [n.key, n.name, n.active, !!n.connection, n.settings, n.duplicate])]);
    }

    networkRow(net) {
        const _ = this.tr;
        const wifi = this.c.wireless;
        const pending = wifi.attempt?.key === net.key;
        const row = box('ctc-wifi-row');
        const strength = Wifi.signalText(net, wifi.unit);
        const radio = wifiIcon(net);
        row.add_child(radio.badge);
        const text = box('ctc-wifi-name');
        expand(text, label(net.name, net.active ? 'ctc-name' : ''));
        const tags = [];
        if (pending) tags.push(wifi.status(_));
        else if (net.connection && !net.active) tags.push(_('Saved'));
        if (net.duplicate || net.settings)
            tags.push(net.type === 'open' ? _('Open') : net.type === 'unknown' ? _('Secured') : net.type);
        if (tags.length) text.add_child(label(pending ? tags[0] : tags[tags.length - 1], 'ctc-detail'));
        expand(row, text);
        if (net.type !== 'open') row.add_child(icon('network-wireless-encrypted', 14));
        const reading = label(strength, 'ctc-wifi-strength' + (wifi.unit === 'dbm' ? ' ctc-wifi-dbm' : ''));
        row.add_child(reading);
        const saved = net.connection && !net.active;
        if (!saved) {
            if (net.active || net.settings) row.add_child(icon('go-next', 16));
            else row.add_child(new St.Widget({style_class: 'ctc-wifi-spacer'}));
        }
        const title = () => [net.name, ...tags, net.band, net.version,
            net.duplicate ? '' : net.type === 'open' ? _('Open') : _('Secured'),
            reading.text, net.active ? _('Connected') : ''].filter(Boolean).join(' · ');
        const control = button(row, title(), () => {
            if (net.active) return this.selectWifi(net);
            if (net.settings) return this.launch('cinnamon-settings', 'network');
            if (!net.connection && !['open', 'OWE'].includes(net.type)) this.owner.menu.close(false);
            wifi.activate(net);
        }, 'ctc-wifi-option' + (net.active ? ' ctc-active' + wifiAccent(wifi) : ''));
        control.x_fill = true;
        const tip = new Tooltip(control, control.accessible_name);
        this.wifiList.rows.set(net.key, next => {
            // The strongest AP behind a network name can change between scans.
            net = next;
            radio.update(net);
            const value = Wifi.signalText(net, wifi.unit);
            if (reading.text !== value) reading.text = value;
            const description = title();
            if (control.accessible_name !== description) {
                control.accessible_name = description;
                tip.set_text(description);
            }
        });
        if (wifi.busy) control.reactive = control.can_focus = false;
        if (!saved) return control;
        const split = box('ctc-wifi-saved');
        expand(split, control);
        split.add_child(action('go-next', _('Network details') + ' · ' + net.name,
            () => this.selectWifi(net), 'ctc-wifi-more'));
        return split;
    }

    updateWifiRefresh() {
        const list = this.wifiList;
        const wifi = this.c.wireless;
        if (list.scanning === !!wifi.scanning) return;
        list.scanning = !!wifi.scanning;
        list.refresh.destroy();
        list.refresh = this.wifiRefresh(wifi);
        list.heading.add_child(list.refresh);
    }

    wifiRefresh(wifi) {
        const _ = this.tr;
        const row = box('ctc-wifi-refresh');
        const spinner = icon('view-refresh', 15);
        row.add_child(spinner);
        const title = wifi.scanning ? _('Scanning…') : _('Refresh');
        row.add_child(label(title));
        const refresh = button(row, title, () => wifi.scan(true), 'ctc-done');
        if (wifi.scanning || wifi.busy) refresh.reactive = refresh.can_focus = false;
        if (wifi.scanning) {
            spinner.set_pivot_point(0.5, 0.5);
            const spin = new Clutter.Timeline({duration: 950, repeat_count: -1});
            spin.connect('new-frame', () => { spinner.rotation_angle_z = 360 * spin.get_progress(); });
            spinner.connect('notify::mapped', () => spinner.mapped ? spin.start() : spin.stop());
            spinner.connect('destroy', () => spin.stop());
        }
        return refresh;
    }

    wifiPage(networks) {
        const _ = this.tr;
        const wifi = this.c.wireless;
        const [enabled, status] = this.tileState('wifi');
        const current = networks.find(n => n.active);
        const available = networks.filter(n => !n.active);
        const tone = wifi?.tone;
        let headingText = current && !tone ? _('Connected') : status;
        if (enabled && !tone && !wifi.busy && wifi.notice) headingText = _(wifi.notice);
        this.body.add_child(label(headingText, 'ctc-name' + (tone ? ' ctc-wifi-' + tone : '')));
        if (current) this.body.add_child(this.networkRow(current));
        if (enabled) {
            const heading = box('ctc-wifi-heading');
            expand(heading, label(_('Available networks'), 'ctc-name'));
            const refresh = this.wifiRefresh(wifi);
            heading.add_child(refresh);
            if (this.wifiList) Object.assign(this.wifiList, {heading, refresh, scanning: !!wifi.scanning});
            this.body.add_child(heading);
            if (wifi.scanFailed) this.body.add_child(label(_('Could not refresh. Try again shortly.'), 'ctc-detail'));
            if (available.length) {
                const list = box('ctc-card ctc-wifi-list', true);
                for (const net of available) list.add_child(this.networkRow(net));
                this.body.add_child(list);
            } else if (!wifi.scanning && !wifi.scanFailed)
                this.body.add_child(label(_('No other networks found'), 'ctc-detail'));
            this.link(_('Join hidden network'), 'list-add',
                () => this.launch('cinnamon-control-center', 'network', 'connect-hidden-wifi'));
        }
        if (this.c.network && !this.c.network.nm.networking_enabled)
            this.link(_('Enable networking'), 'network-wired', () => this.c.network.setEnabled(true));
        this.link(_('Network settings'), 'preferences-system', () => this.launch('cinnamon-settings', 'network'));
    }

    bluetoothPage() {
        const c = this.c;
        const _ = this.tr;
        const groups = c.bluetoothMenu || [];
        for (const group of groups) {
            const card = box('ctc-card ctc-bt-group', true);
            for (const item of group) {
                // Use our catalog for untranslated actions, leaving device names intact.
                const title = item.nested ? item.text : _(item.text);
                const row = box('ctc-bt-row' + (item.nested ? ' ctc-bt-child' : ''));
                const glyph = item.icon === 'dialog-ok' ? 'object-select-symbolic' : item.icon;
                row.add_child(new St.Icon({icon_name: glyph, icon_size: 16, y_align: CENTER,
                    icon_type: glyph.endsWith('-symbolic') ? St.IconType.SYMBOLIC : St.IconType.FULLCOLOR}));
                expand(row, label(title, item.heading ? 'ctc-name' : ''));
                if (item.heading) {
                    card.add_child(row);
                    continue;
                }
                const control = button(row, title, () => {
                    if (c.activateBluetoothItem(item)) this.owner.interaction.beginAction();
                }, 'ctc-bt-action');
                control.x_fill = true;
                if (!item.enabled) {
                    control.can_focus = control.reactive = false;
                    control.opacity = 105;
                }
                card.add_child(control);
            }
            this.body.add_child(card);
        }
        if (!groups.length && c.bluetooth) {
            const [on, status, toggle] = this.tileState('bluetooth');
            this.link(this.names.bluetooth + ' · ' + status, ICONS.bluetooth, toggle, on);
        }
        if (c.bluetooth?.enabled && c.bluetooth.devices.length) {
            this.body.add_child(label(_('Paired devices'), 'ctc-name'));
            for (const device of c.bluetooth.devices)
                this.link(device.name, ICONS.bluetooth, () => c.connectBluetooth(device), device.connected);
        }
        if (!groups.length) this.link(_('System Settings') + ' · ' + this.names.bluetooth,
            'preferences-system', () => this.launch('blueman-manager'));
    }

    details(key) {
        if (key === 'bluetooth') return this.bluetoothPage();
        const _ = this.tr;
        const c = this.c;
        if (key === 'profile') {
            const options = c.profile?.options || [];
            if (!options.length) this.body.add_child(label(_('Unavailable'), 'ctc-detail'));
            for (const id of options) this.profileChoice(id);
            return;
        }
        const settings = {volume: 'sound', microphone: 'sound', brightness: 'display', night: 'nightlight'};
        const open = () => this.launch('cinnamon-settings', settings[key]);
        if (key === 'night') {
            const [on, status, toggle] = this.tileState(key);
            this.link(this.names[key] + ' · ' + status, ICONS[key], toggle, on);
            const mode = 'night-light-schedule-mode';
            for (const [id, name] of Object.entries(this.schedules)) this.link(name, ICONS.night,
                () => c.night.set_string(mode, id), id === c.night.get_string(mode));
        } else if (key === 'brightness') {
            if (c.brightness !== null) this.level(this.body, key, null, true);
            this.pages.brightness();
            this.link(this.names.night, ICONS.night, () => this.show('night', 'brightness'));
        } else if (key === 'volume' || key === 'microphone') {
            const input = key === 'microphone';
            if (!input) {
                this.link(this.names.microphone, ICONS.microphone, () => this.show('microphone', 'volume'));
                this.link(this.names.media, ICONS.media, () => this.show('media', 'volume'));
            }
            const type = input ? 'input' : 'output';
            if (c.stream(input)) this.level(this.body, key, c.stream(input), true);
            for (const [id, device] of c.devices[type]) {
                if (device) this.link([device.description, device.origin].filter(Boolean).join(' · '),
                    ICONS[key], () => c.mixer['change_' + type](device), c.active[type] === id);
            }
            if (!input) for (const stream of c.mixer.get_sink_inputs()) {
                if (stream.is_event_stream) continue;
                const card = box('ctc-card ctc-levels', true);
                card.add_child(label(stream.name || stream.description || _('Application'), 'ctc-name'));
                this.level(card, key, stream, true);
                this.body.add_child(card);
            }
        }
        this.link(_('System Settings') + ' · ' + this.names[key], 'preferences-system', open);
    }

    bottom() {
        const _ = this.tr;
        if (!this.settings.getValue('hidden').includes('power')) {
            const battery = this.c.battery;
            const status = battery ? Power.summary(battery, _) : this.c.onBattery ? _('Battery') : _('AC power');
            const row = box('ctc-battery');
            row.add_child(icon(Power.icon(battery), 18));
            row.add_child(label(status, 'ctc-name ctc-battery-text'));
            this.footer.add_child(button(row, status, () => this.show('power'), 'ctc-power'));
        }
        expand(this.footer, new St.Widget());
        this.footer.add_child(action('preferences-system', _('System Settings'), () => this.launch('cinnamon-settings')));
        this.footer.add_child(action('system-lock-screen', _('Lock'), () => this.launch('cinnamon-screensaver-command', '-l')));
        this.footer.add_child(action('system-shutdown', _('Power options'), () => this.launch('cinnamon-session-quit', '--power-off')));
    }
};
