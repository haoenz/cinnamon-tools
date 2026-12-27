// SPDX-License-Identifier: GPL-3.0-or-later
const {Gio, GLib} = imports.gi;
const ByteArray = imports.byteArray;
const SOURCE = 'https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/';

function readJSON(path) {
    return JSON.parse(ByteArray.toString(GLib.file_get_contents(path)[1]));
}

function validate(data, year) {
    if (!data || data.year !== year || !Array.isArray(data.days) || !data.days.length ||
        data.days.length > 100 || !Array.isArray(data.papers) ||
        !data.papers.some(url => typeof url === 'string' && /^https?:\/\/(www\.)?gov\.cn\//.test(url)))
        throw new Error('Invalid holiday year or source');
    const seen = new Set();
    for (const {date, name, isOffDay} of data.days) {
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            (Number(date.slice(0, 4)) !== year && !date.startsWith((year - 1) + '-12-')) ||
            new Date(date).toISOString().slice(0, 10) !== date || seen.has(date) ||
            typeof isOffDay !== 'boolean' || typeof name !== 'string' || !name.trim() ||
            name.length > 24 || /[\x00-\x1f]/.test(name))
            throw new Error('Invalid holiday entry');
        seen.add(date);
    }
    return data;
}

var HolidayStore = class HolidayStore {
    constructor(dir, changed, cache = GLib.build_filenamev([GLib.get_user_cache_dir(), 'calendar-plus@haoenz'])) {
        this.changed = changed;
        this.cache = cache;
        this.years = new Map();
        this.days = new Map();
        this.pending = new Map();
        this.checked = '';
        for (const data of readJSON(dir + '/holidays.json'))
            this.years.set(data.year, validate(data, data.year));
        // Retain past downloaded schedules when browsing older months after a restart.
        if (GLib.file_test(this.cache, GLib.FileTest.IS_DIR)) {
            try {
                const folder = Gio.File.new_for_path(this.cache);
                const files = folder.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
                let entry;
                while ((entry = files.next_file(null))) {
                    const match = /^(\d{4})\.json$/.exec(entry.get_name());
                    if (match) this.load(Number(match[1]));
                }
                files.close(null);
            } catch (error) {
                global.logWarning('Calendar Plus: holiday cache unavailable');
            }
        }
        this.rebuild();
    }

    rebuild() {
        this.days.clear();
        // A New Year notice can also cover dates in the previous December.
        for (const y of [...this.years.keys()].sort((a, b) => a - b))
            for (const entry of this.years.get(y).days) this.days.set(entry.date, entry);
    }

    load(year) {
        const file = this.cache + '/' + year + '.json';
        if (GLib.file_test(file, GLib.FileTest.IS_REGULAR)) {
            try {
                this.years.set(year, validate(readJSON(file), year));
            } catch (error) {
                global.logWarning('Calendar Plus: ignored invalid holiday cache for ' + year);
            }
        }
    }

    check(today, auto, manual = false) {
        if (!auto && !manual) this.stop();
        const key = today.iso + '/' + auto;
        if (!manual && this.checked === key) return;
        this.checked = key;
        const years = [today.year, today.year + 1];
        const wanted = years.filter(year => (year === today.year || today.month >= 10) &&
            (manual || (auto && !this.years.has(year))));
        for (const year of wanted) this.fetch(year, manual);
    }

    async fetch(year, manual) {
        if (this.pending.has(year)) return;
        const cancel = new Gio.Cancellable();
        this.pending.set(year, cancel);
        try {
            const Soup = imports.gi.Soup;
            const session = new Soup.Session({timeout: 12});
            const request = Soup.Message.new('GET', SOURCE + year + '.json');
            const bytes = await new Promise((resolve, reject) => {
                session.send_and_read_async(request, GLib.PRIORITY_DEFAULT, cancel, (client, result) => {
                    try { resolve(client.send_and_read_finish(result)); }
                    catch (error) { reject(error); }
                });
            });
            if (cancel.is_cancelled()) return;
            if (request.get_status() !== Soup.Status.OK || bytes.get_size() > 65536)
                throw new Error('No usable holiday response');
            const data = validate(JSON.parse(ByteArray.toString(bytes.get_data())), year);
            GLib.mkdir_with_parents(this.cache, 0o700);
            GLib.file_set_contents(this.cache + '/' + year + '.json', JSON.stringify(data));
            this.years.set(year, data);
            this.rebuild();
            this.changed(year, true, manual);
        } catch (error) {
            if (!cancel.is_cancelled()) this.changed(year, false, manual);
        } finally {
            if (this.pending.get(year) === cancel) this.pending.delete(year);
        }
    }

    stop() {
        for (const request of this.pending.values()) request.cancel();
        this.pending.clear();
    }
};
