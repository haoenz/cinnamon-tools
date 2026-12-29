// SPDX-License-Identifier: GPL-3.0-or-later
const {Atk, Clutter, Pango, St} = imports.gi;
const Main = imports.ui.main;
const Me = imports.ui.extension.getCurrentExtension();
const Groups = Me.imports.groups;
const Backdrop = Me.imports.backdrop;
const _ = text => imports.gettext.dgettext('notification-plus@haoenz', text);

function label(text, style) {
    const actor = new St.Label({text, style_class: style});
    actor.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return actor;
}

function iconFor(n) {
    const app = n.source.app;
    const icon = n._icon;
    const gicon = app?.get_app_info()?.get_icon() || icon?.gicon;
    if (gicon || icon?.icon_name) {
        const source = gicon ? {gicon} : {icon_name: icon.icon_name};
        return new St.Icon({...source, icon_type: St.IconType.FULLCOLOR, icon_size: 40});
    }
    if (icon) {
        const size = 40 * global.ui_scale;
        return new Clutter.Clone({source: icon, width: size, height: size, reactive: false});
    }
    return new St.Icon({icon_name: 'dialog-information', icon_size: 40});
}

function control(name, style, clicked) {
    const button = new St.Button({style_class: style, can_focus: true, track_hover: true,
        accessible_name: name});
    button.connect('clicked', clicked);
    return button;
}

function actionRow(n) {
    const row = new St.BoxLayout({style_class: 'np-actions'});
    for (const original of n._actionArea.get_children()) {
        const text = original.label || original.accessible_name || original.child?.icon_name || '';
        const button = control(text, 'np-action', () => {
            if (!n._destroyed && original.get_parent() === n._actionArea)
                original.emit('clicked', 1);
        });
        if (original.child instanceof St.Icon)
            button.set_child(new St.Icon({icon_name: original.child.icon_name, icon_size: 16}));
        else
            button.set_child(label(text, 'np-action-text'));
        row.add(button, {expand: true, x_fill: true});
    }
    return row;
}

var Card = class Card {
    constructor(owner, group, fullscreen) {
        this.owner = owner;
        this.group = group;
        this.actor = new St.Button({style_class: 'np-card np-glass', track_hover: true,
            can_focus: true, x_fill: true, y_fill: true, opacity: 0,
            accessible_role: Atk.Role.NOTIFICATION});
        this.setBlur(owner.blur);
        this.actor.connect('clicked', () => {
            const n = group.current;
            if (n && !n._destroyed) n.actor.emit('clicked', 1);
        });
        this.actor.connect('notify::hover', () => {
            this.syncClose();
            if (this.actor.hover) owner.pause(group);
            else owner.resume(group);
        });
        Main.layoutManager.addChrome(this.actor, {visibleInFullscreen: fullscreen});
    }

    setBlur(enabled) {
        if (this.blur === enabled) return;
        this.blur = enabled;
        this.detach?.();
        this.detach = enabled ? Backdrop.attach(this.actor) : null;
        this.actor.queue_redraw();
    }

    syncClose() {
        if (this.close) this.close.opacity = this.actor.hover || this.close.has_key_focus() ? 255 : 0;
    }

    draw(width, urgent) {
        const group = this.group;
        const n = group.current;
        const body = n._bodyUrlHighlighter?.actor.clutter_text.text?.trim() || '';
        const parts = Groups.heading(n.source.title, n._titleLabel.clutter_text.text, !!body);
        const title = parts.title || _('Notification');
        const actor = this.actor;
        actor.accessible_name = [parts.source, title, body].filter(Boolean).join('\n');
        if (urgent) actor.add_style_class_name('np-urgent');
        else actor.remove_style_class_name('np-urgent');
        actor.set_width(width);
        const row = new St.BoxLayout({style_class: 'np-row'});
        const lines = new St.BoxLayout({vertical: true, style_class: 'np-lines'});
        const header = new St.BoxLayout({style_class: 'np-heading'});
        const main = label(parts.source || title, parts.source ? 'np-app' : 'np-title');
        header.add(main, {expand: true, x_fill: true, y_fill: false, y_align: St.Align.MIDDLE});
        this.counter = null;
        if (group.items.length > 1) {
            this.counter = control(_('Next notification from this app'), 'np-counter', () => {
                group.next();
                this.owner.refresh(group);
            });
            this.counter.label = group.counter;
            header.add(this.counter, {y_fill: false, y_align: St.Align.MIDDLE});
        }
        this.close = control(_('Dismiss notification'), 'np-close', () => this.owner.dismiss(group));
        this.close.set_child(new St.Icon({icon_name: 'window-close-symbolic',
            icon_type: St.IconType.SYMBOLIC, icon_size: 14}));
        this.close.connect('key-focus-in', () => this.syncClose());
        this.close.connect('key-focus-out', () => this.syncClose());
        this.syncClose();
        header.add(this.close, {y_fill: false, y_align: St.Align.MIDDLE});
        lines.add_child(header);
        if (parts.source) lines.add_child(label(title, 'np-title'));
        row.add(iconFor(n), {y_fill: false, y_align: St.Align.START});
        row.add(lines, {expand: true, x_fill: true});
        const previous = actor.child;
        actor.set_child(row);
        if (previous) previous.destroy();

        if (body) {
            // Measure with the current theme font, including CJK fallback fonts.
            const available = width - (2 * 17 + 40 + 12) * global.ui_scale;
            const text = label('Ag国', 'np-body');
            lines.add_child(text);
            const line = text.get_preferred_height(available)[1];
            text.clutter_text.line_wrap = true;
            text.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            text.text = body;
            text.set_width(available);
            text.set_height(Math.min(3 * line, text.get_preferred_height(available)[1]));
        }
        if (n._actionArea) lines.add_child(actionRow(n));
    }

    place(x, y, bottom) {
        const actor = this.actor;
        if (!this.visible) {
            this.visible = true;
            actor.set_position(x, y);
            actor.translation_y = (bottom ? 12 : -12) * global.ui_scale;
            actor.ease({opacity: 255, translation_y: 0, duration: 190,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
        } else if (this.x !== x || this.y !== y) {
            actor.ease({x, y, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
        this.x = x;
        this.y = y;
    }

    leave(done) {
        this.actor.set_hover(false);
        this.actor.reactive = false;
        this.actor.ease({opacity: 0, translation_x: 50 * global.ui_scale,
            duration: 160, mode: Clutter.AnimationMode.EASE_IN_QUAD, onComplete: done});
    }

    destroy() {
        // Chrome untracks destroyed actors. Removing a hovered St widget
        // from its stage first can trigger a theme lookup after unparenting.
        this.actor.remove_all_transitions();
        this.actor.hide();
        this.actor.destroy();
    }
};
