// SPDX-License-Identifier: GPL-3.0-or-later
// Each date is an integer day. UTC accessors here do civil arithmetic only.
const DAY = 86400000;
const STEM = '甲乙丙丁戊己庚辛壬癸';
const BRANCH = '子丑寅卯辰巳午未申酉戌亥';
const MONTHS = '正 二 三 四 五 六 七 八 九 十 十一 十二'.split(' ');
const DIGITS = '一二三四五六七八九十';
const TERMS = '小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至'.split(' ');
const SOLAR = {'1-1': '元旦', '5-1': '劳动节', '10-1': '国庆节'};
const LUNAR = {'1-1': '春节', '5-5': '端午节', '8-15': '中秋节'};
const TRADITIONAL = {
    '1-15': '元宵节', '2-2': '龙抬头', '7-7': '七夕', '7-15': '中元节',
    '9-9': '重阳节', '12-8': '腊八节', '12-23': '北方小年', '12-24': '南方小年',
};
const INTERNATIONAL = {
    '2-14': '情人节', '3-8': '妇女节', '6-1': '儿童节', '12-24': '平安夜', '12-25': '圣诞节',
};
const MEMORIAL = {
    '3-12': '植树节', '5-4': '青年节', '7-1': '建党节', '8-1': '建军节',
    '9-3': '抗战胜利日', '9-10': '教师节', '9-18': '九一八', '12-13': '国家公祭日',
};
const OTHER = {'4-1': '愚人节', '4-22': '地球日', '10-24': '程序员节'};

function serial(year, month, day) {
    return Date.UTC(year, month - 1, day) / DAY;
}

function beijing(ms) {
    const date = new Date(ms + 8 * 3600000);
    return {today: Math.floor(date.getTime() / DAY), hour: date.getUTCHours(),
        minute: date.getUTCMinutes(), second: date.getUTCSeconds()};
}

function parts(n) {
    const d = new Date(n * DAY);
    return {year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
        weekday: d.getUTCDay(), iso: d.toISOString().slice(0, 10)};
}

function pad(n) {
    return String(n).padStart(2, '0');
}

function timeLine(time, prefs) {
    const hour = prefs.clock24 ? pad(time.hour) : (time.hour < 12 ? '上午' : '下午') + (time.hour % 12 || 12);
    const suffix = prefs.weekday ? '  周' + '日一二三四五六'[parts(time.today).weekday] : '';
    return hour + ':' + pad(time.minute) + (prefs.seconds ? ':' + pad(time.second) : '') + suffix;
}

function cycle(index) {
    const i = (index % 60 + 60) % 60;
    return STEM[i % 10] + BRANCH[i % 12];
}

function lunarDay(d) {
    if (d === 20) return '二十';
    if (d === 30) return '三十';
    return '初十廿'[Math.floor((d - 1) / 10)] + DIGITS[(d - 1) % 10];
}

function lunarFor(table, n) {
    let year = parts(n).year;
    if (n < table[year][0]) year--;
    const [start, months] = table[year];
    let offset = n - start;
    let month = 0;
    for (const length of months) {
        if (length > 0) month++;
        if (offset < Math.abs(length)) {
            const day = offset + 1;
            const leap = length < 0;
            const name = (leap ? '闰' : '') + MONTHS[month - 1] + '月';
            return {year, month, day, leap, name, date: name + lunarDay(day),
                short: day === 1 ? name : lunarDay(day)};
        }
        offset -= Math.abs(length);
    }
    throw new Error('Invalid lunar year ' + year);
}

function describe(table, n, prefs, holidays) {
    const d = parts(n);
    const {year, month, day, iso, weekday} = d;
    const lunar = lunarFor(table, n);
    const bounds = table[year][2];
    const index = 2 * (month - 1);
    const term = day === bounds[index] ? TERMS[index] : day === bounds[index + 1] ? TERMS[index + 1] : '';
    // GB/T 33661-2017 defines year and day. The supplemental month uses
    // the civil date of each jie, with the first Yin month starting at Lichun.
    const monthCycle = (year - 1984) * 12 + month - Number(day < bounds[index]);
    const ganzhiYear = cycle(lunar.year - 1984) + '年';
    const ganzhiDay = cycle(n - serial(1949, 10, 1)) + '日';
    const ganzhiMonth = cycle(monthCycle) + '月';
    const key = month + '-' + day;
    const lk = lunar.leap ? '' : lunar.month + '-' + lunar.day;
    const eve = n + 1 === table[lunar.year + 1][0];
    const fixed = [
        prefs.statutory && SOLAR[key], prefs.international && INTERNATIONAL[key],
        prefs.memorial && MEMORIAL[key], prefs.other && OTHER[key],
    ].filter(Boolean);
    const movable = [
        prefs.statutory && (eve ? '除夕' : LUNAR[lk]),
        prefs.statutory && term === '清明' && '清明节',
        prefs.traditional && TRADITIONAL[lk],
        prefs.international && !weekday && month === 5 && day >= 8 && day <= 14 && '母亲节',
        prefs.international && !weekday && month === 6 && day >= 15 && day <= 21 && '父亲节',
        prefs.terms && term && !(prefs.statutory && term === '清明') && term,
    ].filter(Boolean);
    const shift = prefs.shifts ? holidays.get(iso) : null;
    const tags = [...fixed, ...movable];
    const date = (prefs.year ? year + '年' : '') + month + '月' + day + '日';
    const panel = [
        prefs.solar && ((prefs.replace && fixed[0]) || date),
        prefs.lunar && ((prefs.replace && movable[0]) || lunar.date),
    ].filter(Boolean).join('  ');
    const weekdayName = '星期' + '日一二三四五六'[weekday];
    const full = year + '年' + month + '月' + day + '日  ' + weekdayName;
    const lunarLine = '农历 ' + (prefs.ganzhi ? ganzhiYear + ' ' : '') + lunar.date;
    const cycles = prefs.ganzhi ? '节月 ' + ganzhiMonth + ' · ' + ganzhiDay : '';
    const notes = [...tags];
    if (shift) notes.push((tags.includes(shift.name) ? '' : shift.name) + (shift.isOffDay ? '放假' : '补班'));
    return {...d, n, lunar, term, shift, tags, panel, full, lunarLine, cycles,
        ganzhiYear, ganzhiMonth, ganzhiDay, notes: notes.join(' · '),
        subtitle: tags[0] || (prefs.gridLunar ? lunar.short : ''),
        tooltip: [full, lunarLine, cycles, notes.join(' · ')].filter(Boolean).join('\n')};
}

function shiftMonth(n, delta) {
    const d = parts(n);
    const first = serial(d.year, d.month + delta, 1);
    const last = serial(d.year, d.month + delta + 1, 0);
    return Math.min(first + d.day - 1, last);
}

function gridStart(n, weekStart) {
    const {year, month} = parts(n);
    const first = serial(year, month, 1);
    return first - (7 + parts(first).weekday - weekStart) % 7;
}

function isoWeek(n) {
    const thursday = n + 3 - (parts(n).weekday + 6) % 7;
    return 1 + Math.floor((thursday - serial(parts(thursday).year, 1, 1)) / 7);
}
