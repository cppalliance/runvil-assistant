//! Compile static resources into Cargo's output directory.

use std::env;
use std::io;
use std::process::Command;

fn main() -> io::Result<()> {
    for input in ["src", "build.mjs", "package.json", "package-lock.json"] {
        println!("cargo::rerun-if-changed=../../ui/{input}");
    }
    let status = Command::new("node")
        .current_dir("../../ui")
        .arg("build.mjs")
        .arg(env::var_os("OUT_DIR").ok_or_else(|| io::Error::other("missing OUT_DIR"))?)
        .status()?;
    if !status.success() {
        return Err(io::Error::other(
            "UI build failed. Run npm ci --prefix ui first.",
        ));
    }
    Ok(())
}
