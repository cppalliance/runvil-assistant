# Runvil Assistant

Open the desktop app, type a draft, and start another with **New chat** or
**Ctrl+N**. Select a draft in the sidebar to return to it. Drafts currently
last until the window closes. Sending requests is pending.

## Run on Windows

Install stable Rust with the MSVC toolchain, Visual Studio C++ build tools,
WebView2 and Node.js 24. From the repository root run

```powershell
npm ci --prefix ui --ignore-scripts
cargo run --locked
```

Cargo builds and embeds the TypeScript UI. The executable starts its own
loopback server and opens a Tauri window. Run `cargo build --locked --release`
to produce `target/release/runvil-assistant.exe`. Node.js is only needed to build.

## Check a change

```powershell
npm run check --prefix ui
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets --all-features -- -D warnings
cargo test --locked --workspace --all-features
npm test --prefix ui
```

The desktop test uses the debug executable and a disposable WebView2 profile.
The Rust integration test starts a real server and checks the embedded assets,
the WebSocket handshake, origin restrictions and shutdown.
