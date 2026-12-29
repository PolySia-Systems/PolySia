# Establish a verified, private workspace tunnel. The desktop shortcut remembers only public identity.
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('\A(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9._-]*\z')]
    [string] $Server,
    [ValidatePattern('^[a-z0-9][a-z0-9_-]{0,40}$')]
    [string] $Project = 'polysia-dev',
    [ValidateRange(1,65535)]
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

# Only known local guidance can reach the dialog. Never display raw SSH or HTTP errors.
$script:Remedy = 'Check the SSH host, local port and installation. Reopen the original shortcut.'

function Show-ConnectionDialog {
    param([string] $Message, $Actions)

    $form = [Windows.Forms.Form]::new()
    try {
        $form.Text = 'PolySia private connection'
        $form.StartPosition = 'CenterScreen'
        $form.FormBorderStyle = 'FixedDialog'
        $form.MaximizeBox = $form.MinimizeBox = $false
        $form.AutoSize = $true
        $form.AutoSizeMode = 'GrowAndShrink'
        $form.Padding = [Windows.Forms.Padding]::new(12)
        $panel = [Windows.Forms.FlowLayoutPanel]::new()
        $panel.AutoSize = $true
        $panel.WrapContents = $false
        $panel.FlowDirection = 'TopDown'
        $panel.Location = [Drawing.Point]::new(12, 12)
        $form.Controls.Add($panel)
        $body = [Windows.Forms.Label]::new()
        $body.AutoSize = $true
        $body.MaximumSize = [Drawing.Size]::new(380, 0)
        $body.Text = $Message
        $panel.Controls.Add($body)
        foreach ($action in $Actions.GetEnumerator()) {
            $button = [Windows.Forms.Button]::new()
            $button.AutoSize = $true
            $button.Text = $action.Value
            $button.DialogResult = $action.Key
            $panel.Controls.Add($button)
            if ($action.Key -eq 'Cancel') { $form.CancelButton = $button }
            if ($action.Key -eq 'OK') { $form.AcceptButton = $button }
        }
        return $form.ShowDialog().ToString()
    } finally { $form.Dispose() }
}

function Stop-WorkspaceMismatch {
    $script:Remedy = 'Workspace identity differs. Stop and verify the host and saved installation.'
    throw $script:Remedy
}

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
                $script:ProfileName -cne $state.mode)) { Stop-WorkspaceMismatch }
            $script:Revision = $state.release.source_revision
            $script:ProfileName = $state.mode
            $script:CanPrepare = $ready
            return $response.Headers['X-PolySia-Installation']
        }
        throw 'Check the installation and its core services.'
    } finally { $response.Dispose() }
}

function Assert-PrivateConnection {
    if ($tunnel.HasExited) {
        $script:Remedy = 'The verified tunnel ended. Reopen the original private connection.'
        throw $script:Remedy
    }
    if ((Get-WorkspaceIdentity) -cne $target) { Stop-WorkspaceMismatch }
}

function Save-WorkspaceShortcut {
    $name = "PolySia $Project $($target.Substring(24)).lnk"
    # The server pins the cached launcher in its filename before SSH starts.
    $fileName = [IO.Path]::GetFileName($PSCommandPath)
    $digest = (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash
    if ($fileName -match '\Aconnect-([a-f0-9]{64})\.ps1\z' -and $digest -ine $Matches[1]) {
        $script:Remedy = "The saved launcher changed. Move $PSCommandPath aside and rerun the verified connection command."
        throw $script:Remedy
    }
    # Keep the directory out of the command line; Windows stores it separately.
    $directory = [IO.Path]::GetDirectoryName($PSCommandPath)
    $local = [System.Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($fileName)
    $invocation = '& $p -Server ' + $Server + ' -Project ' + $Project + ' -Port ' + $Port + ' -Installation ' + $target
    if ($ReleaseDirectory) { $invocation += ' -ReleaseDirectory ' + $ReleaseDirectory }
    if ($Monitoring) { $invocation += ' -Monitoring' }
    $arguments = '-NoProfile -WindowStyle Hidden -Command "& { $ErrorActionPreference=''Stop''; try { $p=Join-Path $PWD ''' +
        $local + '''; if ((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash -ine ''' + $digest +
        ''') { throw ''Launcher checksum differs.'' }; ' +
        'if ((Get-ExecutionPolicy) -eq ''Restricted'' -and -not (Get-ExecutionPolicy -List | Where-Object { ' +
        '$_.ExecutionPolicy -ne ''Undefined'' })) { Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned -Force }; ' +
        $invocation + ' } catch { Add-Type -AssemblyName System.Windows.Forms; [void][Windows.Forms.MessageBox]::Show(' +
        '''Check the verified launcher and PowerShell execution policy.'',''PolySia connection unavailable''); exit 1 } }"'

    $executable = (Get-Process -Id $PID).Path
    function Test-Shortcut($link) {
        # Only Windows paths ignore case. SSH arguments and installation identity remain exact.
        [string]::Equals($link.TargetPath, $executable, [StringComparison]::OrdinalIgnoreCase) -and
            [string]::Equals($link.WorkingDirectory, $directory, [StringComparison]::OrdinalIgnoreCase) -and
            [string]::Equals($link.Arguments, $arguments, [StringComparison]::Ordinal)
    }
    $remedy = "Could not verify or create '$name'. Do not open it. Move any existing file with " +
        'that name off the desktop, then rerun the verified connection command from the server.'
    try {
        $desktop = [Environment]::GetFolderPath('DesktopDirectory')
        $path = Join-Path $desktop $name
        $shell = New-Object -ComObject WScript.Shell
        if (Test-Path -LiteralPath $path) {
            if (Test-Shortcut ($shell.CreateShortcut($path))) { return }
            throw 'Shortcut differs.'
        }
        # Verify the persisted link before publishing it without replacement.
        $temporary = Join-Path $desktop "$([guid]::NewGuid()).lnk"
        try {
            $link = $shell.CreateShortcut($temporary)
            $link.TargetPath = $executable
            $link.WorkingDirectory = $directory
            $link.Arguments = $arguments
            $link.Save()
            if (!(Test-Shortcut ($shell.CreateShortcut($temporary)))) {
                $remedy = 'Windows did not preserve the shortcut. Use a shorter workspace path and retry the verified connection command.'
                throw 'Saved shortcut differs.'
            }
            [IO.File]::Move($temporary, $path)
        } finally { [IO.File]::Delete($temporary) }
    } catch {
        $script:Remedy = $remedy
        throw
    }
}

$tunnel = $null
try {
    if ($Monitoring -and $Port -eq 65535) {
        $script:Remedy = 'Port 65535 has no next port. Omit -Monitoring and forward the monitor port separately.'
        throw $script:Remedy
    }
    # Never trust a service already listening on a local port, including a same-version clone.
    $occupied = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
    if ($occupied) {
        $script:Remedy = "Local port $Port is busy. Close the previous connection and retry."
        throw $script:Remedy
    }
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
        $script:Remedy = 'SSH forwarding failed. Check your verified SSH target, key and local ports.'
        throw $script:Remedy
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
        Stop-WorkspaceMismatch
    }
    if ($VerifyOnly) {
        if ($Project -cmatch '\A[a-z0-9][a-z0-9_-]{0,40}\z') {
            & $ssh @common -o ClearAllForwardings=yes $Server env "POLYSIA_PROJECT=$Project" "POLYSIA_PORT=$Port" python3 -B $operator observe $target *> $null
            if ($LASTEXITCODE -ne 0) { throw 'Private host observation failed.' }
        }
        Write-Output "Verified private workspace $($target.Substring(24)). No owner code issued."
        return
    }
    if ($CreateShortcut) { Save-WorkspaceShortcut }
    do {
        Assert-PrivateConnection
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
        try {
            $answer = Show-ConnectionDialog (
                "Workspace $($target.Substring(24)) / $script:ProfileName" + [Environment]::NewLine +
                "Match the last eight characters in the browser. If they differ, stop and disconnect." +
                [Environment]::NewLine + [Environment]::NewLine + "One-time owner code: $code" +
                [Environment]::NewLine + 'Expires in two minutes. Choose New sign-in if it expires. ' +
                'After signing in, hide the code and keep the connection open.'
            ) ([ordered]@{ OK = '&Hide code'; Retry = '&New sign-in'; Cancel = '&Disconnect' })
        } finally { $issued = $code = $Matches = $null }
        if ($answer -eq 'Retry') { continue }
        if ($answer -ne 'OK') { break }
        do {
            $answer = Show-ConnectionDialog (
                "Workspace $($target.Substring(24)) / $script:ProfileName" + [Environment]::NewLine +
                'Keep this window open. Sign out in the browser before disconnecting. Server work may continue.'
            ) ([ordered]@{ Retry = '&New sign-in'; Cancel = '&Disconnect'; Yes = 'Advanced: &Prepare signing offer...' })
            if ($answer -eq 'Yes') {
                $consent = [Windows.Forms.MessageBox]::Show(
                    'Open the private signing guide for this workspace? Only continue with separate approval.',
                    'Prepare signing offer', 'YesNo', 'Question', 'Button2')
                if ($consent -ne 'Yes') { continue }
                Assert-PrivateConnection
                if ($Project -cnotmatch '\A[a-z0-9][a-z0-9_-]{0,40}\z' -or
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
    } while ($answer -eq 'Retry')
} catch {
    if ($VerifyOnly) { throw $script:Remedy }
    [void][Windows.Forms.MessageBox]::Show($script:Remedy, 'PolySia connection unavailable')
    exit 1
} finally {
    if ($tunnel -and !$tunnel.HasExited) { $tunnel.Kill() }
}
