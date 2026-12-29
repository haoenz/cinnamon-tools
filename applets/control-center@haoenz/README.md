# Control Center

[简体中文](README.zh-CN.md) · [GPL-3.0-or-later](../../LICENSE)

Click the two switches in the panel to open Control Center. The screenshots show sample devices and apps in an isolated Cinnamon 6.8.7 X11 session. Notifications stay in their own applet.

![Control Center home](preview.png)

## Try it

Run the following command as your regular user from the repository root or the extracted ZIP. The installer needs Python 3 and GNU gettext.

```sh
sh scripts/install.sh control-center
```

Add **Control Center** in **System Settings → Applets**. Keep the **XApp Status Applet** on the same panel. Unpinned XApp icons move into the grid by default. To keep all the original panel icons visible while testing, right-click Control Center, open its configuration and turn off collection. An optional keyboard shortcut is available there. Control Center follows the desktop language. It includes English and Simplified Chinese.

- Scroll over the panel button to adjust volume in 5% steps. Middle-click to toggle mute.
- Click the left side of a tile to toggle Wi-Fi, Bluetooth, Night Light or power saving. Use the arrow to switch Wi-Fi networks, connect or disconnect paired devices, choose a Night Light schedule or switch power profiles. Use Blueman to pair new devices.
- The power mode tile shows a green leaf for Power Saver, blue scales for Balanced and an orange gauge for Performance. The details page lists the modes your system supports and marks the current one with a tinted background and a checkmark. Click another mode to switch immediately.
- With one Bluetooth adapter, the switch uses the running Blueman applet to clear software blocks. When its switch is unavailable or multiple adapters are present, Control Center uses BlueZ for the selected adapter. A physical radio switch must be turned on manually.
- Drag the sliders for sound and brightness. Sound details include output devices and individual playback streams. Brightness uses Cinnamon's screen backlight service. Per-monitor DDC/CI controls are unavailable.
- The footer provides battery status, settings, screen locking and the system shutdown dialog. Reopening the popup returns to the home page.

## Wi-Fi

The home tile shows the current signal strength. Click the arrow to see the connected network and nearby networks. Saved networks come first. A lock marks encrypted networks. Networks with the same name but different security types appear separately. The page requests a scan when opened and every 30 seconds while visible. Click **Refresh** to request another scan.

![Sample Wi-Fi networks on a separate Wayland desktop](preview-wifi.png)

Click an available network name to connect. Cinnamon prompts for a password when needed and NetworkManager saves the connection. **Join hidden network** opens the system dialog. Use **Network settings** to configure a new enterprise network. The switch in the header controls the Wi-Fi radio.

Click the connected network or the arrow beside a saved network to open its details. Copy individual IP addresses, gateways and DNS servers from the active connection. **Disconnect** keeps Wi-Fi on and preserves the profile. **Forget network** asks for confirmation before removing the selected profile. The automatic connection switch applies only to that profile.

![Connection details with sample addresses](preview-wifi-details.png)

Only **Show password** requests the selected personal network's saved key from NetworkManager. Access depends on system permissions and key storage. The password disappears after 15 seconds or when you leave the page. The applet never writes it to preferences or the clipboard.

Right-click Control Center on the panel and choose **Configure → Wi-Fi signal display**. The list and details default to the percentage reported by NetworkManager. **Signal strength (dBm)** uses the link or scan cache readings from `iw` when available. Where readings are missing, **≈** marks an estimate based on the usual −100 to −40 dBm scale. Values closer to zero indicate stronger signals.

The number at the top right of the Wi-Fi icon shows the generation. The GHz label along the bottom shows the band. The connected network uses link data when available. Other networks show the access point's advertised generation. Unknown generations are omitted. Hover over a row for the full description. Signal readings update in place. The list grows and shrinks as networks appear and disappear. Scroll when the list reaches the available screen height. Link speed describes the wireless link. Actual download speed also depends on the upstream network. Orange indicates limited connectivity or a captive portal, and red indicates a connection failure.

## Bluetooth menu

Left-click the Bluetooth tile to toggle power. Click the arrow to see Blueman’s full menu with all submenu options expanded on the same page. Opening this page starts the Blueman applet on demand if the system supports it. If Blueman is unavailable, the basic Bluetooth controls remain accessible. The tile and arrow ignore right-clicks. When Bluetooth is on, you can connect or disconnect paired devices below the menu.

Blueman and its enabled plugins supply the actions. These can include making the computer temporarily discoverable, sending files, managing devices and adapters, and configuring local services. Some actions are disabled while Bluetooth is off. The Bluetooth icon can stay pinned.

## Display layouts

Open **Display layouts** to see the relative positions, resolutions and refresh rates of your displays. Blue marks the primary display. Choose **Primary** to change it or **Only this** to use one screen. **Mirror** uses a shared resolution. After switching from an extended desktop on all displays to a single screen or a mirror, choose **Extend** to restore the previous arrangement.

![Display layouts on a separate Wayland desktop with sample data](preview-displays.png)

Adjust positions, rotation, scaling and refresh rates in **Display settings**. After confirming the changes, return to Control Center, choose **Save current** and enter a name. Click a saved layout to apply it. Presets with missing displays or incompatible modes are marked unavailable. Layouts are stored locally in the applet settings.

Cinnamon asks whether to keep a change. Press Esc or let the countdown expire to revert.

## Arrange controls and tray icons

Click the pencil at the top right. Move a module up or down with the arrows, click the check mark to hide it, or use the plus to restore it. The microphone starts hidden. Changes are saved immediately.

![Editing controls](preview-center.png)

Use the pin in the tray heading to manage panel icons. Pinned icons stay on the panel. The grid displays six icons per row and forwards left, middle and right clicks and scrolling to their apps. Instances with the same XApp name share pin and ordering preferences. Common WeChat and work account names start pinned.

The grid and tray editor mirror the original XApp graphics, including visual effects. For example, the work account stays blue in the grid when WeChat Work Icons is enabled.

Toggling a state or scrolling over an icon keeps Control Center open. Press Esc to go back one menu level, then Esc again to close Control Center. Clicking outside both menus or switching to another application window closes Control Center.

On Wayland, Control Center displays standard D-Bus menus when it can uniquely match them to tray icons. They float above or below the icon and scroll independently. Right-click opens the menu. Left-click keeps the original action, including opening the same menu for apps that use both buttons. If the menu is unavailable or the match is ambiguous, Control Center forwards the click to XApp, which may open a menu beside the center. X11 continues to use native app menus.

Only XApp icons on the same panel are collected. Legacy XEmbed icons, keyboard layout applets and notifications stay separate. Hiding duplicate sound, network and power buttons is optional. Panel edit mode temporarily restores icons. Hiding the tray module or turning off collection also restores XApp icons.

## Remove

Remove Control Center from the panel first and check that the original icons are back. Reinstall and enable it again to update. Run `sh scripts/uninstall.sh control-center` to remove the code while keeping your preferences.
