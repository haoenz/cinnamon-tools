// SPDX-License-Identifier: GPL-3.0-or-later
const {Clutter, GLib} = imports.gi;
const Applet = imports.ui.applet;
const Main = imports.ui.main;
const Settings = imports.ui.settings;
const Me = imports.ui.extension.getCurrentExtension();
const {Controls} = Me.imports.services;
const {Displays} = Me.imports.displays;
const {Tray} = Me.imports.tray;
const {TrayInteraction} = Me.imports.interaction;
const {TrayMenu} = Me.imports.trayMenu;
const {View} = Me.imports.view;
const {Shortcuts, Indicators} = Me.imports.panel;

class ControlCenter extends Applet.IconApplet {
    constructor(meta, orientation, height, id) {
        super(orientation, height, id);
        // A running Cinnamon process can retain the previous catalog across updates.
        let bundled = GLib.build_filenamev([meta.path, 'locale', meta.version]);
        const current = bundled + '/current';
        if (GLib.file_test(current, GLib.FileTest.IS_REGULAR)) {
            const revision = imports.byteArray.toString(GLib.file_get_contents(current)[1]);
            if (/^[0-9a-f]{16}$/.test(revision)) bundled += '/' + revision;
        }
        const locale = GLib.file_test(bundled, GLib.FileTest.IS_DIR)
            ? bundled : GLib.get_home_dir() + '/.local/share/locale';
        this.bindLocale = () => imports.gettext.bindtextdomain(meta.uuid, locale);
        this.bindLocale();
        this.tr = text => imports.gettext.dgettext(meta.uuid, text);
        this.setAllowedLayout(Applet.AllowedLayout.BOTH);
        this.set_applet_icon_symbolic_path(meta.path + '/controls-symbolic.svg');
        this.set_applet_tooltip(this.tr('Control Center'));
        this.settings = new Settings.AppletSettings(this, meta.uuid, this.instance_id);
        this.menu = new Applet.AppletPopupMenu(this, orientation);
        // Sharing a manager with the context menu switches menus on pointer
        // entry, including when crossing between our panel buttons.
        this.menuManager = new imports.ui.popupMenu.PopupMenuManager(this);
        this.menuManager.addMenu(this.menu);
        this._applet_context_menu.connect('open-state-changed', (_menu, open) => {
            if (open && this.menu.isOpen) this.menu.close(false);
        });
        this.menu.setCustomStyleClass('ctc-menu');
        this.controls = new Controls(key => this.changed(key), (error, hint) => {
            global.logWarning(meta.uuid + ': ' + error.message);
            Main.notify(this.tr('Control Center'), this.tr(hint || 'Could not apply this change. Check System Settings.'));
        });
        this.displays = new Displays(this);
        this.controls.watch(Main.layoutManager, 'monitors-changed', () => this.displays.refresh());
        this.tray = new Tray(this, () => this.changed('tray'));
        this.interaction = new TrayInteraction(this);
        this.trayMenu = new TrayMenu(this);
        this.view = new View(this);
        this.shortcuts = new Shortcuts(this);
        this.indicators = new Indicators(this);
        this.menu.connect('open-state-changed', (_, open) => this.opened(open));
        this.actor.connect('scroll-event', (_, e) => {
            const dir = e.get_scroll_direction();
            const stream = this.controls.stream(false);
            if (![Clutter.ScrollDirection.UP, Clutter.ScrollDirection.DOWN].includes(dir))
                return Clutter.EVENT_PROPAGATE;
            const delta = dir === Clutter.ScrollDirection.UP ? 5 : -5;
            if (e.get_state() & Clutter.ModifierType.SHIFT_MASK) {
                if (this.controls.brightness !== null) this.controls.setBrightness(this.controls.brightness + delta);
            } else if (stream) this.controls.setVolume(stream, this.controls.volume(stream) + delta);
            return Clutter.EVENT_STOP;
        });
        this.settings.connect('settings-changed', () => this.changed('settings'));
    }

    openPage(page) {
        if (this._applet_context_menu.isOpen) this._applet_context_menu.close(false);
        if (this.menu.isOpen && (!page || this.view.page === page)) return this.menu.close();
        if (this.menu.isOpen) {
            this.trayMenu.close();
            this.view.show(page);
            return;
        }
        this.initialPage = page;
        this.menu.open();
    }

    on_orientation_changed() {
        if (this.indicators) this.changed('panel');
    }

    on_panel_height_changed() {
        super.on_panel_height_changed();
        if (this.indicators) this.changed('panel');
    }

    on_applet_added_to_panel() {
        // AppletManager rebinds the UUID to the shared locale directory after main().
        this.bindLocale();
        this.changed('settings');
        this.controls.refresh();
        this.displays.refresh();
    }

    on_applet_clicked() {
        this.openPage('home');
    }

    on_applet_middle_clicked(event) {
        const input = !!(event.get_state() & Clutter.ModifierType.SHIFT_MASK);
        this.controls.mute(this.controls.stream(input));
    }

    // Coalesce related signals until the tray host has finished updating its icon list.
    changed(key) {
        if (this.dead) return;
        if (['settings', 'tray', 'devices', 'brightness', 'battery', 'onBattery', 'bluetooth', 'network', 'wifi'].includes(key))
            this.syncTray = true;
        if (['panel', 'wifi', 'microphone'].includes(key)) this.syncPanel = true;
        if (this.menu.isOpen && this.view && key !== 'panel') {
            const page = this.view.page;
            if (page === 'home' || key === page || key === 'settings' || key === 'redraw' ||
                (key === 'devices' && ['volume', 'microphone'].includes(page)) ||
                (key === 'media' && page === 'volume') ||
                (['battery', 'onBattery', 'bluetooth'].includes(key) && page === 'power') ||
                (['network', 'wifi'].includes(key) && ['network', 'wired', 'mobile', 'vpn', 'wifi'].includes(page)))
                this.repaint = true;
        }
        if (!this.syncTray && !this.repaint && !this.syncPanel) return;
        if (this.pending) return;
        this.pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.pending = 0;
            if (this.syncTray) {
                this.syncTray = false;
                this.tray.sync();
                this.shortcuts.sync();
                this.syncPanel = true;
                if (this.trayMenu.icon && !this.tray.items.some(i => i.icon === this.trayMenu.icon))
                    this.trayMenu.close();
            }
            if (this.syncPanel) {
                this.syncPanel = false;
                this.indicators.sync();
            }
            if (this.repaint && this.menu.isOpen) this.view.redraw();
            this.repaint = false;
            return GLib.SOURCE_REMOVE;
        });
    }

    opened(open) {
        this.stopTimer();
        if (!open) {
            this.view.clearWifiDetail();
            this.controls.watchPage(null);
            this.controls.watchBluetoothMenu(false);
            this.trayMenu.close();
            this.interaction.close();
            this.menu.passEvents = false;
            this.view.dragging = false;
            return;
        }
        this.tray.sync();
        this.view.show(this.initialPage || 'home');
        this.initialPage = null;
        this.controls.refresh();
        this.displays.refresh();
        let ticks = 0;
        this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this.view.updateSliders();
            if (++ticks % 12 === 0) this.controls.refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    stopTimer() {
        if (this.timer) GLib.source_remove(this.timer);
        this.timer = 0;
    }

    on_applet_removed_from_panel() {
        this.dead = true;
        this.view.clearWifiDetail();
        this.stopTimer();
        if (this.pending) GLib.source_remove(this.pending);
        this.shortcuts.destroy();
        this.indicators.destroy();
        this.trayMenu.close();
        this.interaction.close();
        this.tray.destroy();
        this.controls.destroy();
        this.settings.finalize();
        this.menu.destroy();
    }
}

function main(meta, orientation, height, id) {
    return new ControlCenter(meta, orientation, height, id);
}
