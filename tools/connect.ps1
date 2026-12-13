# Keep the owner workspace reachable through the laptop's configured SSH alias.
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9._-]*$')]
    [string] $Server
)

$ErrorActionPreference = 'Stop'
$port = 18765
$forward = "127.0.0.1:${port}:127.0.0.1:${port}"
$monitorForward = "127.0.0.1:18766:127.0.0.1:18766"
$ssh = (Get-Command ssh.exe -CommandType Application -ErrorAction Stop).Source
$retry = 0

while ($true) {
    $occupied = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
    if ($occupied) {
        try {
            $state = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -TimeoutSec 5
            if ($state.application -eq 'polysia' -and $state.environment -eq 'polysia-dev' -and
                    $state.mode -eq 'shadow' -and $state.live_enabled -eq $false) {
                Write-Output "OK  The PolySia health endpoint is reachable at http://127.0.0.1:$port/health"
                exit 0
            }
        } catch { }
        throw "Failed  Local port $port is already in use. Inspect the existing connection."
    }

    $started = [DateTime]::UtcNow
    Write-Output "Running  Connecting the owner tunnel. Check http://127.0.0.1:$port/health. Press Ctrl+C to disconnect."
    & $ssh -NT -o BatchMode=yes -o ConnectTimeout=10 -o ExitOnForwardFailure=yes `
        -o ServerAliveInterval=20 -o ServerAliveCountMax=3 -L $forward -L $monitorForward $Server
    if ($LASTEXITCODE -eq 0) { exit 0 }
    if (([DateTime]::UtcNow - $started).TotalSeconds -ge 60) { $retry = 0 }
    $retry++
    if ($retry -gt 6) { throw "Failed  SSH could not maintain the tunnel. Check SSH access and the network, then reconnect." }
    $delay = [Math]::Min(30, [Math]::Pow(2, $retry))
    Write-Output "Warning  Tunnel disconnected. Reconnecting in $delay seconds."
    Start-Sleep -Seconds $delay
}
