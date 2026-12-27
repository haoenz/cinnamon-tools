# Calendar Plus

[简体中文](README.zh-CN.md) · [Downloads](https://github.com/haoenz/cinnamon-tools/releases) · [GPL-3.0-or-later](../../LICENSE)

An independent applet for horizontal Cinnamon 6.8 panels. Designed for mainland China, it displays the clock, dates and events in Beijing time. The calendar interface uses Simplified Chinese. Preferences are available in English and Simplified Chinese.

![Two-line clock with the weekday, Gregorian date and Chinese lunar date](preview-clock.png)

Click the clock or press **Super+C** to open the calendar. The screenshot uses sample events.

![October 2026 with sample events on the left and holiday and workday badges on the right](preview.png)

## Install and enable

Install Python 3 and GNU gettext. From the extracted ZIP or the root of a checkout, run the following command as your normal user.

```sh
sh scripts/install.sh calendar-plus
```

In **System Settings → Applets**, remove your previous calendar from the panel to avoid duplicate clocks and shortcut conflicts. Add **Calendar Plus**. Right-click the clock and choose **Configure**. To update, disable the applet, reinstall and enable it again. To uninstall, remove it from the panel and run `sh scripts/uninstall.sh calendar-plus`. The script preserves existing preferences.

## Using the calendar

- The top row shows the time and weekday. Fixed Gregorian festivals replace the Gregorian date below. Lunar festivals, movable holidays and solar terms replace the lunar date independently. Both National Day and the Mid-Autumn Festival can appear together. Additional days off and make-up workdays get badges only.
- Select a day to see the stem-branch year and month, lunar date and stem-branch day below the grid. Festivals, solar terms and schedule notes appear on the second line. On days without notes the date is centered in the same space.
- Scroll to change months, click the header to choose a year and month, or click **今天** to return to today. Settings include the week start, ISO week numbers, festival categories and date replacement.
- The left pane shows the selected day's events. Dots mark dates with events. Turn off **Show Cinnamon events and mark event dates** for a compact calendar. The applet contacts Cinnamon's calendar service only while the popup is open and events are enabled.
- Click an event or **打开日历** to view or edit the selected day in Clockenstein or GNOME Calendar. The applet itself has read-only access to events.

## Calendar and data

The offline table covers 1901–2100. Following [GB/T 33661-2017](https://std.samr.gov.cn/gb/search/gbDetailed?id=n4aXcLrEnvA%3D&mode=p), the stem-branch year changes at Chinese New Year and the day changes at midnight in Beijing. The display uses the traditional names 正月, 冬月 and 腊月 for lunar months 1, 11 and 12. Leap months carry the prefix 闰. The supplementary stem-branch month changes on the civil date of each of the twelve *jie*, starting with the Beginning of Spring.

The table was generated offline with [tyme4ts 1.5.7](https://github.com/6tail/tyme4ts). Tests compare new moons and solar terms in 2026 and 2027 with the [Purple Mountain Observatory calendars](https://pmo.cas.cn/xwdt2019/kpdt2019/202203/t20220309_6386774.html). Other years have limited verification. Events close to midnight may differ from future published calendars.

The applet includes 2024–2027 mainland holiday schedules from [holiday-cn](https://github.com/NateScarlet/holiday-cn). By default it fetches missing schedules for the current year and, from October, the next year. You can turn this off or refresh manually. Requests to `raw.githubusercontent.com` specify the year only. Event data stays local. Schedules are cached under `$XDG_CACHE_HOME/calendar-plus@haoenz/`, normally in `~/.cache/`. Failed downloads preserve existing data. Badges are omitted for years without schedules.
