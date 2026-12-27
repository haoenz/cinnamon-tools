#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
set -eu
cd "$(dirname "$0")/.."
for suite in tests/*.js; do
    cjs "$suite"
done
sh scripts/package.sh all
python3 tests/packages.py
