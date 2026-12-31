#!/bin/bash
set -euo pipefail
openbox >/outputs/window-manager.log 2>&1 &
# Let D-Bus activate the portals once, with this display's inherited environment.
cd /work/source
exec node ui/test/container/runner.mjs "${1:-smoke}"
