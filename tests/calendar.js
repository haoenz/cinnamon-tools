// SPDX-License-Identifier: GPL-3.0-or-later
const root = 'applets/calendar-plus@haoenz/files/calendar-plus@haoenz';
imports.searchPath.unshift(root);
const D = imports.dates;
const H = imports.holidays;
const A = imports.agenda;
const table = H.readJSON(root + '/almanac.json');
// Keep a user's downloaded schedules out of the bundled data checks.
const store = new H.HolidayStore(root, () => {}, root + '/no-cache');
const prefs = Object.fromEntries(Object.entries(H.readJSON(root + '/settings-schema.json'))
    .map(([key, value]) => [key, value.default]));

function check(flag, name) {
    if (!flag) throw new Error(name);
    print('OK  ' + name);
}
function date(y, m, d, changes = {}) {
    return D.describe(table, D.serial(y, m, d), {...prefs, ...changes}, store.days);
}
function same(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

// Purple Mountain Observatory, annual calendar tables (new moons and solar terms).
for (const [year, moons, terms] of [
    [2026, [119,217,319,417,517,615,714,813,911,1010,1109,1209],
        [5,20,4,18,5,20,5,20,5,21,5,21,7,23,7,23,7,23,8,23,7,22,7,22]],
    [2027, [108,206,308,407,506,605,704,802,901,930,1029,1128,1228],
        [5,20,4,19,6,21,5,20,6,21,6,21,7,23,8,23,8,23,8,23,7,22,7,22]],
]) {
    const starts = [];
    const boundaries = [];
    for (let n = D.serial(year, 1, 1); n < D.serial(year + 1, 1, 1); n++) {
        const info = D.describe(table, n, prefs, store.days);
        if (info.lunar.day === 1) starts.push(100 * info.month + info.day);
        if (info.term) boundaries.push(info.day);
    }
    check(same(moons, starts), 'PMO new moons ' + year);
    check(same(terms, boundaries), 'PMO solar terms ' + year);
}
for (let year = 1900; year <= 2100; year++) {
    const [start, lengths, terms] = table[year];
    if (start + lengths.reduce((n, m) => n + Math.abs(m), 0) !== table[year + 1][0] ||
        lengths.some(n => ![29, 30].includes(Math.abs(n))) ||
        lengths.length !== 12 + lengths.filter(n => n < 0).length || terms.length !== 24)
        throw new Error('Discontinuous table for ' + year);
}
check(date(1900, 12, 25).lunar && date(2101, 1, 12).lunar, 'Calendar grid edges and table continuity');
check(date(1949, 10, 1).ganzhiDay === '甲子日' && date(1984, 2, 2).ganzhiYear === '甲子年', 'GB/T reference cycles');
check(date(2026, 2, 3).ganzhiMonth === '己丑月' && date(2026, 2, 4).ganzhiMonth === '庚寅月' &&
    date(2026, 2, 4).ganzhiYear === '乙巳年' && date(2026, 2, 17).ganzhiYear === '丙午年',
    'Jie changes the supplemental month while Spring Festival changes the year');
check(date(2026, 12, 28).panel === '12月28日  冬月二十' && date(2026, 12, 9).subtitle === '冬月' &&
    date(2027, 1, 8).subtitle === '腊月' && date(2027, 1, 15).detail.includes('腊月初八') &&
    date(2027, 1, 15).panel === '1月15日  腊八节' && date(2027, 2, 6).lunar.date === '正月初一',
    'Traditional month names in the clock, grid and details preserve festival replacement');
const normal = date(2026, 12, 9);
const holiday = date(2026, 10, 1);
check(normal.detail === '丙午年 庚子月 冬月初一 丁巳日' && normal.notes === '' &&
    normal.accessibleName.includes('2026年12月9日  星期三'), 'Single lunar detail line and accessible Gregorian date');
check(holiday.detail === '丙午年 丁酉月 八月廿一 戊申日' && holiday.notes === '国庆节 · 放假' &&
    date(2020, 10, 1).notes === '国庆节 · 中秋节', 'Festival names and shifts stay on a separate line');
check(date(2025, 7, 25).lunar.date === '闰六月初一' && date(2033, 12, 22).lunar.date === '闰冬月初一',
    'Leap sixth and leap eleventh months');
check(date(2026, 2, 16).panel === '2月16日  除夕' && date(2026, 2, 17).panel === '2月17日  春节', 'Short lunar New Year’s Eve');
check(date(2020, 10, 1).panel === '国庆节  中秋节', 'Two independent holiday slots');
check(date(2026, 10, 1).notes === '国庆节 · 放假' && date(2026, 10, 2).notes === '国庆节放假',
    'A holiday shared by the festival and the schedule is shown once');
check(date(2026, 2, 4).panel === '2月4日  立春' && date(2026, 4, 5).subtitle === '清明节', 'Solar terms and Qingming');
check(date(2026, 5, 10).panel === '5月10日  母亲节' && date(2026, 12, 25).panel.startsWith('圣诞节  '), 'Movable and fixed festivals');
check(date(2026, 1, 1).panel.startsWith('元旦  ') && date(2026, 5, 1).panel.startsWith('劳动节  ') &&
    date(2026, 12, 25, {international: false}).panel.startsWith('12月25日  ') &&
    date(2026, 12, 13).panel.startsWith('12月13日  ') &&
    date(2026, 12, 13, {memorial: true}).panel.startsWith('国家公祭日  '), 'Festival category switches');
check(date(2026, 10, 2).panel.startsWith('10月2日') && date(2026, 10, 2).shift.isOffDay &&
    !date(2026, 10, 10).shift.isOffDay, 'Days off and make-up workdays do not replace dates');
check(date(2026, 2, 17, {replace: false}).panel === '2月17日  正月初一' &&
    date(2026, 2, 17, {ganzhi: false, shifts: false}).detail === '正月初一', 'Display preferences');
const timestamp = Date.parse('2026-02-16T16:00:00Z');
check(D.beijing(timestamp - 1).today + 1 === D.beijing(timestamp).today &&
    D.timeLine(D.beijing(timestamp), prefs) === '00:00  周二', 'Beijing midnight and weekday');
check(D.shiftMonth(D.serial(2024, 1, 31), 1) === D.serial(2024, 2, 29) &&
    D.isoWeek(D.serial(2021, 1, 1)) === 53 &&
    D.gridStart(D.serial(2026, 12, 9), 1) === D.serial(2026, 11, 30), 'Month end, ISO week, grid start');
for (const bad of [{}, {...store.years.get(2026), days: [{date: '2026-02-30', name: '春节', isOffDay: true}]}]) {
    let rejected = false;
    try { H.validate(bad, 2026); } catch (error) { rejected = true; }
    if (!rejected) throw new Error('Bad holiday data accepted');
}
check(store.days.size === 142, 'Bundled holiday data and malformed response rejection');
const requests = [];
store.fetch = y => requests.push(y);
store.check(D.parts(D.serial(2027, 12, 1)), false);
store.check(D.parts(D.serial(2027, 12, 1)), true);
store.check(D.parts(D.serial(2027, 12, 1)), true);
check(same(requests, [2028]), 'Offline mode and missing next-year check once per day');
store.check(D.parts(D.serial(2026, 9, 30)), false, true);
store.check(D.parts(D.serial(2026, 10, 1)), false, true);
check(same(requests, [2028, 2026, 2026, 2027]), 'Manual refresh and October cutoff');
const n = D.serial(2026, 2, 17);
const timed = {start: A.midnight(n) + 3600, end: A.midnight(n + 1), allDay: false};
const events = A.indexEvents([timed, {start: A.midnight(n - 365), end: A.midnight(n + 1), allDay: true}], n);
check(events.size === 1 && events.get(n)[0].allDay && A.interval(timed, n) === '01:00 – 24:00',
    'All-day order and exclusive midnight end');
const overnight = {start: A.midnight(n) - 3600, end: A.midnight(n) + 7200, allDay: false};
check(A.indexEvents([overnight], n - 1).size === 2 && A.interval(overnight, n - 1) === '23:00 – 24:00' &&
    A.interval(overnight, n) === '00:00 – 02:00', 'Overnight events split at Beijing midnight');
