# SPDX-License-Identifier: GPL-3.0-or-later
import gettext
from pathlib import Path

from gi.repository import Gdk, Gio, GLib, Gtk, Pango
from xapp.SettingsWidgets import SettingsWidget

_ = gettext.translation(
    "screen-seams@haoenz", Path.home() / ".local/share/locale", fallback=True,
).gettext

BUS_NAME = "org.Cinnamon"
OBJECT_PATH = "/org/Cinnamon/ScreenSeams"
INTERFACE = "org.Cinnamon.ScreenSeams"


class PairColors(SettingsWidget):
    def __init__(self, info, key, settings):
        super().__init__()
        instance = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, settings.uuid, -1)
        self._application = Gio.Application(application_id=INTERFACE + ".Settings.i" + instance)
        self._application.register(None)
        if self._application.get_is_remote():
            self._application.activate()
            self._duplicate_handler = self.connect("hierarchy-changed", self._close_duplicate)
            return
        self._activation_handler = self._application.connect("activate", self._present_window)

        self._key = key
        self._settings = settings
        self._pairs = None
        self._buttons = {}

        self.set_orientation(Gtk.Orientation.VERTICAL)
        self.set_spacing(8)
        self.pack_start(Gtk.Label(label=info["description"], xalign=0), False, False, 0)
        self._rows = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        self.pack_start(self._rows, False, False, 0)
        self._show_pairs([])
        settings.listen(key, self._sync_colors)

        object_path = OBJECT_PATH + "/" + instance
        self._bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self._subscription = self._bus.signal_subscribe(
            BUS_NAME, INTERFACE, "PairsChanged", object_path, None,
            Gio.DBusSignalFlags.NONE, self._on_pairs_changed,
        )
        self._request = Gio.Cancellable()
        self._bus.call(
            BUS_NAME, object_path, INTERFACE, "GetPairs", None,
            GLib.VariantType.new("(a(sss))"), Gio.DBusCallFlags.NONE, 1500,
            self._request, self._on_pairs_loaded,
        )
        self.connect("destroy", self._disconnect)

    def _close_duplicate(self, _widget, _previous_toplevel):
        window = self.get_toplevel()
        if isinstance(window, Gtk.Window):
            self.disconnect(self._duplicate_handler)
            window.set_no_show_all(True)
            GLib.idle_add(window.destroy)

    def _present_window(self, _application):
        window = self.get_toplevel()
        if isinstance(window, Gtk.Window):
            window.present()

    def _on_pairs_loaded(self, connection, result, _user_data=None):
        try:
            pairs, = connection.call_finish(result).unpack()
        except GLib.Error:
            # The extension may be disabled while its preferences are open.
            return
        self._show_pairs(pairs)

    def _on_pairs_changed(self, _connection, _sender, _path, _interface, _signal, parameters, _user_data=None):
        pairs, = parameters.unpack()
        self._show_pairs(pairs)

    def _show_pairs(self, pairs):
        if pairs == self._pairs:
            return
        self._pairs = pairs
        self._buttons.clear()
        for child in self._rows.get_children():
            child.destroy()

        if not pairs:
            self._rows.pack_start(
                Gtk.Label(label=_("No pairs of displays to configure."), xalign=0), False, False, 0,
            )
        for pair_id, name, default in pairs:
            row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
            label = Gtk.Label(label=name, xalign=0, ellipsize=Pango.EllipsizeMode.END)
            label.set_tooltip_text(name)
            row.pack_start(label, True, True, 0)

            chooser = Gtk.ColorButton(title=_("Choose a color for %s") % name, use_alpha=False)
            chooser.get_accessible().set_name(_("Color for %s") % name)
            chooser.connect("color-set", self._set_color, pair_id)
            row.pack_start(chooser, False, False, 0)
            reset = Gtk.Button(label=_("Reset to automatic"))
            reset.connect("clicked", self._reset_color, pair_id)
            row.pack_start(reset, False, False, 0)
            self._rows.pack_start(row, False, False, 0)
            self._buttons[pair_id] = (default, chooser, reset)

        self._sync_colors()
        self._rows.show_all()

    def _overrides(self):
        overrides = self._settings.get_value(self._key)
        return overrides if isinstance(overrides, dict) else {}

    def _sync_colors(self, *_args):
        overrides = self._overrides()
        for pair_id, (default, chooser, reset) in self._buttons.items():
            rgba = Gdk.RGBA()
            value = overrides.get(pair_id)
            if not isinstance(value, str) or not rgba.parse(value):
                rgba.parse(default)
            rgba.alpha = 1.0
            chooser.set_rgba(rgba)
            reset.set_sensitive(pair_id in overrides)

    def _set_color(self, chooser, pair_id):
        overrides = self._overrides().copy()
        overrides[pair_id] = chooser.get_rgba().to_string()
        self._settings.set_value(self._key, overrides)

    def _reset_color(self, _button, pair_id):
        overrides = self._overrides().copy()
        overrides.pop(pair_id, None)
        self._settings.set_value(self._key, overrides)

    def _disconnect(self, _widget):
        self._request.cancel()
        self._bus.signal_unsubscribe(self._subscription)
        self._application.disconnect(self._activation_handler)
        self._application = None
