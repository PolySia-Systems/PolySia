# Disconnected Windows desktop, tunnel and Shadow server for connect.ps1.
param([string] $Launcher)
$ErrorActionPreference = 'Stop'
$installationId = 'a' * 32
$projectName = 'polysia-launcher-qa'
function Read-Choice { return $global:answers.Dequeue() }
class Desktop {
    static [string] GetFolderPath([string] $name) { return [IO.Path]::GetTempPath() }
}
class Prompt {
    static [string] Show([string] $a, [string] $b, [string] $c, [string] $d, [string] $e) { return (Read-Choice) }
    static [string] Show([string] $a, [string] $b, [string] $c) { return (Read-Choice) }
    static [string] Show([string] $a, [string] $b) { return (Read-Choice) }
}
class Health {
    [bool] $AllowAutoRedirect
    [object] $Proxy
    [int] $Timeout
    static [Health] Create([string] $url) {
        if ($url -ne 'http://127.0.0.1:19821/health') { throw 'Wrong origin' }
        return [Health]::new()
    }
    [object] GetResponse() { return (Read-Health) }
}
function Read-Health {
    if ($global:recover) { $global:recover = $false; throw 'Stopped' }
    $response = [pscustomobject]@{StatusCode=200; Headers=@{'X-PolySia-Installation'=$installationId}}
    $response | Add-Member ScriptMethod Dispose {}
    $response | Add-Member ScriptMethod GetResponseStream {
        $json = @{application='polysia'; environment=$projectName; ready=$true; core_ready=$true
            live_enabled=$false; mode='shadow'; release=@{source_revision='b' * 40}} | ConvertTo-Json
        return [IO.MemoryStream]::new([Text.Encoding]::UTF8.GetBytes($json))
    }
    return $response
}
function Add-Type {}
function Get-Command { return @{Source='Receive-Remote'} }
function Get-NetTCPConnection {
    param($State, $LocalAddress, $LocalPort, $ErrorAction)
    if ($LocalAddress) { return @{OwningProcess=731} }
}
function Start-Process {
    param($FilePath, $ArgumentList, [switch]$PassThru, $WindowStyle, [switch]$Wait)
    if ($FilePath -eq 'Receive-Remote' -and !$Wait) {
        $global:launchEvents.Add('tunnel ' + ($ArgumentList -join ' '))
        $tunnel = [pscustomobject]@{Id=731; HasExited=$false}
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
    if ($args[-1] -eq 'issue') { return "$installationId 0123456789abcdef" }
}
function New-Object {
    $shell = [pscustomobject]@{}
    $shell | Add-Member ScriptMethod CreateShortcut {
        $link = [pscustomobject]@{TargetPath=''; Arguments=''}
        $link | Add-Member ScriptMethod Save { $global:launchEvents.Add("shortcut " + $this.Arguments) }
        return $link
    }
    return $shell
}
function Check-Launch {
    param([string] $Directory, [string] $Mode)
    $global:launchEvents = [Collections.Generic.List[string]]::new()
    $global:recover = $Mode -eq 'recover'
    $global:answers = [Collections.Queue]::new()
    if ($global:recover) { $global:answers.Enqueue('Yes') }
    foreach ($answer in 'OK','Yes','OK','Cancel') { $global:answers.Enqueue($answer) }
    $params = @{Server='fixture'; Project=$projectName; Port=19821; Installation=$installationId}
    if ($Directory) { $params.ReleaseDirectory = $Directory }
    if ($Mode -eq 'verify') { $params.VerifyOnly = $true }
    if ($Mode -eq 'open') { $params.CreateShortcut = $true }
    if ($Mode -eq 'wrong') { $params.Installation = 'c' * 32; $params.VerifyOnly = $true }
    try {
        & $Launcher @params | Out-Null
        if ($Mode -in 'invalid','wrong') { throw 'Accepted rejected input' }
    } catch {
        if ($Mode -notin 'invalid','wrong' -or $_.Exception.Message -eq 'Accepted rejected input') { throw }
    }
    [pscustomobject]@{directory=$Directory; mode=$Mode; events=$global:launchEvents}
}
$results = foreach ($directory in '', '/home/operator/release') {
    foreach ($mode in 'verify','open','recover','wrong') { Check-Launch $directory $mode }
}
$results += Check-Launch '/tmp/../other' 'invalid'
ConvertTo-Json -InputObject $results -Depth 4 -Compress
