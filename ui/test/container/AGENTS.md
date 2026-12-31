# container

Run unattended Linux WebKit2GTK and AT-SPI native GTK Save-dialog verification inside an isolated Docker display session (`./ui/test/container/run.ps1` or `bash ui/test/container/run.sh`). Leave host WebView2 feature scenarios to `ui/test/<area>/`. Mount the repository read-only, touch copied sources before building, keep container scripts LF-terminated, bound every wait, and keep generated profiles and artifacts out of Git.
