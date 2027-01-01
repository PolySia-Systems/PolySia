# Establish a verified, private workspace tunnel. The desktop shortcut remembers only public identity.
[CmdletBinding()]
param(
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
Add-Type -AssemblyName Microsoft.VisualBasic
$firstOpen = !$Server
if ($firstOpen) {
    # Explorer starts the verified file directly. All subsequent input is graphical.
    $Server = [Microsoft.VisualBasic.Interaction]::InputBox('Enter the verified SSH host or alias.', 'PolySia private connection').Trim()
    if (!$Server) { return }
    if ($Server -cnotmatch '\A(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9._-]*\z') {
        [void][Windows.Forms.MessageBox]::Show('Check the verified host name.', 'PolySia connection unavailable')
        return
    }
    $CreateShortcut = $true
}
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
                $state.mode -ceq 'live') -and
            $state.release.source_revision -cmatch '^[a-f0-9]{40}$') {
            if ($script:Revision -and ($script:Revision -cne $state.release.source_revision -or
                $script:ProfileName -cne $state.mode)) { Stop-WorkspaceMismatch }
            $script:Revision = $state.release.source_revision
            $script:ProfileName = $state.mode
            $script:CanPrepare = $ready -and $state.live_enabled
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
        $script:Remedy = "The saved launcher changed. Check the original trusted package and open its verified launcher."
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
        'that name off the desktop. Use the verified launcher matching the installed release and choose Open to create the shortcut again.'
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
                $remedy = 'Windows did not preserve the shortcut. Use a shorter workspace path and open the verified launcher again.'
                throw 'Saved shortcut differs.'
            }
            [IO.File]::Move($temporary, $path)
        } finally { [IO.File]::Delete($temporary) }
    } catch {
        $script:Remedy = $remedy
        throw
    }
}

function Select-InstallArchive([string] $Title) {
    $dialog = [Windows.Forms.OpenFileDialog]::new()
    try {
        $dialog.Title = $Title
        $dialog.Filter = 'Original GitHub archive (*.zip)|*.zip'
        if ($dialog.ShowDialog() -ne 'OK') { throw 'Cancelled' }
        return $dialog.FileName
    } finally { $dialog.Dispose() }
}

function Install-VerifiedWorkspace {
    $script:Remedy = 'Choose the original candidate and receipt from the same successful run. Verify the receipt digest and trusted installation tools.'
    $bundle = Select-InstallArchive 'Select the original candidate archive'
    $receipt = Select-InstallArchive 'Select the original release receipt'
    $digest = [Microsoft.VisualBasic.Interaction]::InputBox(
        'Enter the independently verified SHA-256 of the receipt archive.', 'Verify release').Trim().ToLowerInvariant()
    $digest = $digest -replace '^sha256:', ''
    if ($digest -cnotmatch '\A[a-f0-9]{64}\z' -or
        (Get-FileHash -LiteralPath $receipt -Algorithm SHA256).Hash -ine $digest) { throw 'Receipt differs' }
    $scp = (Get-Command scp.exe -CommandType Application -ErrorAction Stop).Source
    $base = Split-Path -Parent $PSScriptRoot
    $tools = @('ops.py','release_supply.py','workspace.py','release_update.py')
    $modules = @('__init__.py','lifetime.py')
    foreach ($name in $tools) {
        if (!(Test-Path -LiteralPath "$PSScriptRoot\$name" -PathType Leaf)) { throw 'Missing trusted tools' }
    }
    foreach ($name in $modules) {
        if (!(Test-Path -LiteralPath "$base\polysia\$name" -PathType Leaf)) { throw 'Missing installer contract' }
    }
    $script:Remedy = 'Setup unconfirmed. Keep all data in place. Check the SSH target, verified tools and original installation. ' +
        'If ownership is unknown or the release differs, stop and contact the operator.'
    $scratch = & $ssh @common -o ClearAllForwardings=yes $Server 'umask 077 && mktemp -d /tmp/polysia-install.XXXXXXXXXXXX'
    if ($LASTEXITCODE -ne 0 -or $scratch -isnot [string] -or $scratch -cnotmatch '\A/tmp/polysia-install\.[a-zA-Z0-9]{12}\z') {
        throw 'Setup unavailable'
    }
    try {
        $parent = $release.Substring(0,$release.LastIndexOf('/'))
        & $ssh @common -o ClearAllForwardings=yes $Server "umask 077 && mkdir $scratch/tools $scratch/polysia && mkdir -p $parent"
        if ($LASTEXITCODE) { throw 'Protected directory unavailable' }
        $items = [ordered]@{'candidate.zip'=$bundle; 'receipt.zip'=$receipt}
        foreach ($name in $tools) { $items["tools/$name"] = "$PSScriptRoot\$name" }
        foreach ($name in $modules) { $items["polysia/$name"] = "$base\polysia\$name" }
        foreach ($entry in $items.GetEnumerator()) {
            & $scp -B @common -o ClearAllForwardings=yes $entry.Value "$($Server):$scratch/$($entry.Key)"
            if ($LASTEXITCODE) { throw 'Transfer incomplete' }
        }
        $install = "env POLYSIA_PROJECT=$Project POLYSIA_PORT=$Port python3 -B $scratch/tools/ops.py install --candidate " +
            "$scratch/candidate.zip $scratch/receipt.zip sha256:$digest $release"
        & $ssh @common -o ClearAllForwardings=yes $Server $install *> $null
        if ($LASTEXITCODE -eq 130) {
            $script:Remedy = 'Setup interrupted. Keep all data in place. Check the original installation and status on this SSH target. ' +
                'Only if the same verified setup is incomplete, choose Install and open with the same archives, digest and ports.'
        }
        if ($LASTEXITCODE -ne 0) { throw 'Installation incomplete' }
        $script:Remedy = 'Setup finished. Check the verified SSH target and use Open to reconnect to the original installation.'
    } finally {
        & $ssh @common -o ClearAllForwardings=yes $Server "python3 -c 'import shutil,sys; shutil.rmtree(sys.argv[1])' $scratch" *> $null
    }
}

function Start-PrivateTunnel($Options) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $ssh
    $start.Arguments = $Options -join ' '
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    if ($start.PSObject.Properties['StandardInputEncoding']) { $start.StandardInputEncoding = [Text.UTF8Encoding]::new($false) }
    $process = [Diagnostics.Process]::Start($start)
    $process.StandardInput.AutoFlush = $true
    return $process
}

function Read-ConnectionReply {
    $line = $tunnel.StandardOutput.ReadLineAsync()
    if (!$line.Wait(30000)) { throw 'Worker reply expired' }
    return $line.Result
}

function Write-WalletInput {
    param([switch] $ReadAccess)
    $form = [Windows.Forms.Form]::new()
    $inputBox = [Windows.Forms.TextBox]::new()
    try {
        $form.Text = "Connect Deposit Wallet - $Server - $($target.Substring(24))"
        $form.StartPosition = 'CenterScreen'
        $form.FormBorderStyle = 'FixedDialog'
        $form.ClientSize = [Drawing.Size]::new(480,182)
        $label = [Windows.Forms.Label]::new()
        $label.SetBounds(18,15,444,62)
        $label.Text = 'Enter the owner private key for your existing Polymarket Deposit Wallet. Only the worker signs. Connecting does not approve any order. Never share this key in chat.'
        if ($ReadAccess) {
            $form.Text = "Read access - $Server - $($target.Substring(24))"
            $label.Text = 'Enter the matching owner or session key for the read request you started. This key controls funds. The app verifies access in memory. No order permission is granted.'
        }
        $inputBox.SetBounds(18,80,444,26)
        $inputBox.UseSystemPasswordChar = $true
        $inputBox.AccessibleName = 'Deposit Wallet owner private key'
        $cancel = [Windows.Forms.Button]::new()
        $cancel.Text = '&Cancel'
        $cancel.DialogResult = 'Cancel'
        $cancel.SetBounds(235,126,104,34)
        $submit = [Windows.Forms.Button]::new()
        $submit.Text = '&Connect'
        $submit.DialogResult = 'OK'
        $submit.SetBounds(353,126,109,34)
        $form.CancelButton = $cancel
        if ($ReadAccess) { $inputBox.AccessibleName = 'Private read credential' }
        $form.Controls.AddRange(@($label,$inputBox,$cancel,$submit))
        $inputBox.TabIndex = 0
        $valid = $form.ShowDialog() -eq 'OK' -and [regex]::IsMatch($inputBox.Text,'\A(?:0x)?[0-9a-fA-F]{64}\z')
        if ($valid) {
            Assert-PrivateConnection
            $tunnel.StandardInput.WriteLine($inputBox.Text)
        } else { $tunnel.StandardInput.WriteLine('') }
    } finally {
        $Matches = $null
        $inputBox.Clear()
        $form.Dispose()
    }
    return $valid
}

function Confirm-ReadAccess {
    Assert-PrivateConnection
    $code = [Microsoft.VisualBasic.Interaction]::InputBox(
        'Enter the eight-character request code from Accounts. Never enter a wallet key here.', 'Read access').Trim().ToLowerInvariant()
    if ($code -cnotmatch '\A[a-f0-9]{8}\z') { return }
    $tunnel.StandardInput.WriteLine("read $target $script:Revision $code")
    if ((Read-ConnectionReply) -cne 'ready') {
        [void][Windows.Forms.MessageBox]::Show('Check your request code, installation and expiry in Accounts.', 'No matching request')
        return
    }
    $valid = Write-WalletInput -ReadAccess
    $result = Read-ConnectionReply
    $message = if ($valid -and $result -ceq 'review') {
        'Return to Accounts to verify read access and the resolved wallet.'
    } else {
        'Input not confirmed. Check Accounts before trying again.'
    }
    [void][Windows.Forms.MessageBox]::Show($message,'PolySia read access')
}

function Confirm-WalletConnection {
    Assert-PrivateConnection
    if (!$script:CanPrepare) {
        [void][Windows.Forms.MessageBox]::Show('Check the installation and worker in Operations. No key requested.', 'Connection held')
        return
    }
    $tunnel.StandardInput.WriteLine("connect $target $script:Revision")
    if ((Read-ConnectionReply) -cne 'ready') {
        [void][Windows.Forms.MessageBox]::Show('Start Connect for Live in Accounts. Check route eligibility and request expiry.', 'Connection held')
        return
    }
    $valid = Write-WalletInput
    $result = Read-ConnectionReply
    $message = if ($valid -and $result -ceq 'review') {
        'Return to Accounts and choose Finish connection. Verify the resolved wallet before approving a strategy.'
    } else {
        'No signing session confirmed. Cancel the request in Accounts. Check the owner key, Deposit Wallet and existing venue permission.'
    }
    [void][Windows.Forms.MessageBox]::Show($message,'PolySia wallet connection')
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
    if ($firstOpen) {
        $choice = Show-ConnectionDialog "Private workspace on $Server" ([ordered]@{
            OK = '&Open'; Yes = '&Install and open'; No = '&Verify private return'; Cancel = '&Cancel'
        })
        if ($choice -eq 'Cancel') { return }
        if ($choice -eq 'No') { $VerifyOnly = $true }
        if ($choice -eq 'Yes') { Install-VerifiedWorkspace }
    }
    $forward = "127.0.0.1:" + $Port + ":127.0.0.1:" + $Port
    $argsList = $common + @('-T','-o','ExitOnForwardFailure=yes','-L',$forward)
    if ($Monitoring) {
        $monitorPort = $Port + 1
        $argsList += @('-L',"127.0.0.1:${monitorPort}:127.0.0.1:${monitorPort}")
    }
    $argsList += @($Server,'env',"POLYSIA_PROJECT=$Project","POLYSIA_PORT=$Port",'python3','-B',$operator,'execution','channel')
    $tunnel = Start-PrivateTunnel $argsList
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
            "Cannot reach workspace $($Installation.Substring(24)) on $Server. Start its verified stopped services? " +
            "A restart requires fresh signing permission. Supervised simulations can resume. Choose No to leave services unchanged.",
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
        $confirmation = "Verified private workspace $($target.Substring(24)). No owner code issued."
        if ($firstOpen) { [void][Windows.Forms.MessageBox]::Show($confirmation, 'PolySia connection verified') }
        else { Write-Output $confirmation }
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
                'Choose Read access for a short request code, or Connect wallet for a Live request. Disconnecting leaves approved work running.'
            ) ([ordered]@{ Retry = '&New sign-in'; Cancel = '&Disconnect'; No = '&Read access'; Yes = '&Connect wallet' })
            if ($answer -eq 'Yes') {
                Confirm-WalletConnection
            } elseif ($answer -eq 'No') {
                Confirm-ReadAccess
            }
        } while ($answer -in @('Yes','No'))
    } while ($answer -eq 'Retry')
} catch {
    if ($VerifyOnly -and !$firstOpen) { throw $script:Remedy }
    [void][Windows.Forms.MessageBox]::Show($script:Remedy, 'PolySia connection unavailable')
    exit 1
} finally {
    if ($tunnel -and !$tunnel.HasExited) { $tunnel.Kill() }
}
