// SPDX-License-Identifier: GPL-3.0-or-later
const {Clutter, St} = imports.gi;
const {Tooltip} = imports.ui.tooltips;
const CENTER = Clutter.ActorAlign.CENTER;

function box(style, vertical = false) {
    return new St.BoxLayout({vertical, style_class: style});
}

function label(text, style = '') {
    return new St.Label({text, style_class: style, y_align: CENTER});
}

function icon(name, size = 16) {
    return new St.Icon({icon_name: name + '-symbolic', icon_type: St.IconType.SYMBOLIC,
        icon_size: size, y_align: CENTER});
}

function button(child, title, click, style = 'ctc-action', mask = St.ButtonMask.ONE) {
    const actor = new St.Button({style_class: style, can_focus: true, track_hover: true,
        accessible_name: title, button_mask: mask});
    actor.set_child(child);
    actor.connect('clicked', click);
    if (child instanceof St.Icon || child instanceof Clutter.Clone) new Tooltip(actor, title);
    return actor;
}

function action(name, title, click, style) {
    return button(icon(name), title, click, style);
}

function expand(row, actor) {
    row.add(actor, {expand: true, x_fill: true});
}
