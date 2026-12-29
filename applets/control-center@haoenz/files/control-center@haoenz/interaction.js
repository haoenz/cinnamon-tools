// SPDX-License-Identifier: GPL-3.0-or-later
const {Cinnamon, Clutter, GLib, Gtk, Meta} = imports.gi;
const Main = imports.ui.main;
const W = Meta.WindowType;
const POPUPS = [W.MENU, W.DROPDOWN_MENU, W.POPUP_MENU, W.COMBO];
const APPLICATIONS = [W.NORMAL, W.DIALOG, W.MODAL_DIALOG, W.UTILITY];
const BUTTONS = Clutter.ModifierType.BUTTON1_MASK | Clutter.ModifierType.BUTTON2_MASK |
    Clutter.ModifierType.BUTTON3_MASK;

function position(box, cell, scale, monitor) {
    // Native Wayland clients still need a separate surface beside the center.
    if (monitor) {
        const left = box.x1 - monitor.x;
        const right = monitor.x + monitor.width - box.x2;
        if (Math.max(left, right) >= 200 * scale) {
            const x = left >= right ? box.x1 / scale - 4 : box.x2 / scale + 4;
            return [Math.round(x), Math.round(cell.y1 / scale),
                left >= right ? Gtk.PositionType.RIGHT : Gtk.PositionType.LEFT];
        }
    }
    // XApp menus start at the anchor's left edge. Leave at least half the
    // popup width for the menu when clicking the rightmost tray icons.
    const x = Math.min(cell.x1, (box.x1 + box.x2) / 2);
    const above = cell.y1 - box.y1 >= box.y2 - cell.y2;
    return [Math.round(x / scale), Math.round((above ? cell.y1 : cell.y2) / scale),
        above ? Gtk.PositionType.BOTTOM : Gtk.PositionType.TOP];
}

function inside(rect, x, y) {
    return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

// The client menu is a separate window. Let it grab the seat while keeping
// the Cinnamon popup visible, then return input to the same page.
var TrayInteraction = class TrayInteraction {
    constructor(owner) {
        this.menu = owner.menu;
        this.manager = owner._menuManager;
        this.popups = new Map();
    }

    activate(item, actor, button) {
        if (!this.menu.isOpen || this.popups.size) return;
        const box = Cinnamon.util_get_transformed_allocation(this.menu.actor);
        const cell = Cinnamon.util_get_transformed_allocation(actor);
        const monitor = Meta.is_wayland_compositor() && Main.layoutManager.findMonitorForActor(actor);
        const [x, y, side] = position(box, cell, global.ui_scale, monitor);
        const args = [x, y, button || 1, global.get_current_time(), side, null, null];
        this.beginAction();
        this.proxy = item.icon.proxy;
        this.proxyId = this.proxy.connect('g-properties-changed', (_, changes) => {
            const props = changes.deep_unpack();
            if ('PrimaryMenuIsOpen' in props || 'SecondaryMenuIsOpen' in props) {
                // Some clients publish the flag before their menu is mapped.
                this.resumeAfter(this.proxy.primary_menu_is_open || this.proxy.secondary_menu_is_open ? 500 : 80);
            }
        });
        this.proxy.call_button_press(...args);
        this.proxy.call_button_release(...args);
    }

    beginAction() {
        // A rapid second activation may precede the previous resume timer.
        if (this.windowId) this.release();
        this.manager._ungrab();
        this.previous = global.display.focus_window;
        if (!this.focusId) this.focusId = global.display.connect('notify::focus-window', () => this.focusChanged());
        this.windowId = global.display.connect('window-created', (_, win) => this.created(win));
        this.stageId = global.stage.connect('captured-event', (_, event) => this.capture(event));
        // Direct actions (such as a toggle) may not produce any signal.
        this.resumeAfter(220);
    }

    focusChanged() {
        const win = global.display.focus_window;
        if (win && win !== this.previous && APPLICATIONS.includes(win.get_window_type()))
            this.menu.close(false);
    }

    created(win) {
        if (!POPUPS.includes(win.get_window_type())) return;
        this.cancelTimer();
        const id = win.connect('unmanaged', () => {
            win.disconnect(id);
            this.popups.delete(win);
            if (this.popups.size) return;
            this.stopPointerCheck();
            this.resumeAfter(80);
        });
        this.popups.set(win, id);
        // A native popup can consume the entire click before Cinnamon sees it.
        // Check for a press only while it owns input. Cursor position at unmap
        // alone cannot distinguish a click from Escape or a keyboard selection.
        if (!this.pointerCheck) {
            this.pointerCheck = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 24, () => {
                const [x, y, mask] = global.get_pointer();
                if (!(mask & BUTTONS) || !this.outside(x, y)) return GLib.SOURCE_CONTINUE;
                this.pointerCheck = 0;
                this.menu.close(false);
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    outside(x, y) {
        const box = Cinnamon.util_get_transformed_allocation(this.menu.actor);
        if (x >= box.x1 && x < box.x2 && y >= box.y1 && y < box.y2) return false;
        for (const win of this.popups.keys())
            if (inside(win.get_frame_rect(), x, y)) return false;
        return true;
    }

    stopPointerCheck() {
        if (this.pointerCheck) GLib.source_remove(this.pointerCheck);
        this.pointerCheck = 0;
    }

    capture(event) {
        if (event.type() === Clutter.EventType.BUTTON_PRESS && this.outside(...event.get_coords()))
            this.menu.close(false);
        if (!this.popups.size && event.type() === Clutter.EventType.KEY_PRESS &&
            event.get_key_symbol() === Clutter.KEY_Escape) {
            this.menu.close(false);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    cancelTimer() {
        if (this.timer) GLib.source_remove(this.timer);
        this.timer = 0;
    }

    resumeAfter(delay) {
        this.cancelTimer();
        if (this.popups.size) return;
        this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this.timer = 0;
            this.release();
            if (!this.menu.isOpen || this.manager.grabbed) return GLib.SOURCE_REMOVE;
            if (Main.modalCount || this.manager._activeMenu !== this.menu) {
                this.menu.close(false);
                return GLib.SOURCE_REMOVE;
            }
            this.manager._grab();
            if (this.manager.grabbed) this.menu.actor.grab_key_focus();
            return GLib.SOURCE_REMOVE;
        });
    }

    release() {
        this.cancelTimer();
        this.stopPointerCheck();
        if (this.proxy) this.proxy.disconnect(this.proxyId);
        if (this.windowId) global.display.disconnect(this.windowId);
        if (this.stageId) global.stage.disconnect(this.stageId);
        this.proxy = null;
        this.windowId = this.stageId = 0;
        for (const [win, id] of this.popups) win.disconnect(id);
        this.popups.clear();
    }

    close() {
        this.release();
        // Keep observing focus after a click: launching a program can be slow.
        if (this.focusId) global.display.disconnect(this.focusId);
        this.focusId = 0;
        this.previous = null;
    }
};
