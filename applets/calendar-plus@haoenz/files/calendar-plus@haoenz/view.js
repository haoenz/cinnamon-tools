// SPDX-License-Identifier: GPL-3.0-or-later
const {St, Clutter, Pango} = imports.gi;
const {Tooltip} = imports.ui.tooltips;
const Me = imports.ui.extension.getCurrentExtension();
const Dates = Me.imports.dates;
const Events = Me.imports.agenda;
const CENTER = Clutter.ActorAlign.CENTER;

function label(text, style) {
    return new St.Label({text, style_class: style, x_align: CENTER, y_align: CENTER});
}

function button(text, style, clicked, hint) {
    const actor = new St.Button({label: text, style_class: style, can_focus: true, track_hover: true});
    actor.connect('clicked', clicked);
    if (hint) {
        actor.accessible_name = hint;
        new Tooltip(actor, hint);
    }
    return actor;
}

function iconButton(name, hint, clicked) {
    const actor = button('', 'cp-action cp-icon', clicked, hint);
    actor.set_child(new St.Icon({icon_name: name, icon_type: St.IconType.SYMBOLIC, icon_size: 16}));
    return actor;
}

function dateCell(info, selected, today, dim, choose) {
    const classes = ['calendar-day-base', 'calendar-day', 'cp-day',
        today ? 'calendar-today' : 'calendar-not-today'];
    if (info.tags.length) classes.push('cp-festival');
    const actor = button('', classes.join(' '), () => choose(info.n), info.tooltip);
    if (selected) actor.add_style_pseudo_class('selected');
    // Equal side slots keep single- and double-digit dates on the same axis.
    const column = new St.BoxLayout({vertical: true});
    const line = new St.BoxLayout();
    const left = new St.Bin({style_class: 'cp-slot'});
    const dot = new St.Bin({style_class: 'calendar-day-event-dot cp-dot', visible: false});
    left.set_child(dot);
    const right = new St.Bin({style_class: 'cp-slot'});
    if (info.shift)
        right.set_child(label(info.shift.isOffDay ? '休' : '班', info.shift.isOffDay ? 'cp-off' : 'cp-work'));
    line.add(left, {y_fill: false, y_align: St.Align.MIDDLE});
    line.add(label(String(info.day), 'cp-num'), {expand: true, x_fill: false, x_align: St.Align.MIDDLE});
    line.add(right, {y_fill: false, y_align: St.Align.START});
    column.add_child(line);
    const small = label(info.subtitle, 'cp-sub');
    small.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    column.add(small, {x_fill: false, x_align: St.Align.MIDDLE});
    actor.set_child(column);
    if (dim && !today) actor.opacity = 120;
    return {actor, dot, n: info.n};
}

var CalendarView = class CalendarView {
    constructor(owner) {
        this.owner = owner;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'cp-view', reactive: true});
        this.actor.connect('scroll-event', (_actor, event) => {
            const direction = event.get_scroll_direction();
            if (direction === Clutter.ScrollDirection.UP) this.move(-1);
            else if (direction === Clutter.ScrollDirection.DOWN) this.move(1);
            else return Clutter.EVENT_PROPAGATE;
            return Clutter.EVENT_STOP;
        });
        const header = new St.BoxLayout({style_class: 'cp-nav'});
        this.arrows = [];
        const nav = (icon, delta, normal, picker) => {
            const actor = iconButton(icon, null, () => this.move(delta));
            this.arrows.push({actor, tip: new Tooltip(actor, normal), normal, picker});
            header.add_child(actor);
        };
        nav('go-first-symbolic', -12, '上一年', '前十年');
        nav('go-previous-symbolic', -1, '上个月', '上一年');
        this.title = button('', 'cp-action cp-title', () => {
            this.pickYear = this.pickYear ? null : Dates.parts(owner.selected).year;
            this.draw();
        }, '选择年月');
        header.add(this.title, {expand: true, x_fill: true});
        nav('go-next-symbolic', 1, '下个月', '下一年');
        nav('go-last-symbolic', 12, '下一年', '后十年');
        this.actor.add_child(header);
        this.holder = new St.Bin({style_class: 'cp-grid'});
        this.actor.add_child(this.holder);
        const detail = new St.BoxLayout({vertical: true, style_class: 'cp-detail'});
        this.date = label('', 'cp-full');
        this.lunar = label('', 'cp-lunar');
        this.tags = label('', 'cp-tags');
        detail.add_child(this.date);
        detail.add_child(this.lunar);
        detail.add_child(this.tags);
        this.actor.add_child(detail);
        const actions = new St.BoxLayout({style_class: 'cp-actions'});
        actions.add(button('今天', 'cp-action', () => owner.select(owner.today)), {expand: true});
        actions.add(button('打开日历', 'cp-action', () => owner.launch()), {expand: true});
        actions.add_child(iconButton('preferences-system-symbolic', '日期和时间设置', () => owner.dateSettings()));
        this.actor.add_child(actions);
        this.cells = [];
    }

    move(delta) {
        if (this.pickYear) {
            this.pickYear = Math.max(1901, Math.min(2100, this.pickYear + (Math.abs(delta) === 12 ? 10 : 1) * Math.sign(delta)));
            this.draw();
        } else {
            this.owner.select(Dates.shiftMonth(this.owner.selected, delta));
        }
    }

    draw() {
        const o = this.owner;
        const info = o.details(o.selected);
        this.date.text = info.full + '  ·  ' + info.lunarLine;
        this.lunar.text = info.cycles;
        this.lunar.visible = !!info.cycles;
        this.tags.text = info.notes;
        this.tags.visible = !!info.notes;
        this.title.label = (this.pickYear || info.year) + '年' + (this.pickYear ? '' : '  ' + info.month + '月');
        for (const {actor, tip, normal, picker} of this.arrows) {
            actor.accessible_name = this.pickYear ? picker : normal;
            tip.set_text(actor.accessible_name);
        }
        const grid = new St.Table({homogeneous: false, style_class: 'cp-table'});
        this.cells = [];
        if (this.pickYear) {
            for (let i = 0; i < 12; i++) {
                const b = button((i + 1) + '月', 'calendar-not-today cp-month',
                    () => o.select(Dates.serial(this.pickYear, i + 1, 1)));
                if (info.month === i + 1 && info.year === this.pickYear) b.add_style_pseudo_class('selected');
                grid.add(b, {row: Math.floor(i / 3), col: i % 3});
            }
        } else {
            const start = Number(o.prefs.start);
            const offset = Number(o.prefs.weeks);
            const first = Dates.gridStart(o.selected, start);
            for (let i = 0; i < 7; i++) {
                const day = (start + i) % 7;
                const style = 'cp-heading' + (day === 0 || day === 6 ? ' cp-edge' : '');
                grid.add(label('日一二三四五六'[day], style), {row: 0, col: i + offset});
            }
            for (let i = 0; i < 42; i++) {
                const n = first + i;
                const d = o.details(n);
                const row = 1 + Math.floor(i / 7);
                if (offset && i % 7 === 0)
                    grid.add(label(String(Dates.isoWeek(n + (11 - start) % 7)), 'cp-week'), {row, col: 0});
                const cell = dateCell(d, n === o.selected, n === o.today, d.month !== info.month, x => o.select(x));
                if (d.year < 1901 || d.year > 2100) cell.actor.reactive = false;
                grid.add(cell.actor, {row, col: i % 7 + offset});
                this.cells.push(cell);
            }
        }
        if (this.holder.child) this.holder.child.destroy();
        this.holder.set_child(grid);
        this.mark(o.agenda?.days);
    }

    mark(days) {
        for (const cell of this.cells) cell.dot.visible = !!days?.has(cell.n);
    }
};

var EventView = class EventView {
    constructor(owner) {
        this.owner = owner;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'calendar-events-main-box cp-agenda'});
        this.heading = button('', 'calendar-events-date-label cp-action', () => owner.launch());
        this.actor.add_child(this.heading);
        this.empty = new St.Button({style_class: 'calendar-events-no-events-button', can_focus: true,
            track_hover: true});
        const placeholder = new St.BoxLayout({vertical: true, style_class: 'cp-placeholder'});
        placeholder.add_child(new St.Icon({icon_name: 'x-office-calendar-symbolic',
            style_class: 'calendar-events-no-events-icon', icon_type: St.IconType.SYMBOLIC, icon_size: 38, x_align: CENTER}));
        this.message = label('', 'calendar-events-no-events-label');
        placeholder.add_child(this.message);
        this.empty.set_child(placeholder);
        this.empty.connect('clicked', () => owner.launch());
        this.actor.add(this.empty, {expand: true, x_fill: false, y_fill: false,
            x_align: St.Align.MIDDLE, y_align: St.Align.MIDDLE});
        this.scroll = new St.ScrollView({style_class: 'calendar-events-scrollbox vfade cp-scroll',
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC});
        this.scroll.get_vscroll_bar().connect('scroll-start', () => owner.menu.passEvents = true);
        this.scroll.get_vscroll_bar().connect('scroll-stop', () => owner.menu.passEvents = false);
        this.list = new St.BoxLayout({vertical: true, style_class: 'calendar-events-event-container'});
        this.scroll.add_actor(this.list);
        this.actor.add_child(this.scroll);
    }

    draw() {
        const {selected, agenda} = this.owner;
        const parts = Dates.parts(selected);
        this.heading.label = parts.month + '月' + parts.day + '日  星期' + '日一二三四五六'[parts.weekday];
        const events = agenda?.days.get(selected) || [];
        this.empty.visible = !events.length;
        this.scroll.visible = !!events.length;
        this.message.text = agenda?.message || '暂无日程';
        this.list.destroy_all_children();
        for (const event of events) {
            const row = new St.BoxLayout({vertical: true, style_class: 'cp-row'});
            const time = new St.Label({text: Events.interval(event, selected), style_class: 'calendar-event-time-future'});
            row.add_child(time);
            const title = new St.Label({text: event.title || '无标题', style_class: 'calendar-event-summary cp-summary'});
            title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            row.add_child(title);
            const action = button('', 'calendar-event-button', () => this.owner.launch(), title.text);
            action.set_child(row);
            this.list.add_child(action);
        }
    }
};
