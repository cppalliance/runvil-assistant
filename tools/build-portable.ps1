# Build the same portable application a Windows user can unzip and open.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot/..").Path
Push-Location -LiteralPath $root
$previous = $env:ASSISTANT_TEST_PORTABLE
try {
    cargo build --locked -p assistant-mcp --example mcp-fixture
    if ($LASTEXITCODE -ne 0) { throw 'Desktop fixture build failed' }
    cargo build --locked --release -p runvil-assistant
    if ($LASTEXITCODE -ne 0) { throw 'Release build failed' }
    $binary = Join-Path $root 'target/release/runvil-assistant.exe'
    $archive = Join-Path $root 'target/runvil-assistant-windows.zip'
    Compress-Archive -LiteralPath $binary -DestinationPath $archive -Force

    # The isolated desktop test extracts and runs the file in the archive.
    $env:ASSISTANT_TEST_PORTABLE = '1'
    node.exe ui/test/run.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Desktop verification failed' }
    Write-Host "Verified $archive"
} finally {
    $env:ASSISTANT_TEST_PORTABLE = $previous
    Pop-Location
}
