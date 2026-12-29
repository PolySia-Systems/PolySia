# Establish a verified, private workspace tunnel. The desktop shortcut remembers only public identity.
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9._-]*$')]
    [string] $Server,
    [ValidatePattern('^[a-z0-9][a-z0-9_-]{0,40}$')]
    [string] $Project = 'polysia-dev',
    [ValidateRange(1,65534)]
    [int] $Port = 18765,
    [ValidatePattern('^[0-9a-f]{32}$')]
    [string] $Installation,
    # Shell-safe, absolute Linux path as used by the verified host installation.
    # Omit for the existing protected current-release selection.
    [ValidatePattern('\A/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\z')]
    [string] $ReleaseDirectory,
    [switch] $CreateShortcut,
    [switch] $Monitoring,
    [switch] $VerifyOnly
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$ssh = (Get-Command ssh.exe -CommandType Application -ErrorAction Stop).Source
$common = @('-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no','-o','BatchMode=yes',
    '-o','ConnectTimeout=10','-o','ServerAliveInterval=20','-o','ServerAliveCountMax=3')
$origin = "http://127.0.0.1:$Port"
$release = if ($ReleaseDirectory) { $ReleaseDirectory } else { "/opt/$Project/current" }
$operator = "$release/tools/ops.py"
$script:Revision = $script:ProfileName = $null

function Get-WorkspaceIdentity {
    $request = [Net.HttpWebRequest]::Create("$origin/health")
    $request.AllowAutoRedirect = $false
    $request.Proxy = $null
    $request.Timeout = 5000
    try {
        $response = $request.GetResponse()
    } catch [Net.WebException] {
        $response = $_.Exception.Response
        if (!$response) { throw }
    }
    try {
        $reader = [IO.StreamReader]::new($response.GetResponseStream())
        $state = ConvertFrom-Json -InputObject $reader.ReadToEnd()
        $ready = [int]$response.StatusCode -eq 200 -and $state.ready -is [bool] -and $state.ready
        $limited = [int]$response.StatusCode -eq 503 -and $state.ready -is [bool] -and !$state.ready -and
            $state.error -ceq 'matching_unavailable' -and $state.matching -ceq 'unavailable'
        if (($ready -or $limited) -and $state.core_ready -is [bool] -and $state.core_ready -and
            $state.application -ceq 'polysia' -and $state.environment -ceq $Project -and
            $state.live_enabled -is [bool] -and
            (($state.mode -ceq 'shadow' -and !$state.live_enabled) -or
                ($state.mode -ceq 'live' -and $state.live_enabled)) -and
            $state.release.source_revision -cmatch '^[a-f0-9]{40}$') {
            if ($script:Revision -and ($script:Revision -cne $state.release.source_revision -or
                $script:ProfileName -cne $state.mode)) { throw 'Reopen after a release or profile change.' }
            $script:Revision = $state.release.source_revision
            $script:ProfileName = $state.mode
            $script:CanPrepare = $ready
            return $response.Headers['X-PolySia-Installation']
        }
        throw 'Check the installation and its core services.'
    } finally { $response.Dispose() }
}

$tunnel = $null
try {
    # Never trust a service already listening on a local port, including a same-version clone.
    $occupied = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
    if ($occupied) { throw 'Close the previous connection or choose an unused port.' }
    $forward = "127.0.0.1:" + $Port + ":127.0.0.1:" + $Port
    $argsList = $common + @('-NT','-o','ExitOnForwardFailure=yes','-L',$forward)
    if ($Monitoring) {
        $monitorPort = $Port + 1
        $argsList += @('-L',"127.0.0.1:${monitorPort}:127.0.0.1:${monitorPort}")
    }
    $argsList += $Server
    $tunnel = Start-Process -FilePath $ssh -ArgumentList $argsList -PassThru -WindowStyle Hidden
    for ($i=0; $i -lt 40 -and !$tunnel.HasExited; $i++) {
        $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
        if ($listener -and $listener.OwningProcess -eq $tunnel.Id) { break }
        Start-Sleep -Milliseconds 250
    }
    if ($tunnel.HasExited -or !$listener -or $listener.OwningProcess -ne $tunnel.Id) {
        throw 'The verified SSH connection is unavailable.'
    }
    try {
        $target = Get-WorkspaceIdentity
    } catch {
        if ($VerifyOnly -or !$Installation -or $tunnel.HasExited -or
            $Project -cnotmatch '\A[a-z0-9][a-z0-9_-]{0,40}\z' -or
            $Installation -cnotmatch '\A[0-9a-f]{32}\z') { throw }
        $choice = [Windows.Forms.MessageBox]::Show(
            "Cannot reach workspace $($Installation.Substring(24)) on $Server. Try starting its stopped Shadow services? " +
            "This can resume supervised simulations. Live stays disabled. Choose No to leave services unchanged.",
            'Recover private access', 'YesNo', 'Warning', 'Button2')
        if ($choice -ne 'Yes') { return }
        $command = "POLYSIA_PROJECT=$Project POLYSIA_PORT=$Port python3 -B $operator start --installation $Installation"
        & $ssh @common -o ClearAllForwardings=yes $Server $command
        if ($LASTEXITCODE -ne 0 -or $tunnel.HasExited) {
            throw 'Start unconfirmed. Check Operations or the protected host status before retrying.'
        }
        $target = Get-WorkspaceIdentity
    }
    if ($target -cnotmatch '^[a-f0-9]{32}$' -or ($Installation -and $target -cne $Installation)) {
        throw 'The installation changed. Verify the destination before reconnecting.'
    }
    if ($VerifyOnly) {
        if ($Project -cmatch '\A[a-z0-9][a-z0-9_-]{0,40}\z') {
            & $ssh @common -o ClearAllForwardings=yes $Server env "POLYSIA_PROJECT=$Project" "POLYSIA_PORT=$Port" python3 -B $operator observe $target *> $null
            if ($LASTEXITCODE -ne 0) { throw 'Private host observation failed.' }
        }
        Write-Output "Verified private workspace $($target.Substring(24)). No owner code issued."
        return
    }
    if ($CreateShortcut) {
        $desktop = [Environment]::GetFolderPath('DesktopDirectory')
        $path = Join-Path $desktop "PolySia $Project $($target.Substring(24)).lnk"
        if (!(Test-Path -LiteralPath $path)) {
            $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
            $shortcut.TargetPath = (Get-Process -Id $PID).Path
            $shortcut.Arguments = '-NoProfile -WindowStyle Hidden -File "' + $PSCommandPath +
                '" -Server ' + $Server + ' -Project ' + $Project + ' -Port ' + $Port + ' -Installation ' + $target
            if ($ReleaseDirectory) { $shortcut.Arguments += ' -ReleaseDirectory ' + $ReleaseDirectory }
            if ($Monitoring) { $shortcut.Arguments += ' -Monitoring' }
            $shortcut.Save()
        }
    }
    do {
        if ($tunnel.HasExited -or (Get-WorkspaceIdentity) -cne $target) {
            throw 'The verified tunnel ended. Reopen the original private connection.'
        }
        if ($Project -cmatch '\A[a-z0-9][a-z0-9_-]{0,40}\z') {
            # Host facts are optional and cannot prevent sign-in.
            & $ssh @common -o ClearAllForwardings=yes $Server env "POLYSIA_PROJECT=$Project" "POLYSIA_PORT=$Port" python3 -B $operator observe $target *> $null
        }
        $issued = & $ssh @common -o ClearAllForwardings=yes $Server docker exec "$Project-app-1" python -m polysia.api.owner issue
        if ($LASTEXITCODE -ne 0 -or $issued -isnot [string] -or $issued -cnotmatch "^$target ([0-9a-f]{16})$") {
            throw 'Owner access could not be confirmed on the SSH target.'
        }
        $code = $Matches[1]
        Start-Process -FilePath "$origin/"
        $answer = [Windows.Forms.MessageBox]::Show(
        "Workspace $($target.Substring(24)). Match this number before signing in." + [Environment]::NewLine +
        "One-time owner code (two minutes)  $code" + [Environment]::NewLine +
        'Choose OK after signing in. Close this connection from the next window.',
        'PolySia private connection', 'OKCancel')
        $issued = $code = $Matches = $null
        if ($answer -ne 'OK') { break }
        do {
            $answer = [Windows.Forms.MessageBox]::Show(
                "Workspace $($target.Substring(24)) · $script:ProfileName" + [Environment]::NewLine +
                "Keep this window open. Yes prepares a signing offer in a separate private window. " +
                "No opens a new sign-in. Cancel disconnects. Sign out first. Server work may continue.",
                'PolySia private connection', 'YesNoCancel', 'Information', 'Button2')
            if ($answer -eq 'Yes') {
                if ($tunnel.HasExited -or (Get-WorkspaceIdentity) -cne $target -or
                    $Project -cnotmatch '\A[a-z0-9][a-z0-9_-]{0,40}\z' -or
                    $script:Revision -cnotmatch '\A[a-f0-9]{40}\z' -or $target -cnotmatch '\A[a-f0-9]{32}\z') {
                    throw 'Verify the installation again.'
                }
                # Only this fixed operation can run. No browser input, keys or free-form remote commands.
                if (!$script:CanPrepare) {
                    [void][Windows.Forms.MessageBox]::Show(
                        'Matching is unavailable. Use Accounts to inspect or stop orders. Check Operations before preparing an offer.',
                        'PolySia signing unavailable')
                    continue
                }
                $guide = $common + @('-tt','-o','ClearAllForwardings=yes',$Server,'env',
                    "POLYSIA_PROJECT=$Project","POLYSIA_PORT=$Port",'python3','-B',$operator,
                    'execution','guide',$target,$script:Revision,$script:ProfileName)
                $result = Start-Process -FilePath $ssh -ArgumentList $guide -WindowStyle Normal -PassThru -Wait
                $message = if ($result.ExitCode -eq 0) {
                    'Offer prepared. Review the wallet, actions, expiry and limits in Builder. No order was authorized.'
                } else {
                    'Offer unconfirmed. Check Builder before trying again. Ask your host operator to check the selected installation and worker if unavailable.'
                }
                [void][Windows.Forms.MessageBox]::Show($message,'PolySia signing offer')
            }
        } while ($answer -eq 'Yes')
    } while ($answer -eq 'No')
} catch {
    if ($VerifyOnly) { throw 'Private workspace verification failed.' }
    [void][Windows.Forms.MessageBox]::Show(
        'Could not verify this private workspace. Check the SSH host, local port and installation. Reopen the original shortcut.',
        'PolySia connection unavailable')
    exit 1
} finally {
    if ($tunnel -and !$tunnel.HasExited) { $tunnel.Kill() }
}
