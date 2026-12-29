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
const HOTKEY = 'control-center-open';

class ControlCenter extends Applet.IconApplet {
    constructor(meta, orientation, height, id) {
        super(orientation, height, id);
        // A running Cinnamon process can retain the previous catalog across updates.
        const bundled = GLib.build_filenamev([meta.path, 'locale', meta.version]);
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
        this._menuManager.addMenu(this.menu);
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
        this.menu.connect('open-state-changed', (_, open) => this.opened(open));
        this.actor.connect('scroll-event', (_, e) => {
            const dir = e.get_scroll_direction();
            const stream = this.controls.stream(false);
            if (!stream || ![Clutter.ScrollDirection.UP, Clutter.ScrollDirection.DOWN].includes(dir))
                return Clutter.EVENT_PROPAGATE;
            const delta = dir === Clutter.ScrollDirection.UP ? 5 : -5;
            this.controls.setVolume(stream, this.controls.volume(stream) + delta);
            return Clutter.EVENT_STOP;
        });
        this.settings.connect('settings-changed', () => {
            this.bindKey();
            this.changed('settings');
        });
    }

    bindKey() {
        Main.keybindingManager.addXletHotKey(this, HOTKEY, this.settings.getValue('keyOpen'),
            () => this.menu.toggle());
    }

    on_applet_added_to_panel() {
        // AppletManager rebinds the UUID to the shared locale directory after main().
        this.bindLocale();
        this.bindKey();
        this.changed('settings');
        this.controls.refresh();
        this.displays.refresh();
    }

    on_applet_clicked() {
        this.menu.toggle();
    }

    on_applet_middle_clicked() {
        this.controls.mute(this.controls.stream(false));
    }

    // Coalesce related signals until the tray host has finished updating its icon list.
    changed(key) {
        if (this.dead) return;
        if (key === 'settings' || key === 'tray' || this.settings?.getValue('compact')) this.syncTray = true;
        if (this.menu.isOpen && this.view) {
            const page = this.view.page;
            if (page === 'home' || key === page || key === 'settings' || key === 'redraw' ||
                (key === 'devices' && ['volume', 'microphone'].includes(page))) this.repaint = true;
        }
        if (!this.syncTray && !this.repaint) return;
        if (this.pending) return;
        this.pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.pending = 0;
            if (this.syncTray) {
                this.syncTray = false;
                this.tray.sync();
                if (this.trayMenu.icon && !this.tray.items.some(i => i.icon === this.trayMenu.icon))
                    this.trayMenu.close();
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
            this.controls.watchWifi(null);
            this.controls.watchBluetoothMenu(false);
            this.trayMenu.close();
            this.interaction.close();
            this.menu.passEvents = false;
            this.view.dragging = false;
            return;
        }
        this.tray.sync();
        this.view.show('home');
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
        Main.keybindingManager.removeXletHotKey(this, HOTKEY);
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
