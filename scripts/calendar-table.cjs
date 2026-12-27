// SPDX-License-Identifier: GPL-3.0-or-later
// Build-time only. Run with tyme4ts 1.5.7 on NODE_PATH. No library code is bundled.
const {LunarMonth, SolarTerm} = require('tyme4ts');
const {writeFileSync} = require('node:fs');
const path = require('node:path');
const records = [];
for (let y = 1900; y <= 2101; y++) {
    // Negative lengths denote intercalary months. Index zero is the UTC day
    // number of Chinese New Year, used as a civil date without a timezone.
    let month = LunarMonth.fromYm(y, 1);
    const first = month.getFirstDay().getSolarDay();
    const start = Date.UTC(y, first.getMonth() - 1, first.getDay()) / 86400000;
    const lengths = [];
    while (month.getYear() === y) {
        lengths.push(month.getDayCount() * (month.isLeap() ? -1 : 1));
        month = month.next(1);
    }
    const winter = SolarTerm.fromIndex(y, 0);
    const terms = Array.from({length: 24}, (_, i) => {
        const day = winter.next(i + 1).getSolarDay();
        if (day.getYear() !== y || day.getMonth() !== (i >> 1) + 1)
            throw new Error('Unexpected solar term in ' + y);
        return day.getDay();
    });
    records.push('  "' + y + '": ' + JSON.stringify([start, lengths, terms]));
}
const dir = path.resolve(__dirname, '../applets/calendar-plus@haoenz/files/calendar-plus@haoenz');
writeFileSync(path.join(dir, 'almanac.json'), '{\n' + records.join(',\n') + '\n}\n');
