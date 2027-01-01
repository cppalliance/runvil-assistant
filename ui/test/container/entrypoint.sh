#!/bin/bash
set -euo pipefail
suite="${1:-smoke}"
case "$suite" in smoke|save-copy|project-selection|answer-sections) ;; *) echo 'Choose smoke, save-copy, project-selection or answer-sections' >&2; exit 2;; esac
mkdir -p /work/source /outputs
# These exact files belong to this runner; never present an older attempt's
# screenshot/export as evidence for a new attempt, even if its build fails.
rm -f -- /outputs/native-smoke.png /outputs/save-cancel-dialog.png \
  /outputs/save-selected-destination.png /outputs/save-replace-confirmation.png \
  /outputs/save-complete.png /outputs/failure.png /outputs/failed-copy.md \
  /outputs/saved-copy.md /outputs/driver.log /outputs/window-manager.log \
  /outputs/portal-gtk.log /outputs/portal.log /outputs/build.log /outputs/npm.log \
  /outputs/project-selection-refused.png /outputs/project-selection-added.png \
  /outputs/answer-sections-open.png /outputs/answer-sections-target.png
printf '{"passed":false,"suite":"%s","phase":"building"}\n' "$suite" > /outputs/result.json
: > /outputs/events.jsonl
# Copy only build/test inputs. No host git state, profiles, credentials, binaries,
# node_modules, or unrelated files enter the writable container workspace.
for item in Cargo.toml Cargo.lock; do cp "/source/$item" "/work/source/$item"; done
for item in crates ui icons; do
  rsync -r --delete --exclude target --exclude node_modules --exclude gen \
    --exclude .git --exclude '.env*' "/source/$item/" "/work/source/$item/"
done
find /work/source/crates /work/source/ui /work/source/icons -type f ! -path '*/node_modules/*' -exec touch {} +
cd /work/source
export CARGO_TARGET_DIR=/work/target
export XDG_RUNTIME_DIR=/work/runtime
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"
timeout --signal=TERM --kill-after=30s 10m npm ci --prefix ui --no-audit --no-fund 2>&1 | tee /outputs/npm.log
timeout --signal=TERM --kill-after=30s 45m cargo build --locked --bin rv-assistant 2>&1 | tee /outputs/build.log
printf '{"passed":false,"suite":"%s","phase":"gui"}\n' "$suite" > /outputs/result.json
exec timeout --signal=TERM --kill-after=10s 5m \
  xvfb-run --auto-servernum --server-args='-screen 0 1280x900x24 -nolisten tcp' \
  dbus-run-session -- \
  /opt/gui-test/desktop-session.sh "$suite"
