# Notification Plus

[简体中文](README.zh-CN.md) · [Downloads](https://github.com/haoenz/cinnamon-tools/releases) · [GPL-3.0-or-later](../../LICENSE)

Group Cinnamon banners by app and use matching cards in the built-in notification center. Short titles share a line with the app name. Longer titles get their own line. The cards work without Blur Cinnamon.

![Calendar, file transfer and message cards captured in Cinnamon with sample data](preview.png)

## Using the cards

- Up to three apps appear at once. A fourth app waits for space. Critical notifications can take priority when a notification history applet is available.
- Click `1/2` to cycle through messages from the same app. Hover to pause the countdown and reveal the close button. Click **×** to dismiss just the current item. Move away to resume the countdown.
- Click a card for the default action or use the app's buttons. The body previews up to three lines of plain text. When the banner expires, the Notifications applet keeps individual messages according to its own settings, including full text and images.
- Choose the monitor, position, duration and fullscreen behavior in **System Settings → Notifications**. Click **Display a test notification** to try it.
- All displays use the same blur effect, limited to the area behind each card. During a partial redraw the card reuses its last complete background and requests a fresh frame. Graphics backends without blur support still show a translucent dark card.

## Notification center

![The Notifications applet showing a new notification count, an expanded WeChat group, a collapsed chat and calendar actions with sample data](preview-center.png)

Open the built-in **Notifications** applet on the panel. The header counts all notifications, including collapsed messages, and provides **Clear all** and notification settings. Each message retains its original links, images and actions. The applet still controls shortcuts and history. Banners work without the applet.

With both enhancements enabled, opening the center moves ordinary banners into history. New notifications go straight to the center with the usual sound settings. Critical alerts and transient notifications excluded from history still appear as banners.

An empty list or a list at the top updates live. When you scroll down, hover over an item or expand a conversation, new arrivals update the header count without moving the list. Click **↑ 3 new** to show them and jump to the latest arrival. Closing the center also merges them without replaying banners. **Clear all** includes pending items.

WeChat conversations appear together, most recent first. Each conversation initially shows its latest message. Click the count and arrow to reveal earlier messages or fold them away. **×** dismisses one notification. **Clear group** appears when expanded and dismisses all notifications in that conversation. Other apps retain their relative order.

Grouping uses the WeChat notification title. Identical contact or group names can be combined, including across accounts. Empty titles and recognized privacy placeholders stay separate. The extension does not read the chat database or parse message bodies to identify conversations.

Open **System Settings → Extensions → Notification Plus** and click the settings button. All three switches are on by default.

- **Enhance notification banners** controls grouped popups.
- **Enhance the notification center** controls the applet layout. Turn it off to restore the original menu with its history intact.
- **Blur the background** controls both enhanced surfaces. The center blurs only its outer menu and releases the background texture when closed.

## Install or remove

Run this command as your regular user from the extracted `notification-plus` ZIP or the repository root. The installer needs Python 3 and GNU gettext (`msgfmt`).

```sh
sh scripts/install.sh notification-plus
```

Enable **Notification Plus** in **System Settings → Extensions**. Disable it to restore Cinnamon's original banners and notification center. To uninstall, disable the extension first, then run the command below.

```sh
sh scripts/uninstall.sh notification-plus
```

Targets Cinnamon 6.8. Tested on Linux Mint 27 with Cinnamon 6.8.7 under Wayland. The extension uses Cinnamon's internal `MessageTray._showNotification` method and the layout of `notifications@cinnamon.org`. Retest after upgrading Cinnamon.
