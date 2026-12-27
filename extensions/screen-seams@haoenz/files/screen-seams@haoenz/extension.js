// SPDX-License-Identifier: GPL-3.0-or-later
const { Clutter, Gio, GLib, Meta } = imports.gi;
const Main = imports.ui.main;
const Settings = imports.ui.settings;
const Geometry = imports.ui.extension.getCurrentExtension
    ? imports.ui.extension.getCurrentExtension().imports.geometry
    : require('./geometry'); // Cinnamon 6.6
const Gettext = imports.gettext;

const DISPLAY_CONFIG = 'org.cinnamon.Muffin.DisplayConfig';
const POLL_MS = 50;
const IDLE_MS = 1000;
const PANEL_BARRIERS = ['_leftPanelBarrier', '_rightPanelBarrier', '_topPanelBarrier', '_bottomPanelBarrier'];
const PAIR_HUES = [195, 278, 45, 145, 323, 225];
const PAIR_SETTINGS_PATH = '/org/Cinnamon/ScreenSeams';
const PAIR_SETTINGS_INTERFACE = `
    <node>
        <interface name="org.Cinnamon.ScreenSeams">
            <method name="GetPairs">
                <arg type="a(sss)" name="pairs" direction="out"/>
            </method>
            <signal name="PairsChanged">
                <arg type="a(sss)" name="pairs"/>
            </signal>
        </interface>
    </node>`;

let uuid;
let indicator;

function pairKey({ monitor, peer }) {
    const { index: a } = monitor;
    const { index: b } = peer;
    return Math.min(a, b) + ':' + Math.max(a, b);
}

function init(metadata) {
    uuid = metadata.uuid;
    Gettext.bindtextdomain(uuid, GLib.get_home_dir() + '/.local/share/locale');
}

function enable() {
    indicator = new Indicator(uuid);
    try {
        indicator.start();
    } catch (error) {
        disable();
        throw error;
    }
    return indicator;
}

function disable() {
    indicator?.destroy();
    indicator = null;
}

class BoundarySettings extends Settings.ExtensionSettings {
    _checkSanity(value, setting) {
        // Cinnamon 6.6's schema upgrade drops spinbutton values at either limit.
        if (setting.type === 'spinbutton')
            return typeof value === 'number' && value >= setting.min && value <= setting.max;
        return super._checkSanity(value, setting);
    }
}

class Indicator {
    constructor(uuid) {
        this._uuid = uuid;
        this._wayland = Meta.is_wayland_compositor();
        this._signals = [];
        this._panels = new Map();
        this._lines = new Map();
        this._shortcuts = new Map();
        this._segments = [];
        this._monitors = [];
        this._physicalOutputs = [];
        this._toggleVisible = true;
        this._pairCatalog = [];
    }

    start() {
        this._settings = new BoundarySettings(this, this._uuid);
        if (!this._settings.isReady)
            throw new Error('Unable to load Screen Seams settings');

        this._pairEndpoint = Gio.DBusExportedObject.wrapJSObject(PAIR_SETTINGS_INTERFACE, {
            GetPairs: () => this._pairCatalog,
        });
        const instance = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, this._uuid, -1);
        this._pairEndpoint.export(Gio.DBus.session, PAIR_SETTINGS_PATH + '/' + instance);

        this._actor = new Clutter.Actor({ name: this._uuid, reactive: false });
        // Cinnamon paints this group above normal windows and below the desktop chrome.
        // Direct children of the group are outside layoutManager's input and strut tracking.
        global.overlay_group.add_child(this._actor);

        this._settings.connect('settings-changed', () => this._queueRefresh());
        this._connect(Main.layoutManager, 'monitors-changed', () => this._queueRefresh({ layout: true }));
        this._connect(global, 'notify::ui-scale', () => this._queueRefresh());
        for (const key of ['hotcorner-layout', 'hotcorner-fullscreen', 'panels-enabled', 'no-adjacent-panel-barriers'])
            this._connect(global.settings, 'changed::' + key, () => this._queueRefresh({ geometry: true }));
        this._queueRefresh({ layout: true });
    }

    _connect(object, signal, callback) {
        this._signals.push([object, object.connect(signal, callback)]);
    }

    _queueRefresh({ layout = false, geometry = false } = {}) {
        this._layoutChanged ||= layout;
        this._geometryChanged ||= geometry;
        if (this._refreshId)
            return;
        this._refreshId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._refreshId = 0;
            if (this._layoutChanged) {
                this._layoutChanged = false;
                this._readMonitors();
            }
            if (this._outputRequest)
                return GLib.SOURCE_REMOVE;
            this._syncPanels();
            const paired = this._settings.getValue('crossing-style') === 'paired';
            if (this._geometryChanged || paired !== this._segmentsPaired) {
                this._segments = Geometry.edgeSegments(this._monitors, this._readBarriers(), paired);
                this._geometryChanged = false;
                this._segmentsPaired = paired;
            }
            this._redraw();
            return GLib.SOURCE_REMOVE;
        });
    }

    _readMonitors() {
        const display = global.display;
        const monitors = [];
        for (let index = 0; index < display.get_n_monitors(); index++) {
            const { x, y, width, height } = display.get_monitor_geometry(index);
            monitors.push({
                index, x, y, width, height,
                scale: display.get_monitor_scale(index),
                connectors: [],
            });
        }

        // Publish geometry and connector data together so a single layout change
        // cannot briefly replace saved pair colors with automatic colors.
        this._outputRequest?.cancel();
        const request = new Gio.Cancellable();
        this._outputRequest = request;
        Gio.DBus.session.call(DISPLAY_CONFIG, '/org/cinnamon/Muffin/DisplayConfig',
            DISPLAY_CONFIG, 'GetCurrentState', null, null, Gio.DBusCallFlags.NONE, 2000, request,
            (connection, result) => {
                if (request.is_cancelled())
                    return;
                this._outputRequest = null;
                if (this._layoutChanged)
                    return;
                const physicalOutputs = [];
                try {
                    const [, outputs, logicalMonitors, properties] = connection.call_finish(result).deep_unpack();
                    const layoutMode = properties['layout-mode']?.deep_unpack() ?? 1;
                    const manager = Meta.MonitorManager.get();
                    const outputModes = new Map();
                    for (const [[connector], modes] of outputs) {
                        const mode = modes.find(entry => entry[6]['is-current']?.deep_unpack());
                        if (mode)
                            outputModes.set(connector, { width: mode[1], height: mode[2] });
                    }
                    for (const [x, y, scale, transform, primary, connectors] of logicalMonitors) {
                        for (const [connector] of connectors) {
                            const resolution = outputModes.get(connector);
                            physicalOutputs.push({ connector, resolution, x, y, scale, transform, primary, layoutMode });
                            monitors[manager.get_monitor_for_connector(connector)]?.connectors.push(connector);
                        }
                    }
                } catch (error) {
                    global.logWarning(this._uuid + ': ' + error.message);
                }
                this._monitors = monitors;
                this._physicalOutputs = physicalOutputs;
                this._queueRefresh({ geometry: true });
            });
    }

    _syncPanels() {
        const panels = Main.panelManager.panels.filter(Boolean);
        for (const [panel, handlers] of this._panels) {
            if (!panels.includes(panel)) {
                for (const [object, id] of handlers)
                    object.disconnect(id);
                this._panels.delete(panel);
            }
        }
        for (const panel of panels) {
            if (this._panels.has(panel))
                continue;
            const changed = () => this._queueRefresh({ geometry: true });
            this._panels.set(panel, [
                [panel, panel.connect('size-changed', changed)],
                [panel.actor, panel.actor.connect('style-changed', changed)],
                [panel.actor, panel.actor.connect('destroy', () => {
                    panel.disconnect(this._panels.get(panel)[0][1]);
                    this._panels.delete(panel);
                    changed();
                })],
            ]);
        }
    }

    _readBarriers() {
        const directions = Meta.BarrierDirection;
        const barriers = [];
        const read = (barrier, lastPixel = false) => {
            if (!barrier?.is_active())
                return;
            const { x1, x2, y1, y2 } = barrier;
            const vertical = x1 === x2;
            const axis = vertical ? 'x' : 'y';
            const at = vertical ? x1 : y1;
            const [a, b] = vertical ? [y1, y2] : [x1, x2];
            const start = Math.min(a, b);
            // XFixes includes both integer endpoints. Convert to a half-open interval.
            const end = Math.max(a, b) + Number(!this._wayland);
            const positive = vertical ? directions.POSITIVE_X : directions.POSITIVE_Y;
            const negative = vertical ? directions.NEGATIVE_X : directions.NEGATIVE_Y;
            if (!(barrier.directions & positive)) {
                // Cinnamon puts the right/bottom panel fence on the last pixel.
                barriers.push({ axis, at: at + Number(lastPixel), start, end, positive: true });
            }
            if (!(barrier.directions & negative))
                barriers.push({ axis, at, start, end, positive: false });
        };

        for (const panel of this._panels.keys()) {
            for (const property of PANEL_BARRIERS) {
                const monitor = panel.monitor;
                const barrier = panel[property];
                const atLastPixel = barrier && monitor &&
                    ((property === '_rightPanelBarrier' && barrier.x1 === monitor.x + monitor.width - 1) ||
                     (property === '_bottomPanelBarrier' && barrier.y1 === monitor.y + monitor.height - 1));
                read(barrier, Boolean(atLastPixel));
            }
        }
        for (const corner of Object.values(Main.layoutManager.hotCornerManager.corners)) {
            read(corner?._hleg);
            read(corner?._vleg);
        }
        return barriers;
    }

    _color(key, opacity) {
        let [valid, color] = Clutter.Color.from_string(this._settings.getValue(key));
        if (!valid)
            [, color] = Clutter.Color.from_string(this._settings.getDefaultValue(key));
        color.alpha = Math.round(color.alpha * opacity / 100);
        return color;
    }

    _pairColors(opacity) {
        const pairs = new Map();
        for (const segment of this._segments) {
            if (segment.peer)
                pairs.set(pairKey(segment), [segment.monitor, segment.peer]);
        }

        const catalog = [];
        const keys = [...pairs.keys()].sort();
        const overrides = this._settings.getValue('pair-colors');
        const colors = new Map(keys.map((key, index) => {
            const hue = PAIR_HUES[index] ?? 20 + (index * 137.508) % 320;
            let color = Clutter.Color.from_hls(hue, 0.59, 0.88);
            const [first, second] = pairs.get(key);
            const id = Geometry.monitorPairId(first.connectors, second.connectors);
            if (id) {
                const label = JSON.parse(id).map(connectors => connectors.join(' + ')).join(' ↔ ');
                catalog.push([id, label, color.to_string().slice(0, 7)]);
                const override = overrides?.[id];
                if (typeof override === 'string') {
                    const [valid, customColor] = Clutter.Color.from_string(override);
                    if (valid)
                        color = customColor;
                }
            }
            color.alpha = Math.round(255 * opacity / 100);
            return [key, color];
        }));
        this._publishPairs(catalog);
        return colors;
    }

    _publishPairs(catalog) {
        if (JSON.stringify(catalog) === JSON.stringify(this._pairCatalog))
            return;
        this._pairCatalog = catalog;
        this._pairEndpoint.emit_signal('PairsChanged', new GLib.Variant('(a(sss))', [catalog]));
    }

    _redraw() {
        const kind = this._settings.getValue('boundary-kind');
        const opacity = this._settings.getValue('opacity');
        const mode = this._settings.getValue('display-mode');
        const stageScale = this._wayland ? 1 : global.ui_scale || 1;
        const thickness = this._settings.getValue('line-width') * stageScale;
        this._distance = this._settings.getValue('proximity') * stageScale;

        const pairColors = this._pairColors(opacity);
        const lines = new Map();
        for (const crossing of [false, true]) {
            if (kind !== 'both' && kind !== (crossing ? 'crossing' : 'blocked'))
                continue;
            const color = this._color(crossing ? 'crossing-color' : 'blocked-color', opacity);
            for (const segment of this._segments) {
                if (segment.crossing !== crossing)
                    continue;
                const paint = segment.peer ? pairColors.get(pairKey(segment)) : color;
                let actor = this._lines.get(segment);
                if (actor) {
                    actor.background_color = paint;
                    if (thickness !== this._thickness) {
                        const { x, y, width, height } = Geometry.lineRectangle(segment, thickness);
                        actor.set_position(x, y);
                        actor.set_size(width, height);
                    }
                    if (mode !== 'near')
                        actor.visible = true;
                } else {
                    actor = new Clutter.Actor({
                        ...Geometry.lineRectangle(segment, thickness),
                        background_color: paint,
                        reactive: false, visible: mode !== 'near',
                    });
                    this._actor.add_child(actor);
                    // Draw passable strips above blocked strips where two sides meet.
                    if (!crossing)
                        this._actor.set_child_below_sibling(actor, null);
                }
                lines.set(segment, actor);
            }
        }
        for (const [segment, actor] of this._lines) {
            if (!lines.has(segment))
                actor.destroy();
        }
        this._lines = lines;
        this._thickness = thickness;

        if (mode !== this._mode) {
            this._mode = mode;
            this._toggleVisible = true;
        }
        this._syncHotkey(mode === 'toggle' ? this._settings.getValue('toggle-key') : '');
        this._updateVisibility();
        if (mode === 'near' && opacity > 0 && this._lines.size) {
            this._readPointer();
            this._startProximity();
        } else {
            this._stopProximity();
        }
    }

    _updateVisibility() {
        this._actor.visible = this._settings.getValue('opacity') > 0 &&
            (this._mode !== 'toggle' || this._toggleVisible);
    }

    _syncHotkey(accelerators) {
        const display = global.display;
        const keybindings = Main.keybindingManager;
        const requested = new Set(accelerators.split('::').map(accelerator => accelerator.trim()).filter(Boolean));
        for (const [accelerator, name] of this._shortcuts) {
            if (!requested.has(accelerator)) {
                keybindings.removeHotKey(name);
                this._shortcuts.delete(accelerator);
            }
        }
        const unavailable = [];
        for (const accelerator of requested) {
            if (this._shortcuts.has(accelerator))
                continue;
            // Check for an existing Muffin binding, then use Cinnamon's normal
            // keybinding manager for delivery in an X11 or Wayland session.
            const probe = display.grab_accelerator(accelerator, Meta.KeyBindingFlags.NONE);
            if (probe === Meta.KeyBindingAction.NONE) {
                unavailable.push(accelerator);
                continue;
            }
            display.ungrab_accelerator(probe);
            const name = this._uuid + '-toggle-' + accelerator;
            if (keybindings.addHotKey(name, accelerator, () => {
                this._toggleVisible = !this._toggleVisible;
                this._updateVisibility();
            })) {
                this._shortcuts.set(accelerator, name);
            } else {
                unavailable.push(accelerator);
            }
        }
        const warning = unavailable.join(', ');
        if (warning && warning !== this._shortcutWarning) {
            const message = Gettext.dgettext(this._uuid, 'Shortcut unavailable (%s). Choose another in the extension settings.');
            Main.notify(Gettext.dgettext(this._uuid, 'Screen Seams'), message.replace('%s', warning));
        }
        this._shortcutWarning = warning;
    }

    _paintNear(x, y) {
        for (const [segment, actor] of this._lines) {
            const visible = Geometry.isNear(segment, x, y, this._distance);
            if (actor.visible !== visible)
                actor.visible = visible;
        }
    }

    _readPointer(onlyIfMoved = false) {
        const [x, y] = global.get_pointer();
        if (onlyIfMoved && x === this._pointerX && y === this._pointerY)
            return;
        this._pointerX = x;
        this._pointerY = y;
        this._paintNear(x, y);
    }

    _startProximity() {
        if (this._wayland) {
            if (!this._cursor) {
                this._cursor = Meta.CursorTracker.get_for_display(global.display);
                this._cursorId = this._cursor.connect('cursor-moved', (_tracker, x, y) => this._paintNear(x, y));
            }
            return;
        }

        if (this._idleMonitor)
            return;
        // On X11 the shell stage cannot observe motion over other clients.
        // Sample only while the session is active and wake on Muffin's idle monitor.
        this._idleMonitor = Meta.IdleMonitor.get_core();
        this._idleWatch = this._idleMonitor.add_idle_watch(IDLE_MS, () => this._waitForActivity());
        if (this._idleMonitor.get_idletime() >= IDLE_MS)
            this._waitForActivity();
        else
            this._startPolling();
    }

    _startPolling() {
        this._readPointer();
        if (!this._pollId) {
            this._pollId = GLib.timeout_add(GLib.PRIORITY_LOW, POLL_MS, () => {
                this._readPointer(true);
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _stopPolling() {
        if (this._pollId) {
            GLib.source_remove(this._pollId);
            this._pollId = 0;
        }
    }

    _waitForActivity() {
        this._stopPolling();
        this._readPointer(true);
        if (!this._activeWatch) {
            this._activeWatch = this._idleMonitor.add_user_active_watch(() => {
                this._activeWatch = 0;
                this._startPolling();
            });
        }
    }

    _stopProximity() {
        this._stopPolling();
        if (this._idleMonitor) {
            this._idleMonitor.remove_watch(this._idleWatch);
            if (this._activeWatch)
                this._idleMonitor.remove_watch(this._activeWatch);
            this._activeWatch = 0;
            this._idleMonitor = null;
        }
        if (this._cursor) {
            this._cursor.disconnect(this._cursorId);
            this._cursor = null;
        }
    }

    destroy() {
        if (this._refreshId)
            GLib.source_remove(this._refreshId);
        this._outputRequest?.cancel();
        if (this._pairEndpoint) {
            this._publishPairs([]);
            this._pairEndpoint.unexport();
        }
        this._stopProximity();
        this._syncHotkey('');
        for (const [object, id] of this._signals)
            object.disconnect(id);
        for (const handlers of this._panels.values()) {
            for (const [object, id] of handlers)
                object.disconnect(id);
        }
        this._panels.clear();
        if (this._settings?.isReady)
            this._settings.finalize();
        this._actor?.destroy();
    }
}
