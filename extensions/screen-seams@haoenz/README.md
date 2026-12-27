# Screen Seams

[简体中文](README.zh-CN.md) · [GPL-3.0-or-later](../../LICENSE)

![Screen Seams illustrated example](preview.svg)

See where the pointer can cross when two displays have different sizes or offsets. The colored strips ignore clicks and scrolling.

Open the extension settings to mark passable edges, blocked edges or both. Choose a single color or assign different colors to pairs of displays. Pair overrides follow connector names, so moving a cable to another port may change the pairing.

- **Always visible** keeps the guides on screen.
- **Nearby** shows a guide only as the pointer approaches its segment. Set the distance in logical pixels.
- **Shortcut** starts with guides visible. Press Super + Shift + B to toggle them, or choose another shortcut.

Geometry follows the desktop layout. Corner contact alone does not create a crossing. Panel barriers can affect each direction differently. Temporary pointer constraints in apps, fast diagonal movement and exclusive fullscreen windows can lead to differences from the guides. Wayland uses pointer events. X11 proximity mode samples the pointer while active.

## Install

From the checkout or the extracted [release ZIP](https://github.com/haoenz/cinnamon-tools/releases), run the following command as your normal user. Python 3 and GNU gettext are required.

```sh
sh scripts/install.sh screen-seams
```

Enable **Screen Seams** in **System Settings → Extensions**. Disable it before updating or removing it. To uninstall the code and keep your preferences, run `sh scripts/uninstall.sh screen-seams`.
