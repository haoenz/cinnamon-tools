// SPDX-License-Identifier: GPL-3.0-or-later
const {Gio, GLib} = imports.gi;
const ByteArray = imports.byteArray;
const missing = '—';

function readText(path, cancel) {
    if (!path) return Promise.resolve(null);
    const file = Gio.File.new_for_path(path);
    return new Promise(resolve => {
        file.load_contents_async(cancel, (source, result) => {
            try {
                const [, bytes] = source.load_contents_finish(result);
                resolve(ByteArray.toString(bytes).trim());
            } catch (error) {
                resolve(null);
            }
        });
    });
}

function children(root, cancel) {
    const dir = Gio.File.new_for_path(root).enumerate_children(
        'standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, cancel);
    const paths = [];
    try {
        let entry;
        while ((entry = dir.next_file(cancel))) paths.push(root + '/' + entry.get_name());
    } finally {
        dir.close(null);
    }
    return paths.sort();
}

async function sensorFiles(cancel) {
    const sensors = {};
    const hwmon = children('/sys/class/hwmon', cancel);
    await Promise.all(hwmon.map(async path => {
        const driver = await readText(path + '/name', cancel);
        if (driver === 'k10temp' && await readText(path + '/temp1_label', cancel) === 'Tctl')
            sensors.temperature = path + '/temp1_input';
        if (driver === 'amdgpu' && await readText(path + '/power1_label', cancel) === 'PPT')
            sensors.power = path + '/power1_input';
    }));
    const supplies = children('/sys/class/power_supply', cancel);
    for (const path of supplies) {
        const type = await readText(path + '/type', cancel);
        if (type === 'Battery' && !sensors.battery &&
            await readText(path + '/scope', cancel) !== 'Device') {
            sensors.battery = path;
            if (await readText(path + '/power_now', cancel) !== null)
                sensors.watts = path + '/power_now';
        }
        if (type === 'Mains' && !sensors.online)
            sensors.online = path + '/online';
    }
    return sensors;
}

function numeric(value) {
    return value === null || value === '' ? NaN : Number(value);
}

function formatPower(status, online, voltage, current, ppt, power = null) {
    if (status === 'Charging' || status === 'Discharging') {
        const watts = power !== null ? Math.abs(numeric(power)) / 1e6 :
            Math.abs(numeric(voltage) * numeric(current)) / 1e12;
        if (!Number.isFinite(watts)) return missing;
        return (status === 'Charging' ? '↑' : '↓') + Math.round(watts) + ' W';
    }
    if (online === '1' && (status === 'Full' || status === 'Not charging') &&
        Number.isFinite(numeric(ppt))) return Math.round(numeric(ppt) / 1e6) + ' W';
    return missing;
}

function scaled(bytes, suffix) {
    if (!Number.isFinite(bytes)) return missing;
    const units = ['', 'K', 'M', 'G', 'T', 'P', 'E'];
    let index = 0;
    while (bytes >= 1023.5 && index < units.length - 1) {
        bytes /= 1024;
        index++;
    }
    return bytes.toFixed(index > 0 && bytes < 9.95 ? 1 : 0) + (units[index] || 'B') + suffix;
}

function cpuSample(text, previous) {
    const times = {};
    const usage = {};
    for (const line of (text || '').split('\n')) {
        if (!/^cpu\d*\s/.test(line)) break;
        const [name, ...fields] = line.split(/\s+/);
        // The guest counters are already included in user and nice.
        const total = fields.slice(0, 8).reduce((sum, value) => sum + Number(value), 0);
        const idle = Number(fields[3]) + Number(fields[4]);
        times[name] = {total, idle};
        const old = previous[name];
        if (old && total > old.total)
            usage[name] = Math.max(0, Math.min(100, 100 * (1 - (idle - old.idle) / (total - old.total))));
    }
    return {times, usage};
}

function preferredRoute(text, connected, ipv6) {
    let best = null;
    let bestCost = Infinity;
    for (const line of (text || '').split('\n')) {
        const f = line.trim().split(/\s+/);
        const name = ipv6 ? f[9] : f[0];
        if (!connected.includes(name)) continue;
        const isDefault = ipv6 ? /^0{32}$/.test(f[0]) && f[1] === '00' &&
            /^0{32}$/.test(f[2]) && f[3] === '00' : f[1] === '00000000' && f[7] === '00000000';
        const flags = parseInt(ipv6 ? f[8] : f[3], 16);
        const cost = parseInt(ipv6 ? f[5] : f[6], ipv6 ? 16 : 10);
        if (isDefault && (flags & 0x201) === 1 && (cost < bestCost || (cost === bestCost && name < best))) {
            best = name;
            bestCost = cost;
        }
    }
    return best;
}

function percent(value) {
    return Number.isFinite(value) ? Math.round(value) + '%' : missing;
}

var Sampler = class Sampler {
    constructor(translate = text => text) {
        this.translate = translate;
        this.cancel = new Gio.Cancellable();
        this.paths = sensorFiles(this.cancel).catch(() => ({}));
        this.cpuTimes = {};
        this.previousNet = null;
        this.physical = new Map();
    }

    async network(devices, route4, route6) {
        const counters = {};
        for (const line of (devices || '').split('\n')) {
            const match = line.match(/^\s*([^:\s]+):\s*(.+)$/);
            if (!match) continue;
            const fields = match[2].trim().split(/\s+/);
            counters[match[1]] = {rx: Number(fields[0]), tx: Number(fields[8])};
        }
        for (const name of this.physical.keys())
            if (!(name in counters)) this.physical.delete(name);
        const connected = [];
        await Promise.all(Object.keys(counters).map(async name => {
            const root = '/sys/class/net/' + name;
            if (!this.physical.has(name))
                this.physical.set(name, (await readText(root + '/device/uevent', this.cancel)) !== null);
            if (this.physical.get(name) && await readText(root + '/carrier', this.cancel) === '1')
                connected.push(name);
        }));
        connected.sort();
        const old = this.previousNet;
        const name = preferredRoute(route4, connected, false) || preferredRoute(route6, connected, true) ||
            (old && connected.includes(old.name) ? old.name : connected[0]);
        if (!name) {
            this.previousNet = null;
            return {};
        }
        const now = GLib.get_monotonic_time() / 1e6;
        const net = {name, time: now, ...counters[name]};
        if (old && old.name === name && now > old.time) {
            net.up = Math.max(0, net.tx - old.tx) / (now - old.time);
            net.down = Math.max(0, net.rx - old.rx) / (now - old.time);
        }
        this.previousNet = net;
        return net;
    }

    async sample() {
        const paths = await this.paths;
        const battery = field => paths.battery && paths.battery + '/' + field;
        const [cpu, memory, devices, route4, route6, temp, ppt, status, voltage, current, online, powerNow] =
            await Promise.all(['/proc/stat', '/proc/meminfo', '/proc/net/dev', '/proc/net/route',
                '/proc/net/ipv6_route', paths.temperature, paths.power, battery('status'),
                battery('voltage_now'), battery('current_now'), paths.online, paths.watts]
                .map(path => readText(path, this.cancel)));
        const {times, usage} = cpuSample(cpu, this.cpuTimes);
        this.cpuTimes = times;
        const mem = {};
        for (const match of (memory || '').matchAll(/^(\w+):\s+(\d+) kB/gm))
            mem[match[1]] = Number(match[2]) * 1024;
        const net = await this.network(devices, route4, route6);
        const load = percent(usage.cpu);
        const used = percent(100 * (1 - mem.MemAvailable / mem.MemTotal));
        const temperature = Number.isFinite(numeric(temp)) ? Math.round(numeric(temp) / 1000) + '°C' : missing;
        const power = formatPower(status, online, voltage, current, ppt, powerNow);
        const up = scaled(net.up, '/s'), down = scaled(net.down, '/s');
        const row = (pct, arrow, speed, reading) =>
            pct.padStart(4) + ' ' + arrow + speed.padStart(7) + ' ' + reading.padStart(6);
        const tr = this.translate;
        const details = ['CPU  ' + load + '    Tctl  ' + temperature];
        const cores = Object.keys(times).filter(name => name !== 'cpu');
        for (let i = 0; i < cores.length; i += 4)
            details.push(cores.slice(i, i + 4).map(name => name.slice(3) + ': ' + percent(usage[name])).join('    '));
        const size = value => scaled(value, '').replace(/([KMGTPE])$/, '$1B');
        details.push(tr('Memory') + '  ' + used + '    ' + tr('Non-free') + '  ' + percent(100 * (1 - mem.MemFree / mem.MemTotal)),
            tr('Total') + '  ' + size(mem.MemTotal) + '    ' + tr('Available') + '  ' + size(mem.MemAvailable),
            tr('Free') + '  ' + size(mem.MemFree) + '    ' + tr('Buffers') + '  ' + size(mem.Buffers) + '    ' + tr('Cache') + '  ' + size(mem.Cached),
            tr('Swap') + '  ' + size(mem.SwapTotal - mem.SwapFree) + ' / ' + size(mem.SwapTotal),
            tr('Interface') + '  ' + (net.name || missing) + '    ↑ ' + up + '    ↓ ' + down,
            tr('Sent') + '  ' + size(net.tx) + '    ' + tr('Received') + '  ' + size(net.rx));
        return {top: row(load, '↑', up, temperature), bottom: row(used, '↓', down, power),
            details: details.join('\n')};
    }
};
