// SPDX-License-Identifier: GPL-3.0-or-later
imports.searchPath.unshift('extensions/screen-seams@haoenz/files/screen-seams@haoenz');
const { edgeSegments, lineRectangle, monitorPairId, isNear } = imports.geometry;

let passed = 0;

function assertEqual(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error('Expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
}

function test(name, check) {
    try {
        check();
        passed++;
        print('OK  ' + name);
    } catch (error) {
        throw new Error(name + ' — ' + error.message);
    }
}

function monitor(x, y, width, height, extras = {}) {
    return { x, y, width, height, ...extras };
}

function intervals(segments, display, side) {
    return segments.filter(segment => segment.monitor === display && segment.side === side)
        .map(({ start, end, crossing }) => [start, end, crossing]);
}

test('single monitor', () => {
    const display = monitor(0, 0, 1920, 1080);
    const segments = edgeSegments([display]);
    assertEqual(segments.length, 4);
    assertEqual(intervals(segments, display, 'left'), [[0, 1080, false]]);
    assertEqual(intervals(segments, display, 'top'), [[0, 1920, false]]);
    assertEqual(segments.some(s => s.crossing), false);
});

test('two monitors arranged horizontally', () => {
    const left = monitor(0, 0, 1920, 1080);
    const right = monitor(1920, 0, 1920, 1080);
    const segments = edgeSegments([left, right]);
    assertEqual(intervals(segments, left, 'right'), [[0, 1080, true]]);
    assertEqual(intervals(segments, right, 'left'), [[0, 1080, true]]);
    assertEqual(intervals(segments, right, 'right'), [[0, 1080, false]]);
});

test('two monitors stacked vertically', () => {
    const top = monitor(0, 0, 1920, 1080);
    const bottom = monitor(0, 1080, 1920, 1080);
    const segments = edgeSegments([top, bottom]);
    assertEqual(intervals(segments, top, 'bottom'), [[0, 1920, true]]);
    assertEqual(intervals(segments, bottom, 'top'), [[0, 1920, true]]);
});

test('staggered monitors with different resolutions', () => {
    const left = monitor(0, 0, 2560, 1440);
    const right = monitor(2560, 200, 1920, 1080);
    const segments = edgeSegments([left, right]);
    assertEqual(intervals(segments, left, 'right'), [[0, 200, false], [200, 1280, true], [1280, 1440, false]]);
    assertEqual(intervals(segments, right, 'left'), [[200, 1280, true]]);
});

test('three displays with an offset lower panel', () => {
    const left = monitor(0, 0, 2560, 1440);
    const right = monitor(2560, 0, 2560, 1440);
    const bottom = monitor(1394, 1440, 1920, 1080);
    const segments = edgeSegments([left, right, bottom]);
    assertEqual(intervals(segments, left, 'right'), [[0, 1440, true]]);
    assertEqual(intervals(segments, left, 'bottom'), [[0, 1394, false], [1394, 2560, true]]);
    assertEqual(intervals(segments, right, 'bottom'), [[2560, 3314, true], [3314, 5120, false]]);
    assertEqual(intervals(segments, bottom, 'top'), [[1394, 3314, true]]);
});

test('touching strips split at the destination monitor in paired mode', () => {
    const left = monitor(0, 0, 2560, 1440);
    const right = monitor(2560, 0, 2560, 1440);
    const bottom = monitor(1394, 1440, 1920, 1080);
    const segments = edgeSegments([left, right, bottom], [], true).filter(s => s.crossing);
    assertEqual(segments.length, 6);
    assertEqual(segments.filter(s => s.monitor === bottom)
        .map(s => [s.start, s.end, s.peer === left ? 'left' : 'right']),
    [[1394, 2560, 'left'], [2560, 3314, 'right']]);
    for (const segment of segments) {
        assertEqual(segments.filter(other => other.monitor === segment.peer && other.peer === segment.monitor &&
            other.axis === segment.axis && other.at === segment.at &&
            other.start === segment.start && other.end === segment.end).length, 1);
    }
});

test('paired strips respect barriers that block only one direction', () => {
    const left = monitor(0, 0, 100, 100);
    const right = monitor(100, 0, 100, 100);
    const segments = edgeSegments([left, right],
        [{ axis: 'x', at: 100, positive: true, start: 0, end: 30 }], true);
    assertEqual(intervals(segments, left, 'right'), [[0, 30, false], [30, 100, true]]);
    assertEqual(intervals(segments, right, 'left'), [[0, 100, true]]);
    assertEqual(segments.filter(s => s.crossing).every(s => s.peer === (s.monitor === left ? right : left)), true);
    assertEqual(segments.filter(s => !s.crossing).every(s => s.peer === null), true);
});

test('saved pair colors use connector groups independently of monitor order', () => {
    const first = ['DisplayPort-6', 'DisplayPort-3'];
    const second = ['eDP'];
    const expected = '[["DisplayPort-3","DisplayPort-6"],["eDP"]]';
    assertEqual(monitorPairId(first, second), expected);
    assertEqual(monitorPairId(second, [...first].reverse()), expected);
    assertEqual(monitorPairId(first, []), null);
    assertEqual(first, ['DisplayPort-6', 'DisplayPort-3']);
});

test('overlap does not imply a unique paired strip', () => {
    const left = monitor(0, 0, 100, 100);
    const right = monitor(100, 0, 100, 100);
    const overlap = monitor(95, 20, 50, 60);
    const segments = edgeSegments([left, right, overlap], [], true);
    const outgoing = segments.filter(s => s.monitor === left && s.side === 'right');
    assertEqual(outgoing.map(s => [s.start, s.end, s.crossing, s.peer === right]), [
        [0, 20, true, true], [20, 80, true, false], [80, 100, true, true],
    ]);
    assertEqual(outgoing[1].peer, null);
});

test('overlap disables the pair color on both sides of a shared edge', () => {
    const left = monitor(0, 0, 100, 100);
    const right = monitor(100, 0, 100, 100);
    const overlap = monitor(100, 20, 100, 60);
    const segments = edgeSegments([left, right, overlap], [], true);
    const strip = (display, side, at) => segments.find(segment =>
        segment.monitor === display && segment.side === side && segment.start <= at && at < segment.end);
    for (const [display, side] of [[left, 'right'], [right, 'left'], [overlap, 'left']]) {
        const middle = strip(display, side, 50);
        assertEqual([middle.crossing, middle.peer], [true, null]);
    }
    assertEqual(strip(left, 'right', 10).peer, right);
    assertEqual(strip(right, 'left', 90).peer, left);
});

test('disjoint intervals on one edge', () => {
    const left = monitor(0, 0, 100, 100);
    const rightTop = monitor(100, 5, 30, 30);
    const rightBottom = monitor(100, 70, 50, 30);
    const segments = edgeSegments([left, rightTop, rightBottom]);
    assertEqual(intervals(segments, left, 'right'), [[0, 5, false], [5, 35, true], [35, 70, false], [70, 100, true]]);
});

test('corner-only contact has zero edge length', () => {
    const segments = edgeSegments([monitor(0, 0, 100, 100), monitor(100, 100, 100, 100)]);
    assertEqual(segments.some(s => s.crossing), false);
});

test('negative coordinates', () => {
    const left = monitor(-1280, -400, 1280, 1024);
    const right = monitor(0, -100, 1600, 900);
    const segments = edgeSegments([left, right]);
    assertEqual(intervals(segments, left, 'right'), [[-400, -100, false], [-100, 624, true]]);
    assertEqual(intervals(segments, right, 'left'), [[-100, 624, true], [624, 800, false]]);
});

test('mixed scales use supplied stage rectangles', () => {
    const left = monitor(0, 0, 1920, 1080, { physical: [3840, 2160], scale: 2 });
    const right = monitor(1920, 100, 1280, 720, { physical: [1920, 1080], scale: 1.5 });
    const segments = edgeSegments([left, right]);
    assertEqual(intervals(segments, left, 'right'), [[0, 100, false], [100, 820, true], [820, 1080, false]]);
    const seam = segments.find(s => s.monitor === left && s.side === 'right' && s.crossing);
    assertEqual(lineRectangle(seam, 2), { x: 1918, y: 100, width: 2, height: 720 });
    assertEqual(lineRectangle(seam, 4), { x: 1916, y: 100, width: 4, height: 720 });
});

test('touching intervals merge and even a one-pixel gap stays blocked', () => {
    const left = monitor(0, 0, 100, 100);
    const segments = edgeSegments([
        left, monitor(100, 0, 30, 25), monitor(100, 25, 40, 25), monitor(101, 50, 30, 50),
    ]);
    assertEqual(intervals(segments, left, 'right'), [[0, 50, true], [50, 100, false]]);
});

test('overlapping displays and exact mirrors', () => {
    const first = monitor(0, 0, 100, 100);
    const mirror = monitor(0, 0, 100, 100);
    const overlap = monitor(90, 60, 100, 100);
    assertEqual(edgeSegments([first, mirror]).some(s => s.crossing), false);
    const segments = edgeSegments([first, mirror, overlap]);
    assertEqual(intervals(segments, first, 'right'), [[0, 60, false], [60, 100, true]]);
    assertEqual(intervals(segments, overlap, 'left'), [[60, 100, true], [100, 160, false]]);
});

test('directional pointer barriers cut only the affected direction', () => {
    const left = monitor(0, 0, 100, 100);
    const right = monitor(100, 0, 100, 100);
    const segments = edgeSegments([left, right], [
        { axis: 'x', positive: true, at: 100, start: -10, end: 12 },
        { axis: 'x', positive: true, at: 100, start: 10, end: 18 },
        { axis: 'x', positive: true, at: 100, start: 31, end: 43 },
        { axis: 'x', positive: true, at: 99, start: 0, end: 100 },
        { axis: 'x', positive: false, at: 100, start: 80, end: 110 },
    ]);
    assertEqual(intervals(segments, left, 'right'), [[0, 18, false], [18, 31, true], [31, 43, false], [43, 100, true]]);
    assertEqual(intervals(segments, right, 'left'), [[0, 80, true], [80, 100, false]]);
});

test('line rectangles remain inside the monitor', () => {
    const display = monitor(-2, -3, 1, 2);
    assertEqual(edgeSegments([display]).map(s => lineRectangle(s, 4)), [
        { x: -2, y: -3, width: 1, height: 2 },
        { x: -2, y: -3, width: 1, height: 2 },
        { x: -2, y: -3, width: 1, height: 2 },
        { x: -2, y: -3, width: 1, height: 2 },
    ]);
});

test('proximity checks the segment and both endpoints', () => {
    const segment = { axis: 'x', at: 100, start: 50, end: 100 };
    assertEqual(isNear(segment, 96, 47, 5), true);
    assertEqual(isNear(segment, 96, 46, 5), false);
    assertEqual(isNear(segment, 104, 75, 5), true);
    assertEqual(isNear(segment, 100, 106, 5), false);
});

print(passed + ' tests passed');
