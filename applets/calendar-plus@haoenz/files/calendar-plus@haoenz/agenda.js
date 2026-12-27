// SPDX-License-Identifier: GPL-3.0-or-later
const {Gio} = imports.gi;
const OFFSET = 8 * 3600;
const DAY = 86400;

function midnight(n) {
    return n * DAY - OFFSET;
}

// Half-open ranges keep events ending at midnight off the following date.
// Limit iteration to the grid, even for multi-year recurring events.
function indexEvents(events, first) {
    const index = new Map();
    for (const event of events) {
        const start = Math.floor((event.start + OFFSET) / DAY);
        const last = Math.max(start, Math.floor((event.end - 1 + OFFSET) / DAY));
        for (let n = Math.max(start, first); n <= Math.min(last, first + 41); n++) {
            if (!index.has(n)) index.set(n, []);
            index.get(n).push(event);
        }
    }
    for (const list of index.values())
        list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
    return index;
}

function interval(event, n) {
    if (event.allDay) return '全天';
    const time = s => new Date((s + OFFSET) * 1000).toISOString().slice(11, 16);
    const from = time(Math.max(event.start, midnight(n)));
    if (event.end <= event.start) return from;
    return from + ' – ' + (event.end >= midnight(n + 1) ? '24:00' : time(event.end));
}

var Agenda = class Agenda {
    constructor(redraw) {
        this.redraw = redraw;
        this.cancel = new Gio.Cancellable();
        this.events = new Map();
        this.days = new Map();
        this.signals = [];
        this.message = '正在加载日程…';
        this.start();
    }

    start() {
        try {
            const Proxy = imports.gi.Cinnamon.CalendarServerProxy;
            Proxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.NONE,
                'org.cinnamon.CalendarServer', '/org/cinnamon/CalendarServer', this.cancel,
                (_source, result) => {
                    try {
                        const server = Proxy.new_for_bus_finish(result);
                        if (this.cancel.is_cancelled()) return;
                        this.server = server;
                        const connect = (signal, fn) => this.signals.push(server.connect(signal, fn));
                        connect('events-added-or-updated', (_proxy, rows) => {
                            for (const row of rows.unpack()) {
                                const [id, color, title, allDay, start, end] = row.deep_unpack();
                                if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
                                this.events.set(id, {id, title, color, allDay, start, end});
                            }
                            this.update();
                        });
                        connect('events-removed', (_proxy, ids) => {
                            for (const id of ids.split('::')) this.events.delete(id);
                            this.update();
                        });
                        connect('client-disappeared', () => this.query());
                        // The service goes to sleep while idle. Status 0 is not a calendar change.
                        connect('notify::status', () => {
                            if (server.status !== 0) this.query();
                        });
                        this.query();
                    } catch (error) {
                        this.unavailable();
                    }
                });
        } catch (error) {
            this.unavailable();
        }
    }

    select(first) {
        if (first === this.first) return;
        this.first = first;
        this.query();
    }

    query() {
        this.days.clear();
        this.events.clear();
        if (!this.server || this.first === undefined) return;
        const first = this.first;
        if (this.server.status === 1) {
            this.message = '暂无可用日历';
            this.redraw();
            return;
        }
        this.message = '正在加载日程…';
        this.server.call_set_time_range(midnight(first), midnight(first + 42) - 1,
            true, this.cancel, (server, result) => {
                try {
                    server.call_set_time_range_finish(result);
                    if (this.first === first) this.update();
                } catch (error) {
                    if (this.first === first) this.unavailable();
                }
            });
    }

    update() {
        if (this.cancel.is_cancelled()) return;
        this.days = indexEvents(this.events.values(), this.first);
        this.message = '暂无日程';
        this.redraw();
    }

    unavailable() {
        if (this.cancel.is_cancelled()) return;
        this.message = '日程服务不可用';
        this.redraw();
    }

    destroy() {
        this.cancel.cancel();
        for (const id of this.signals) this.server.disconnect(id);
        this.signals = [];
        this.server = null;
        this.days.clear();
        this.events.clear();
    }
};
