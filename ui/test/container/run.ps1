param(
    [ValidateSet('smoke', 'save-copy')][string]$Suite = 'smoke',
    [string]$Source = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path,
    [string]$Docker = ''
)
$ErrorActionPreference = 'Stop'
if (-not $Docker) {
    $dockerCommand = Get-Command docker -ErrorAction SilentlyContinue
    if ($dockerCommand) { $Docker = $dockerCommand.Source }
    else {
        $dockerCandidates = @(
            (Join-Path $env:LOCALAPPDATA 'Programs/DockerDesktop/resources/bin/docker.exe'),
            (Join-Path $env:ProgramFiles 'Docker/Docker/resources/bin/docker.exe')
        )
        $Docker = $dockerCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
    if (-not $Docker) { throw 'Docker CLI not found. Install/start Docker Desktop or pass -Docker with its executable path.' }
}
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$outputPath = Join-Path $sourcePath ('target/gui-test/' + $Suite)
New-Item -ItemType Directory -Force -Path $outputPath | Out-Null
$previousEnvironment = @{}
foreach ($name in @('GUI_TEST_SOURCE', 'GUI_TEST_OUTPUT', 'GUI_TEST_SUITE')) {
    $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name)
}
$env:GUI_TEST_SOURCE = $sourcePath
$env:GUI_TEST_OUTPUT = $outputPath
$env:GUI_TEST_SUITE = $Suite
try {
    & $Docker compose -p runvil-assistant-gui-test -f (Join-Path $PSScriptRoot 'compose.yaml') up --build --force-recreate --abort-on-container-exit --exit-code-from gui-test
    $guiTestExit = $LASTEXITCODE
} finally {
    foreach ($name in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name])
    }
}
exit $guiTestExit
