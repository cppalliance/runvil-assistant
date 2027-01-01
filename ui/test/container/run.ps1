param(
    [ValidateSet('smoke', 'save-copy', 'project-selection', 'answer-sections')][string]$Suite = 'smoke',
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
[IO.File]::WriteAllText((Join-Path $outputPath 'result.json'), (@{ passed = $false; suite = $Suite; phase = 'starting' } | ConvertTo-Json))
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
    if ($guiTestExit -eq 0) {
        try {
            $resultPath = Join-Path $outputPath 'result.json'
            if ((Get-Item -LiteralPath $resultPath).Length -gt 65536) { throw 'Oversized result' }
            $result = Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json -NoEnumerate
            if ($null -eq $result -or $result.GetType() -ne [System.Management.Automation.PSCustomObject] -or $result.passed -isnot [bool] -or $result.passed -ne $true -or $result.suite -cne $Suite) {
                throw 'The GUI test did not produce a matching completed success result.'
            }
        } catch {
            Write-Warning $_
            $guiTestExit = 1
        }
    }
} finally {
    foreach ($name in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name])
    }
}
exit $guiTestExit
