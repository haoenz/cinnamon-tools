# Contributing to Cinnamon Tools

Each tool has a stable UUID and lives under `applets/<uuid>` or `extensions/<uuid>`. Its installable files belong in `files/<uuid>/`. Keep the runtime independent of the other tools. Use the UUID as the gettext domain and keep English strings, the Simplified Chinese catalog and both guides in sync.

## Check a change

Run the following commands from the checkout. The tests need Python 3, gettext and Cinnamon's JavaScript interpreter (`cjs`).

```sh
sh scripts/test.sh
sh scripts/package.sh all
```

Automated tests use a temporary home for the installer. They exercise geometry, simulated compositor callbacks, notification grouping and timing, tray updates, key bindings and live Linux sampling. Also test changes to the UI in Cinnamon. Enable the tool, check the feature, disable it, and verify that callbacks, guides and shortcuts have been released. Report the Cinnamon version and session type used. Use sample data in screenshots.

## Calendar Plus data

The applet uses a checked-in table. Rebuild it only when working on calendar data. The generator uses Node.js and the pinned version of tyme4ts in a temporary directory.

```sh
dev=$(mktemp -d)
npm install --prefix "$dev" --no-audit --ignore-scripts tyme4ts@1.5.7
NODE_PATH="$dev/node_modules" node scripts/calendar-table.cjs
cjs tests/calendar.js
```

Check new moon and solar term dates against the [Purple Mountain Observatory calendars](https://pmo.cas.cn/xwdt2019/kpdt2019/202203/t20220309_6386774.html). Keep the State Council notice URLs in each year's holiday data and update the source notes and tests when adding a year. Use sample events in screenshots.

## Package and release

The version of each tool lives in its own `metadata.json`. Run `sh scripts/package.sh system-monitor` to create a standalone ZIP in `dist/`. Use `all` for the collection. Check that new runtime file types are included in the package allowlist.

Pushing a collection tag such as `v0.1.0` runs the checks and publishes all ZIPs with checksums. An individual tag such as `calendar-plus-v0.1.0` publishes only that tool. Update the relevant versions before tagging.

Contributions are licensed under [GPL-3.0-or-later](LICENSE).
