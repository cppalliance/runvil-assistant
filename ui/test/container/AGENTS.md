# test/container

Run unattended Linux/GTK WebView and AT-SPI native-dialog verification inside an isolated Docker display session (`./ui/test/container/run.ps1`). Mount the repository read-only, copy sources into the container workspace, bound every wait, and keep generated profiles and artifacts out of Git. Leave deterministic cross-platform feature scenarios in `ui/test/<area>/`.
