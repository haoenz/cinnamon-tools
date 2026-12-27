# Contributing to Cinnamon Tools

Each tool has a stable UUID and lives under `applets/<uuid>` or `extensions/<uuid>`. Its installable files belong in `files/<uuid>/`. Keep the runtime independent of the other tools. Use the UUID as the gettext domain and keep English strings, the Simplified Chinese catalog and both guides in sync.

## Check a change

Run the following commands from the checkout. The tests need Python 3, gettext and Cinnamon's JavaScript interpreter (`cjs`).

```sh
sh scripts/test.sh
sh scripts/package.sh all
```

Automated tests use a temporary home for the installer. They exercise geometry, simulated compositor callbacks, tray updates, key bindings and live Linux sampling. Also test changes to the UI in Cinnamon. Enable the tool, check the feature, disable it, and verify that callbacks, guides and shortcuts have been released. Report the Cinnamon version and session type used.

## Package and release

The version of each tool lives in its own `metadata.json`. Run `sh scripts/package.sh system-monitor` to create a standalone ZIP in `dist/`. Use `all` for the collection. Check that new runtime file types are included in the package allowlist.

Pushing a collection tag such as `v0.1.0` runs the checks and publishes the four ZIPs with checksums. An individual tag such as `screen-seams-v0.1.1` publishes only that tool. Update the relevant versions before tagging.

Contributions are licensed under [GPL-3.0-or-later](LICENSE).
