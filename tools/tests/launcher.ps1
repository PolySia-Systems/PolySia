# Disconnected Windows desktop, tunnel and synthetic installation for connect.ps1.
param([string] $Launcher)
$ErrorActionPreference = 'Stop'
$installationId = 'a' * 32
$projectName = 'polysia-launcher-qa'
function Read-Choice { return $global:answers.Dequeue() }
function Show-ConnectionDialog {
    param([string] $Message, $Actions)
    $choice = Read-Choice
    if (!$Actions.Contains($choice)) { throw 'Unexpected action' }
    if ($Actions.Contains('OK') -and $Actions['Yes'] -eq '&Connect wallet') { throw 'Signing during sign-in' }
    if ($Actions.Contains('Yes') -and $Actions.Keys[0] -eq 'Yes') { throw 'Default signing action' }
    return $choice
}
class Desktop {
    static [string] GetFolderPath([string] $name) { return $global:fixtureDesktop }
}
class Prompt {
    static [string] InputBox([string] $message, [string] $title) {
        if ($title -eq 'Verify release') { return $global:fixtureDigest }
        return 'fixture'
    }
    static [string] Show([string] $a, [string] $b, [string] $c, [string] $d, [string] $e) { return (Read-Choice) }
    static [string] Show([string] $a, [string] $b, [string] $c) { return (Read-Choice) }
    static [string] Show([string] $a, [string] $b) {
        if ($b -eq 'PolySia connection unavailable') {
            $global:launchEvents.Add($a)
            return 'OK'
        }
        return (Read-Choice)
    }
}
class Health {
    [bool] $AllowAutoRedirect
    [object] $Proxy
    [int] $Timeout
    static [Health] Create([string] $url) {
        if ($url -ne "http://127.0.0.1:$global:fixturePort/health") { throw 'Wrong origin' }
        return [Health]::new()
    }
    [object] GetResponse() { return (Read-Health) }
}
function Read-Health {
    if ($global:editLauncher) {
        [IO.File]::AppendAllText($global:editLauncher, "`n# changed during connection")
        $global:editLauncher = $null
    }
    if ($global:recover) { $global:recover = $false; throw 'Stopped' }
    $status = if ($global:limited) { 503 } else { 200 }
    $response = [pscustomobject]@{StatusCode=$status; Headers=@{'X-PolySia-Installation'=$installationId}}
    if ($global:changed -and $global:launchEvents.Contains('open http://127.0.0.1:19821/')) {
        $response.Headers['X-PolySia-Installation'] = 'c' * 32
    }
    $response | Add-Member ScriptMethod Dispose {}
    $response | Add-Member ScriptMethod GetResponseStream {
        $json = @{application='polysia'; environment=$projectName; ready=(!$global:limited); core_ready=$true
            error="matching_unavailable"; matching="unavailable"
            live_enabled=$true; mode='live'; release=@{source_revision='b' * 40}} | ConvertTo-Json
        return [IO.MemoryStream]::new([Text.Encoding]::UTF8.GetBytes($json))
    }
    return $response
}
function Add-Type {}
function Get-Command { return @{Source='Receive-Remote'} }
function Select-InstallArchive { return $global:fixtureArchive }
function Get-NetTCPConnection {
    param($State, $LocalAddress, $LocalPort, $ErrorAction)
    if ($global:busy) { return @{OwningProcess=111} }
    if ($LocalAddress) { return @{OwningProcess=731} }
}
function Start-PrivateTunnel($Options) {
    $result = Start-Process -FilePath 'Receive-Remote' -ArgumentList $Options
    $writer = [pscustomobject]@{}
    $writer | Add-Member ScriptMethod WriteLine {
        param($request)
        if ($request -cnotmatch '^connect [a-f0-9]{32} [a-f0-9]{40}$') { throw 'Unexpected request' }
        $global:launchEvents.Add($request)
        $global:reply = 'ready'
    }
    $result | Add-Member NoteProperty StandardInput $writer
    return $result
}
function Read-ConnectionReply { return $global:reply }
function Write-WalletInput {
    if ($global:reply -cne 'ready') { throw 'Unexpected input' }
    $accepted = (Read-Choice) -eq 'Yes'
    if ($accepted) { $global:launchEvents.Add('one protected input'); $global:reply = 'review' }
    else { $global:launchEvents.Add('input cancelled'); $global:reply = 'held' }
    return $accepted
}
function Start-Process {
    param($FilePath, $ArgumentList, [switch]$PassThru, $WindowStyle, [switch]$Wait)
    if ($FilePath -eq 'Receive-Remote' -and !$Wait) {
        $global:launchEvents.Add('tunnel ' + ($ArgumentList -join ' '))
        if ('StrictHostKeyChecking=yes' -notin $ArgumentList) { throw 'Missing verified host key' }
        $tunnel = [pscustomobject]@{Id=731; HasExited=($Mode -eq 'changed-key')}
        $tunnel | Add-Member ScriptMethod Kill { $global:launchEvents.Add('closed') }
        return $tunnel
    }
    if ($Wait) {
        $global:launchEvents.Add($FilePath + ' ' + ($ArgumentList -join ' '))
        return @{ExitCode=0}
    }
    $global:launchEvents.Add("open $FilePath")
}
function Receive-Remote {
    $global:launchEvents.Add('Receive-Remote ' + ($args -join ' '))
    $global:LASTEXITCODE = 0
    if ($args[-1] -like '*mktemp -d*') { return '/tmp/polysia-install.012345abcdef' }
    if ($args[-1] -like '* install --candidate *') {
        $global:LASTEXITCODE = $global:installStatus
        $global:installed = $true
        return 'Untrusted SSH text'
    }
    if ($args[-1] -eq 'issue') { return "$installationId 0123456789abcdef" }
}
function New-Object {
    $shell = [pscustomobject]@{}
    $shell | Add-Member ScriptMethod CreateShortcut {
        param($Path)
        if ([IO.File]::Exists($Path)) {
            $global:launchEvents.Add('inspect')
            return (ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($Path)))
        }
        $link = [pscustomobject]@{Path=$Path; TargetPath=''; WorkingDirectory=''; Arguments=''}
        $link | Add-Member ScriptMethod Save {
            $global:launchEvents.Add("shortcut " + $this.Arguments)
            # Model the native receiver's reported truncation and path normalization.
            $this.TargetPath = $this.TargetPath.ToUpperInvariant()
            if ($global:truncate -or $this.Arguments.Length -gt 1023) {
                $this.Arguments = $this.Arguments.Substring(0, [Math]::Min(1023, $this.Arguments.Length - 1))
            }
            [IO.File]::WriteAllText($this.Path, (ConvertTo-Json -InputObject $this))
        }
        return $link
    }
    return $shell
}
function Check-Launch {
    param([string] $Directory, [string] $Mode)
    $global:launchEvents = [Collections.Generic.List[string]]::new()
    $global:recover = $Mode -in 'recover','decline'
    $global:busy = $Mode -eq 'busy'
    $global:truncate = $Mode -eq 'truncated'
    $global:limited = $Mode -eq 'limited'
    $global:changed = $Mode -eq 'changed'
    $global:answers = [Collections.Queue]::new()
    $choices = switch ($Mode) {
        'recover' { 'Yes','OK','Yes','Yes','OK','Cancel' }
        'decline' { 'No' }
        'open'    { 'OK','Yes','Yes','OK','Cancel' }
        'repeat'  { 'Cancel' }
        'case'    { 'Cancel' }
        'saved'   { 'Cancel' }
        'retry'   { 'Retry','OK','Retry','Cancel' }
        'changed' { 'Retry' }
        'limited' { 'OK','Yes','OK','Cancel' }
        'cancel'  { 'OK','Yes','No','OK','Cancel' }
        'close'   { 'Cancel' }
    }
    foreach ($answer in $choices) { $global:answers.Enqueue($answer) }
    $params = @{Server='fixture'; Project=$projectName; Port=19821; Installation=$installationId}
    if ($Directory) { $params.ReleaseDirectory = $Directory }
    if ($Mode -in 'verify','busy','changed-key') { $params.VerifyOnly = $true }
    if ($Mode -eq 'edited') {
        $params.CreateShortcut = $true
        $global:editLauncher = $Launcher
    }
    if ($Mode -in 'open','repeat','case','alias','unrelated','unreadable','other-directory','arguments-case','truncated') {
        $params.Remove('Installation')
        $params.CreateShortcut = $true
        if ($Mode -eq 'alias') { $params.Server = 'other' }
    }
    if ($Mode -in 'default','last-pair','last','overflow') {
        if ($Mode -eq 'default') { $params.Remove('Port') }
        elseif ($Mode -eq 'last-pair') { $params.Port = 65534 }
        else { $params.Port = 65535 }
        $params.Monitoring = $Mode -ne 'last'
        $params.VerifyOnly = $Mode -ne 'overflow'
    }
    $global:fixturePort = if ($params.Port) { $params.Port } else { 18765 }
    if ($Mode -eq 'wrong') { $params.Installation = 'c' * 32; $params.VerifyOnly = $true }
    try {
        if ($Mode -eq 'saved') {
            $prefix = '-NoProfile -WindowStyle Hidden -Command "'
            $link = ConvertFrom-Json -InputObject $saved
            $stored = $link.Arguments
            if (!$stored.StartsWith($prefix) -or !$stored.EndsWith('"')) { throw 'Invalid shortcut command' }
            Push-Location -LiteralPath $link.WorkingDirectory
            try {
                & ([scriptblock]::Create($stored.Substring($prefix.Length, $stored.Length - $prefix.Length - 1))) | Out-Null
            } finally { Pop-Location }
        } else {
            & $Launcher @params | Out-Null
        }
        if ($Mode -in 'invalid','wrong','busy','changed-key') { throw 'Accepted rejected input' }
    } catch {
        if ($Mode -notin 'invalid','wrong','busy','changed-key' -or $_.Exception.Message -eq 'Accepted rejected input') { throw }
    }
    if ($global:answers.Count) { throw "Unused choices for $Mode" }
    [pscustomobject]@{directory=$Directory; mode=$Mode; events=$global:launchEvents}
}
$standalone = $Launcher
$global:fixtureArchive = $Launcher
$global:fixtureDigest = (Get-FileHash -LiteralPath $Launcher -Algorithm SHA256).Hash
$global:fixtureDesktop = Join-Path (Split-Path -Parent $Launcher) ([guid]::NewGuid().ToString())
[void][IO.Directory]::CreateDirectory($global:fixtureDesktop)
$global:fixturePort = 19821
foreach ($global:installStatus in 1,130,255,0) {
    $global:installed = $false
    $global:launchEvents = [Collections.Generic.List[string]]::new()
    $global:answers = [Collections.Queue]::new()
    $global:answers.Enqueue('Yes')
    if (!$global:installStatus) { $global:answers.Enqueue('Cancel') }
    & $Launcher -Project $projectName -Port 19821 | Out-Null
    $last = $global:launchEvents[-1]
    if (!$global:installed -or $global:answers.Count -or $last -like '*Untrusted SSH*') {
        throw "Invalid install response for status $global:installStatus after $($global:launchEvents.Count) steps"
    }
    if ($global:installStatus -eq 0) {
        if ($last -ne 'closed') { throw 'Verified install did not open' }
    } elseif ($global:installStatus -eq 130) {
        if ($last -notlike '*Only if*same archives*') { throw 'Missing interrupted setup guidance' }
    } elseif ($last -notlike '*Keep all data*SSH target*verified tools*original installation*' -or
              $last -like '*same archives*') { throw 'Unsafe installation retry guidance' }
}
$results = foreach ($directory in '', ('/home/operator/' + ('long-release-' * 8) + 'Release')) {
    $Launcher = $standalone
    $global:fixtureDesktop = Join-Path (Split-Path -Parent $Launcher) ([guid]::NewGuid().ToString())
    [void][IO.Directory]::CreateDirectory($global:fixtureDesktop)
    $path = Join-Path $global:fixtureDesktop "PolySia $projectName aaaaaaaa.lnk"
    if (!$directory) {
        # Exercise the server-pinned cache as well as a standalone launcher.
        $pin = (Get-FileHash -LiteralPath $standalone -Algorithm SHA256).Hash.ToLowerInvariant()
        $Launcher = Join-Path (Split-Path -Parent $standalone) "connect-$pin.ps1"
        [IO.File]::Copy($standalone, $Launcher)
        Check-Launch $directory 'edited'
        if ([IO.File]::Exists($path)) { throw 'Trusted an edited launcher' }
        [IO.File]::Copy($standalone, $Launcher, $true)
    }
    Check-Launch $directory 'truncated'
    if ([IO.Directory]::GetFiles($global:fixtureDesktop).Length) { throw 'Published an incomplete shortcut' }
    Check-Launch $directory 'open'
    $saved = [IO.File]::ReadAllText($path)
    Check-Launch $directory 'saved'
    foreach ($mode in 'repeat','case','alias','unrelated','other-directory','arguments-case','unreadable') {
        $other = ConvertFrom-Json -InputObject $saved
        switch ($mode) {
            'case' { $other.WorkingDirectory = $other.WorkingDirectory.ToUpperInvariant() }
            'unrelated' { $other.TargetPath = 'unrelated.exe' }
            'other-directory' { $other.WorkingDirectory += '-other' }
            'arguments-case' { $other.Arguments = $other.Arguments.Replace('-Server fixture', '-Server Fixture') }
        }
        [IO.File]::WriteAllText($path, (ConvertTo-Json -InputObject $other))
        if ($mode -eq 'unreadable') { [IO.File]::WriteAllText($path, 'unreadable') }
        $before = [IO.File]::ReadAllText($path)
        Check-Launch $directory $mode
        if ([IO.File]::ReadAllText($path) -cne $before) { throw 'Replaced existing shortcut' }
    }
    if ([IO.Directory]::GetFiles($global:fixtureDesktop).Length -ne 1) { throw 'Unexpected desktop file' }
    foreach ($mode in 'verify','recover','wrong','changed-key','busy','decline','retry','changed','limited','cancel','close') { Check-Launch $directory $mode }
}
foreach ($mode in 'default','last-pair','last','overflow') { $results += Check-Launch '' $mode }
$results += Check-Launch '/tmp/../other' 'invalid'
ConvertTo-Json -InputObject $results -Depth 4 -Compress
