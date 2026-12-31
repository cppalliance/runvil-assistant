# live

Run local real-model diagnostics (`npm run test:live --prefix ui` for `ui/test/live/live.mjs`, or `node ui/test/live/<script>.mjs` for targeted scenarios) alongside shared live helpers before committing inference, tool or consent changes. Leave deterministic fixture regressions to `ui/test/<area>/` and pure helper unit tests to `ui/unit/` root. Refuse to run in CI, isolate profiles so global defaults stay untouched, and reproduce discovered harness defects with deterministic fixtures.
