# WebView2 won't expose its test debugger under an elevated host.
# https://github.com/MicrosoftEdge/WebView2Feedback/issues/5640
param([switch]$StandardUser, [switch]$Smoke)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Resolve-Path "$PSScriptRoot/../..")
$suites = @()
if ($Smoke) { $suites += 'smoke' }

if ($StandardUser) {
    $identity = whoami.exe /groups | Select-String 'S-1-16-'
    Write-Host $identity
    if ($identity -notmatch 'S-1-16-8192') { throw 'Expected a medium-integrity desktop session' }
    # Start-Process inherits the runner's profile variables. Use the
    # account's own registered profile, including for WebView2 and Node.
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $key = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid"
    $env:USERPROFILE = Get-ItemPropertyValue -LiteralPath $key -Name ProfileImagePath
    $env:HOME = $env:USERPROFILE
    $env:LOCALAPPDATA = Join-Path $env:USERPROFILE 'AppData\Local'
    $env:APPDATA = Join-Path $env:USERPROFILE 'AppData\Roaming'
    $env:TEMP = Join-Path $env:LOCALAPPDATA 'Temp'
    $env:TMP = $env:TEMP
    [void][System.IO.Directory]::CreateDirectory($env:TEMP)
    node.exe ui/test/run.mjs @suites
    exit $LASTEXITCODE
}

# Never provision a user on developer machines or self-hosted runners.
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    node.exe ui/test/run.mjs @suites
    exit $LASTEXITCODE
}

# The hosted administrator has UAC disabled. runas /trustlevel:0x20000
# still produced a High Mandatory Level token on this image.
$name = 'wvtest' + [guid]::NewGuid().ToString('N').Substring(0, 10)
$password = [System.Security.SecureString]::new()
foreach ($c in ('Wv7!' + [Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))).ToCharArray()) {
    $password.AppendChar($c)
}
$password.MakeReadOnly()
$user = New-LocalUser -Name $name -Password $password -AccountExpires (Get-Date).AddHours(1)
try {
    $users = Get-LocalGroup -SID 'S-1-5-32-545'
    if ((Get-LocalGroupMember -Group $users).SID -notcontains $user.SID) {
        Add-LocalGroupMember -Group $users -Member $user
    }
    $credentials = [pscredential]::new(".\$name", $password)
    $stdout = Join-Path $env:RUNNER_TEMP 'webview.stdout'
    $stderr = Join-Path $env:RUNNER_TEMP 'webview.stderr'
    $parameters = @{
        FilePath = Join-Path $PSHOME 'pwsh.exe'
        ArgumentList = '-NoProfile', '-NonInteractive', '-File', ('"' + $PSCommandPath + '"'), '-StandardUser'
        WorkingDirectory = $PWD.Path
        Credential = $credentials
        LoadUserProfile = $true
        WindowStyle = 'Hidden'
        RedirectStandardOutput = $stdout
        RedirectStandardError = $stderr
        Wait = $true
        PassThru = $true
    }
    if ($Smoke) { $parameters.ArgumentList += '-Smoke' }
    $test = Start-Process @parameters
    Get-Content -LiteralPath $stdout, $stderr
    if ($test.ExitCode -ne 0) { throw "Desktop test failed ($($test.ExitCode))" }
} finally {
    Remove-LocalUser -SID $user.SID
    $password.Dispose()
}
