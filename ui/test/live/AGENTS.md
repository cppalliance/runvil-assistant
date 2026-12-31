# live

Runs local real-model diagnostic turns against configured providers before committing inference, tool, or consent changes. It refuses to run inside automated CI pipelines or replace deterministic loopback regression suites. Disposable profiles keep developer settings untouched, and any harness defect uncovered during live runs gets reproduced with a deterministic fixture test.
