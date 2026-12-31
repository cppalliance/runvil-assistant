#!/bin/bash
set -euo pipefail
here="$(cd -- "$(dirname -- "$0")" && pwd)"
export GUI_TEST_SOURCE="$(realpath "${2:-$here/../../..}")"
export GUI_TEST_SUITE="${1:-smoke}"
case "$GUI_TEST_SUITE" in smoke|save-copy) ;; *) echo 'Choose smoke or save-copy' >&2; exit 2;; esac
export GUI_TEST_OUTPUT="$GUI_TEST_SOURCE/target/gui-test/$GUI_TEST_SUITE"
mkdir -p "$GUI_TEST_OUTPUT"
docker compose -p runvil-assistant-gui-test -f "$here/compose.yaml" up --build --force-recreate --abort-on-container-exit --exit-code-from gui-test
