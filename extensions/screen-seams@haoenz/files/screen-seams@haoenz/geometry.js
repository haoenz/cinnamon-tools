// SPDX-License-Identifier: GPL-3.0-or-later
// All rectangles and half-open intervals use compositor stage coordinates.
const SIDES = [
    { name: 'left', axis: 'x', positive: false },
    { name: 'right', axis: 'x', positive: true },
    { name: 'top', axis: 'y', positive: false },
    { name: 'bottom', axis: 'y', positive: true },
];

function mergeIntervals(intervals) {
    const merged = [];
    intervals.sort(([a], [b]) => a - b);
    for (const [start, end] of intervals) {
        const last = merged[merged.length - 1];
        if (last && start <= last[1])
            last[1] = Math.max(last[1], end);
        else
            merged.push([start, end]);
    }
    return merged;
}

function subtractIntervals(intervals, cuts) {
    const remainder = [];
    for (const [start, end] of intervals) {
        let cursor = start;
        for (const [cutStart, cutEnd] of cuts) {
            if (cutEnd <= cursor)
                continue;
            if (cutStart >= end)
                break;
            if (cutStart > cursor)
                remainder.push([cursor, cutStart]);
            cursor = Math.max(cursor, cutEnd);
        }
        if (cursor < end)
            remainder.push([cursor, end]);
    }
    return remainder;
}

function splitByPeer(start, end, crossings, overlaps) {
    const cuts = new Set([start, end]);
    for (const interval of [...crossings, ...overlaps]) {
        if (interval.start > start && interval.start < end)
            cuts.add(interval.start);
        if (interval.end > start && interval.end < end)
            cuts.add(interval.end);
    }
    const points = [...cuts].sort((a, b) => a - b);
    const parts = [];
    for (let index = 1; index < points.length; index++) {
        const first = points[index - 1];
        const last = points[index];
        const matches = crossings.filter(crossing => crossing.start <= first && crossing.end >= last);
        const sourceOverlaps = overlaps.some(overlap => overlap.start <= first && overlap.end >= last);
        const peer = matches.length === 1 && !sourceOverlaps ? matches[0].peer : null;
        const previous = parts[parts.length - 1];
        if (previous && previous.peer === peer)
            previous.end = last;
        else
            parts.push({ start: first, end: last, peer });
    }
    return parts;
}

function edgeSegments(monitors, barriers = [], pairCrossings = false) {
    const rectangles = monitors
        .filter(monitor => monitor.width > 0 && monitor.height > 0)
        .map(monitor => ({
            monitor,
            x: [monitor.x, monitor.x + monitor.width],
            y: [monitor.y, monitor.y + monitor.height],
        }));
    const segments = [];

    for (const rect of rectangles) {
        for (const { name, axis, positive } of SIDES) {
            const along = axis === 'x' ? 'y' : 'x';
            const at = rect[axis][Number(positive)];
            const [start, end] = rect[along];
            const crossings = [];
            const overlaps = [];
            for (const other of rectangles) {
                if (other === rect)
                    continue;
                const [near, far] = other[axis];
                const first = Math.max(start, other[along][0]);
                const last = Math.min(end, other[along][1]);
                if (first >= last)
                    continue;
                const coversNegative = near < at && at <= far;
                const coversPositive = near <= at && at < far;
                if (positive ? coversPositive : coversNegative) {
                    // Only a unique neighbor with a matching edge has a paired strip.
                    const peer = other[axis][Number(!positive)] === at ? other.monitor : null;
                    crossings.push({ start: first, end: last, peer });
                }
                if (pairCrossings && (positive ? coversNegative : coversPositive))
                    overlaps.push({ start: first, end: last });
            }
            const cuts = barriers
                .filter(barrier => barrier.axis === axis &&
                    barrier.positive === positive && barrier.at === at && barrier.start < barrier.end)
                .map(({ start, end }) => [start, end]);
            const open = subtractIntervals(
                mergeIntervals(crossings.map(({ start, end }) => [start, end])), mergeIntervals(cuts));
            let cursor = start;
            const append = (start, end, crossing, peer = null) => {
                segments.push({ monitor: rect.monitor, side: name, axis, at, start, end, crossing, peer });
            };
            for (const [first, last] of open) {
                if (cursor < first)
                    append(cursor, first, false);
                if (pairCrossings) {
                    for (const part of splitByPeer(first, last, crossings, overlaps))
                        append(part.start, part.end, true, part.peer);
                } else {
                    append(first, last, true);
                }
                cursor = last;
            }
            if (cursor < end)
                append(cursor, end, false);
        }
    }
    return segments;
}

function lineRectangle(segment, thickness) {
    const { axis, side, monitor, at, start, end } = segment;
    if (axis === 'x') {
        const width = Math.min(thickness, monitor.width);
        const x = side === 'right' ? at - width : at;
        return { x, y: start, width, height: end - start };
    }
    const height = Math.min(thickness, monitor.height);
    const y = side === 'bottom' ? at - height : at;
    return { x: start, y, width: end - start, height };
}

function monitorPairId(firstConnectors, secondConnectors) {
    if (!firstConnectors.length || !secondConnectors.length)
        return null;
    const first = [...firstConnectors].sort();
    const second = [...secondConnectors].sort();
    return JSON.stringify(first[0] < second[0] ? [first, second] : [second, first]);
}

function isNear(segment, x, y, distance) {
    const { axis, at, start, end } = segment;
    const across = axis === 'x' ? x : y;
    const along = axis === 'x' ? y : x;
    const perpendicular = Math.abs(across - at);
    const parallel = Math.max(start - along, along - end, 0);
    return perpendicular * perpendicular + parallel * parallel <= distance * distance;
}
