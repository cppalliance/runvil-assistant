#!/bin/bash
set -euo pipefail
here="$(cd -- "$(dirname -- "$0")" && pwd)"
export GUI_TEST_SOURCE="$(realpath "${2:-$here/../../..}")"
export GUI_TEST_SUITE="${1:-smoke}"
case "$GUI_TEST_SUITE" in smoke|save-copy|project-selection|answer-sections) ;; *) echo 'Choose smoke, save-copy, project-selection or answer-sections' >&2; exit 2;; esac
export GUI_TEST_OUTPUT="$GUI_TEST_SOURCE/target/gui-test/$GUI_TEST_SUITE"
mkdir -p "$GUI_TEST_OUTPUT"
printf '{"passed":false,"suite":"%s","phase":"starting"}\n' "$GUI_TEST_SUITE" > "$GUI_TEST_OUTPUT/result.json"
docker compose -p runvil-assistant-gui-test -f "$here/compose.yaml" up --build --force-recreate --abort-on-container-exit --exit-code-from gui-test
# Compose can return zero after interruption. Parse the fresh result with Node
# in the existing image, without requiring host Node or starting another GUI.
timeout --signal=TERM --kill-after=5s 30s docker compose -p runvil-assistant-gui-test -f "$here/compose.yaml" \
  run --rm --no-deps -T --entrypoint node gui-test -e '
    const fs = require("node:fs");
    try {
      if (fs.statSync("/outputs/result.json").size > 65536) throw Error("Oversized result");
      const result = JSON.parse(fs.readFileSync("/outputs/result.json", "utf8"));
      if (!result || typeof result !== "object" || Array.isArray(result)
        || result.passed !== true || result.suite !== process.argv[1]) throw Error("No matching completed success result");
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  ' "$GUI_TEST_SUITE"
