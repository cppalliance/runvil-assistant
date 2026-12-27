# WebView2 may decline remote debugging for an elevated app. Hosted Windows
# runners are administrators, so launch only the UI test at Basic User level.
param([string]$Run)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Resolve-Path "$PSScriptRoot/../..")
if ($Run) {
    $log = "target/window-test-$Run"
    try {
        whoami.exe /groups | Select-String 'S-1-16-' | Out-File "$log.txt"
        node.exe --test ui/test/window.test.mjs *>> "$log.txt"
        $code = $LASTEXITCODE
    } catch {
        $_ | Out-File "$log.txt" -Append
        $code = 1
    }
    [System.IO.File]::WriteAllText((Join-Path $PWD "$log.exit"), "$code")
    exit $code
}

$run = [guid]::NewGuid().ToString('N')
$log = "target/window-test-$run"
# The script path on the GitHub-hosted runner contains no spaces.
if ($PSCommandPath -match '\s') { throw "Expected a hosted runner workspace path without spaces" }
$argsList = '/trustlevel:0x20000', ('"powershell.exe -NoProfile -NonInteractive -File ' + $PSCommandPath + ' -Run ' + $run + '"')
$launcher = Start-Process -FilePath runas.exe -ArgumentList $argsList -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput "$log.out" -RedirectStandardError "$log.err"
if ($launcher.ExitCode -ne 0) {
    Get-Content -LiteralPath "$log.out", "$log.err"
    throw "Could not start basic-user test process ($($launcher.ExitCode))"
}

$deadline = [DateTime]::UtcNow.AddSeconds(100)
while (-not (Test-Path -LiteralPath "$log.exit") -and [DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 500
}
if (Test-Path -LiteralPath "$log.txt") { Get-Content -LiteralPath "$log.txt" }
if (-not (Test-Path -LiteralPath "$log.exit")) { throw "Desktop test timed out" }
if ((Get-Content -LiteralPath "$log.exit" -Raw) -ne '0') { throw "Desktop test failed" }
