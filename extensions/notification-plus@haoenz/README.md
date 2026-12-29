# Notification Plus

[简体中文](README.zh-CN.md) · [Downloads](https://github.com/haoenz/cinnamon-tools/releases) · [GPL-3.0-or-later](../../LICENSE)

Group Cinnamon banners by app. Short titles share a line with the app name. Longer titles get their own line. The cards work without Blur Cinnamon.

![Calendar, file transfer and message cards captured in Cinnamon with sample data](preview.png)

## Using the cards

- Up to three apps appear at once. A fourth app waits for space. Critical notifications can take priority when a notification history applet is available.
- Click `1/2` to cycle through messages from the same app. Hover to pause the countdown and reveal the close button. Click **×** to dismiss just the current item. Move away to resume the countdown.
- Click a card for the default action or use the app's buttons. The body previews up to three lines of plain text. When the banner expires, the Notifications applet keeps individual messages according to its own settings, including full text and images.
- Choose the monitor, position, duration and fullscreen behavior in **System Settings → Notifications**. Click **Display a test notification** to try it.
- All displays use the same blur effect, limited to the area behind each card. During a partial redraw the card reuses its last complete background and requests a fresh frame. Graphics backends without blur support still show a translucent dark card.

## Install or remove

Run this command as your regular user from the extracted `notification-plus` ZIP or the repository root. The installer needs Python 3 and GNU gettext (`msgfmt`).

```sh
sh scripts/install.sh notification-plus
```

Enable **Notification Plus** in **System Settings → Extensions**. Disable it to restore Cinnamon's original banners. To uninstall, disable the extension first, then run the command below.

```sh
sh scripts/uninstall.sh notification-plus
```

Targets Cinnamon 6.8. Tested on Linux Mint 27 with Cinnamon 6.8.7 under Wayland. The extension uses Cinnamon's internal `MessageTray._showNotification` method. Retest after upgrading Cinnamon.
