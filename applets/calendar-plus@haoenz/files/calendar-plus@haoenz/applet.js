// SPDX-License-Identifier: GPL-3.0-or-later
const {CinnamonDesktop, GLib, St, Clutter, Pango} = imports.gi;
const Applet = imports.ui.applet;
const Main = imports.ui.main;
const Settings = imports.ui.settings;
const Util = imports.misc.util;
const Me = imports.ui.extension.getCurrentExtension();
const Dates = Me.imports.dates;
const View = Me.imports.view;
const Holidays = Me.imports.holidays;
const Events = Me.imports.agenda;
const MIN = Dates.serial(1901, 1, 1);
const MAX = Dates.serial(2100, 12, 31);
const OPTIONS = ['clock24', 'seconds', 'weekday', 'solar', 'year', 'lunar', 'replace',
    'gridLunar', 'ganzhi', 'start', 'weeks', 'events', 'keyOpen', 'statutory', 'traditional',
    'international', 'memorial', 'other', 'terms', 'shifts', 'auto'];

class CalendarPlus extends Applet.Applet {
    constructor(meta, orientation, height, id) {
        super(orientation, height, id);
        this.table = Holidays.readJSON(meta.path + '/almanac.json');
        this.holidays = new Holidays.HolidayStore(meta.path, (year, ok, manual) => {
            if (manual)
                Main.notify('Calendar Plus', year + (ok ? ' 年放假安排已更新' : ' 年数据暂不可用，保留已有安排'));
            if (ok) this.refresh();
        });
        this.settings = new Settings.AppletSettings(this, meta.uuid, this.instance_id);
        this.lines = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER});
        this.top = this.addLine();
        this.bottom = this.addLine();
        this.actor.add(this.lines, {y_align: St.Align.MIDDLE, y_fill: false});
        this.actor.set_label_actor(this.top);
        this.height = height;

        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this._menuManager.addMenu(this.menu);
        this.menu.setCustomStyleClass('calendar-background');
        this.content = new St.BoxLayout({style_class: 'calendar-main-box'});
        this.menu.addActor(this.content);
        this.eventsView = new View.EventView(this);
        this.content.add_child(this.eventsView.actor);
        this.calendar = new View.CalendarView(this);
        this.content.add_child(this.calendar.actor);
        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open) {
                this.select(this.today);
            } else {
                this.stopAgenda();
                this.menu.passEvents = false;
            }
        });

        this.clock = new CinnamonDesktop.WallClock();
        this.clockSignal = this.clock.connect('notify::clock', () => this.tick());
        this.login = imports.misc.loginManager.getLoginManager();
        this.resumeSignal = this.login.connect('prepare-for-sleep', (_login, sleeping) => {
            if (!sleeping) this.tick();
        });
        this.settings.connect('settings-changed', () => this.configure());
        this.configure();
    }

    addLine() {
        const line = new St.Label({style_class: 'applet-label', x_align: Clutter.ActorAlign.CENTER});
        line.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this.lines.add_child(line);
        return line;
    }

    resize() {
        if (!this.prefs) return;
        const h = (this.panel ? this._panelHeight : this.height) / global.ui_scale;
        const dual = this.prefs.solar || this.prefs.lunar;
        const large = Math.max(9, Math.min(22, Math.floor(h * (dual ? 0.36 : 0.52))));
        const small = Math.max(8, Math.min(17, Math.floor(h * 0.30)));
        this.top.set_style('font-weight: bold; font-size: ' + large + 'px; padding: 0;');
        this.bottom.set_style('font-size: ' + small + 'px; padding: 0;');
        const p = this.prefs;
        const dateChars = (p.solar ? 4.8 + (p.year ? 3.8 : 0) : 0) + (p.lunar ? 5 : 0);
        const timeChars = (p.clock24 ? 3.2 : 5.2) + (p.seconds ? 1.8 : 0) + (p.weekday ? 2.65 : 0);
        this.lines.set_style('min-width: ' + Math.ceil(Math.max(dateChars * small, timeChars * large)) + 'px;');
    }

    configure() {
        const previous = this.prefs;
        this.prefs = Object.fromEntries(OPTIONS.map(key => [key, this.settings.getValue(key)]));
        if (previous && previous.keyOpen !== this.prefs.keyOpen) this.bindKey();
        this.resize();
        this.clock.set_format_string(this.prefs.seconds ? '%H:%M:%S' : '%H:%M');
        this.refresh();
    }

    refresh() {
        this.tick(true);
        this.select(this.selected ?? this.today);
    }

    refreshHolidays() {
        this.holidays.check(Dates.parts(this.today), this.prefs.auto, true);
    }

    details(n) {
        return Dates.describe(this.table, n, this.prefs, this.holidays.days);
    }

    tick(force = false) {
        const time = Dates.beijing(Date.now());
        this.top.text = Dates.timeLine(time, this.prefs);
        if (!force && time.today === this.today) return;
        const old = this.today;
        this.today = time.today;
        this.holidays.check(Dates.parts(this.today), this.prefs.auto && this.prefs.shifts);
        const info = this.details(this.today);
        this.bottom.text = info.panel;
        this.bottom.visible = !!info.panel;
        this.bottom.accessible_name = info.accessibleName;
        if (old !== undefined && old !== this.today)
            this.select(this.selected === old ? this.today : this.selected);
    }

    select(n) {
        this.selected = Math.min(MAX, Math.max(MIN, n));
        this.calendar.pickYear = null;
        this.calendar.draw();
        this.eventsView.actor.visible = this.prefs.events;
        if (this.prefs.events && this.menu.isOpen) {
            if (!this.agenda) this.agenda = new Events.Agenda(() => this.updateEvents());
            this.agenda.select(Dates.gridStart(this.selected, Number(this.prefs.start)));
        } else {
            this.stopAgenda();
        }
        this.updateEvents();
    }

    updateEvents() {
        this.calendar.mark(this.agenda?.days);
        if (this.prefs.events) this.eventsView.draw();
    }

    stopAgenda() {
        this.agenda?.destroy();
        this.agenda = null;
        this.eventsView.list.destroy_all_children();
    }

    launch() {
        const date = Dates.parts(this.selected);
        const backend = global.settings.get_string('calendar-backend');
        const clockenstein = ['clockenstein-calendar', '--date=' + date.iso];
        const gnome = ['gnome-calendar', '--date',
            GLib.DateTime.new_local(date.year, date.month, date.day, 12, 0, 0).format('%x')];
        const choices = backend === 'clockenstein' ? [clockenstein, gnome] : [gnome, clockenstein];
        const cmd = choices.find(argv => GLib.find_program_in_path(argv[0]));
        this.menu.close();
        if (cmd) Util.spawn(cmd);
        else Main.notify('Calendar Plus', '未找到 Clockenstein 或 GNOME 日历');
    }

    dateSettings() {
        this.menu.close();
        Util.spawn(['cinnamon-settings', 'calendar']);
    }

    bindKey() {
        Main.keybindingManager.addXletHotKey(this, 'calendar-plus-open', this.prefs.keyOpen,
            () => this.menu.toggle());
    }

    on_applet_added_to_panel() {
        this.resize();
        this.bindKey();
    }

    on_panel_height_changed() {
        this.resize();
    }

    on_applet_clicked() {
        this.menu.toggle();
    }

    on_applet_removed_from_panel() {
        Main.keybindingManager.removeXletHotKey(this, 'calendar-plus-open');
        this.holidays.stop();
        this.stopAgenda();
        this.clock.disconnect(this.clockSignal);
        this.login.disconnect(this.resumeSignal);
        this.settings.finalize();
        this.menu.destroy();
    }
}

function main(meta, orientation, height, id) {
    return new CalendarPlus(meta, orientation, height, id);
}
