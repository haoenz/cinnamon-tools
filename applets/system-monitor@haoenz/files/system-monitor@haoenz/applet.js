// SPDX-License-Identifier: GPL-3.0-or-later
const Applet = imports.ui.applet;
const {Clutter, GLib, St} = imports.gi;
const Util = imports.misc.util;
const {Sampler} = imports.ui.extension.getCurrentExtension
    ? imports.ui.extension.getCurrentExtension().imports.sampler
    : require('./sampler'); // Cinnamon 6.6

class SystemMonitor extends Applet.Applet {
    constructor(orientation, height, instanceId) {
        super(orientation, height, instanceId);
        this.label = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this.label.clutter_text.set_single_line_mode(false);
        this.label.set_text('   — ↑      —      —\n   — ↓      —      —');
        this.actor.add_child(this.label);
        this.resize(height);
    }

    resize(height) {
        const fontSize = Math.max(8, Math.min(13, Math.floor(height / (3 * global.ui_scale))));
        this.label.set_style('font-family: "DejaVu Sans Mono"; font-size: ' + fontSize + 'px;');
    }

    on_panel_height_changed() {
        if (this.panel) this.resize(this.panel.height);
    }

    on_applet_added_to_panel() {
        this.sampler = new Sampler(text => imports.gettext.dgettext(this._uuid, text));
        this.refresh();
        this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            this.refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    async refresh() {
        if (this.busy || !this.sampler) return;
        this.busy = true;
        const sampler = this.sampler;
        try {
            const data = await sampler.sample();
            if (this.sampler !== sampler) return;
            this.label.set_text(data.top + '\n' + data.bottom);
            this.set_applet_tooltip(data.details);
        } catch (error) {
            if (!sampler.cancel.is_cancelled()) global.logError(error);
        } finally {
            this.busy = false;
        }
    }

    on_applet_clicked(event) {
        if (event.get_click_count() !== 2) return;
        for (const name of ['superlight', 'gnome-system-monitor', 'missioncenter', 'mate-system-monitor']) {
            const program = GLib.find_program_in_path(name);
            if (program) {
                Util.spawn([program]);
                return;
            }
        }
        const tr = text => imports.gettext.dgettext(this._uuid, text);
        imports.ui.main.notify(tr('System Monitor'), tr('No supported system monitor was found.'));
    }

    on_applet_removed_from_panel() {
        if (this.timer) GLib.source_remove(this.timer);
        this.timer = 0;
        if (this.sampler) this.sampler.cancel.cancel();
        this.sampler = null;
    }
}

function main(metadata, orientation, height, instanceId) {
    return new SystemMonitor(orientation, height, instanceId);
}
