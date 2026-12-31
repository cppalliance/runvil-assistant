# test/live

Run local real-model diagnostics (`npm run test:live --prefix ui` for `live.mjs`, or `node ui/test/live/<script>.mjs` for targeted flows) before committing inference, tool or consent changes. Name scripts `live*.mjs` rather than `*.test.mjs`, and keep pure Node helper unit tests at `ui/unit/` root. Refuse to run in CI, use disposable profiles with `--select`, and reproduce defects with deterministic fixtures.
