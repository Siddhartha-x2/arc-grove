[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param(
  [ValidateSet('Prepare','Enable','Disable','Uninstall','Run','Open','Stop','Status','Diagnose')]
  [string]$Action='Status',
  [switch]$AutoConnect,
  [switch]$StartModel,
  [string]$LmsPath=(Join-Path $env:USERPROFILE '.lmstudio\bin\lms.exe'),
  [switch]$NoOpen,
  [ValidateSet('default','brave','opera')][string]$Browser='default',
  [string]$SandboxRoot=''
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$project=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$dataDir=Join-Path $env:LOCALAPPDATA 'Grove\StartupAssistant'
$startupDir=[Environment]::GetFolderPath('Startup')
if ($SandboxRoot) {
  $sandbox=[IO.Path]::GetFullPath($SandboxRoot)
  $allowed=[IO.Path]::GetFullPath((Join-Path $project 'work'))+[IO.Path]::DirectorySeparatorChar
  if (-not $sandbox.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase)) { throw 'Sandbox must be inside project/work.' }
  $dataDir=Join-Path $sandbox 'data'
  $startupDir=Join-Path $sandbox 'shortcuts'
}
$shortcut=Join-Path $startupDir 'Grove Intelligent Startup.lnk'
$settings=Join-Path $dataDir 'settings.json'
$entry=Join-Path $PSScriptRoot 'grove-startup.mjs'
$nodeCommand=Get-Command node.exe -ErrorAction SilentlyContinue
$node=if ($nodeCommand) { $nodeCommand.Source } else { '' }
if ($Action -in 'Prepare','Enable','Run') {
  if (-not $node -or [int]((& $node --version).TrimStart('v').Split('.')[0]) -lt 24) { throw 'Node 24 or newer is required to start Grove. Disable and Uninstall still work without Node.' }
}
function Set-PrivateDirectory {
  [IO.Directory]::CreateDirectory($dataDir) | Out-Null
  $acl=Get-Acl -LiteralPath $dataDir
  $currentSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
  $safe=@($rules | Where-Object { $_.IdentityReference.Value -in $currentSid,'S-1-5-18' -and $_.AccessControlType -eq 'Allow' -and ($_.FileSystemRights -band [Security.AccessControl.FileSystemRights]::FullControl) -eq [Security.AccessControl.FileSystemRights]::FullControl })
  if ($acl.AreAccessRulesProtected -and $rules.Count -eq 2 -and $safe.Count -eq 2) { return }
  $acl.SetAccessRuleProtection($true,$false)
  foreach ($rule in $acl.GetAccessRules($true,$false,[Security.Principal.SecurityIdentifier])) { $acl.RemoveAccessRuleSpecific($rule) }
  $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
  $inherit=[Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
  $prop=[Security.AccessControl.PropagationFlags]::None
  $allow=[Security.AccessControl.AccessControlType]::Allow
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl',$inherit,$prop,$allow)))
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-18')),'FullControl',$inherit,$prop,$allow)))
  Set-Acl -LiteralPath $dataDir -AclObject $acl
}
function Invoke-Control([string]$Command) {
  try {
    $record=Get-Content -LiteralPath (Join-Path $dataDir 'running.json') -Raw | ConvertFrom-Json
    if ($record.key -notmatch '^[\w-]{43}$') { throw 'Invalid control capability' }
    $request=[Net.HttpWebRequest]::Create(('http://127.0.0.1:43177/startup/'+$Command))
    $request.Method='POST'; $request.ContentLength=0; $request.Timeout=8000
    $request.Proxy=$null; $request.AllowAutoRedirect=$false
    $request.Headers.Add('Origin','https://grove.studyhaven.workers.dev')
    $request.Headers.Add('X-Grove-Startup-Key',$record.key)
    $response=$request.GetResponse()
    try {
      if ([int]$response.StatusCode -ne 200) { throw 'Controller unavailable' }
      $reader=New-Object IO.StreamReader($response.GetResponseStream())
      try { $reader.ReadToEnd() | Out-Host } finally { $reader.Dispose() }
    } finally { $response.Dispose() }
    return 0
  } catch { Write-Warning 'Managed companion is unavailable. Normal Grove is unaffected.'; return 1 }
}
switch ($Action) {
  {$_ -in 'Prepare','Enable'} {
    if (-not $PSCmdlet.ShouldProcess($shortcut,"$Action Grove startup (your Windows user only)")) { return }
    if ($StartModel -and -not (Test-Path -LiteralPath $LmsPath -PathType Leaf)) { throw 'Supply a valid -LmsPath to lms.exe, or omit -StartModel.' }
    Set-PrivateDirectory
    $config=@{ version=1; autoConnect=[bool]$AutoConnect; startModel=[bool]$StartModel; lmsPath=[IO.Path]::GetFullPath($LmsPath) }
    $config.browser=$Browser.ToLowerInvariant()
    if (Test-Path -LiteralPath $settings) {
      $previous=Get-Content -LiteralPath $settings -Raw | ConvertFrom-Json
      if (-not $PSBoundParameters.ContainsKey('AutoConnect')) { $config.autoConnect=[bool]$previous.autoConnect }
      if (-not $PSBoundParameters.ContainsKey('StartModel')) { $config.startModel=[bool]$previous.startModel }
      if (-not $PSBoundParameters.ContainsKey('LmsPath')) { $config.lmsPath=$previous.lmsPath }
      if (-not $PSBoundParameters.ContainsKey('Browser') -and $previous.PSObject.Properties.Name -contains 'browser') { $config.browser=$previous.browser }
    }
    [IO.File]::WriteAllText($settings,($config | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    if ($Action -eq 'Enable') {
      [IO.Directory]::CreateDirectory($startupDir) | Out-Null
      $shell=New-Object -ComObject WScript.Shell
      $link=$shell.CreateShortcut($shortcut)
      $link.TargetPath=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
      # Process-only execution policy; no machine policy, registry, admin task or service.
      $link.Arguments='-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$PSCommandPath+'" -Action Run'
      if ($SandboxRoot) { $link.Arguments+=' -SandboxRoot "'+$sandbox+'" -NoOpen' }
      $link.WorkingDirectory=$project
      $link.Description='Grove Home and your localhost-only companion. Remove this shortcut to disable.'
      $link.Save()
      Write-Output 'Startup shortcut created for your next sign-in. Check Windows Apps > Startup if Windows blocks it. Nothing was launched now.'
    } else { Write-Output 'Prepared for a manual trial. Windows startup remains unchanged.' }
  }
  'Disable' {
    if ($PSCmdlet.ShouldProcess($shortcut,'Remove only Grove Intelligent Startup shortcut')) {
      if (Test-Path -LiteralPath $shortcut) { Remove-Item -LiteralPath $shortcut -Force }
      Write-Output 'Automatic startup disabled. Use Stop to end the current companion.'
    }
  }
  'Uninstall' {
    if ($PSCmdlet.ShouldProcess($dataDir,'Stop Grove companion and remove its startup shortcut/settings (keep Grove data and models)')) {
      if (Test-Path -LiteralPath $shortcut) { Remove-Item -LiteralPath $shortcut -Force }
      if (Test-Path -LiteralPath (Join-Path $dataDir 'running.json')) {
        $result=Invoke-Control 'stop'
        if ($result -ne 0) {
          $record=Get-Content -LiteralPath (Join-Path $dataDir 'running.json') -Raw | ConvertFrom-Json
          if (Get-Process -Id $record.pid -ErrorAction SilentlyContinue) { throw 'Startup shortcut removed, but a process still exists. Stop it before retrying Uninstall; control metadata was kept.' }
        } else {
          for ($i=0;$i -lt 32 -and (Test-Path -LiteralPath (Join-Path $dataDir 'running.json'));$i++) { Start-Sleep -Milliseconds 250 }
          if (Test-Path -LiteralPath (Join-Path $dataDir 'running.json')) { throw 'Companion is still stopping. Retry Uninstall shortly.' }
        }
      }
      foreach ($name in @('running.json','settings.json','startup.log')) {
        $file=Join-Path $dataDir $name
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
      }
      Write-Output 'Grove startup removed. Accounts, planner data and LM Studio are unchanged.'
    }
  }
  'Run' {
    if (-not (Test-Path -LiteralPath $settings)) { throw 'Run Prepare or Enable first.' }
    $sha=[Security.Cryptography.SHA256]::Create()
    $digest=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($dataDir.ToLowerInvariant()))).Replace('-','')
    $sha.Dispose()
    $mutex=New-Object Threading.Mutex($false,('Local\GroveStartup-'+$digest.Substring(0,24)))
    if (-not $mutex.WaitOne(0)) { $mutex.Dispose(); Write-Output 'Grove startup is already running.'; return }
    try {
      for ($attempt=0; $attempt -lt 4; $attempt++) {
        $arguments='"'+$entry+'" run --data-dir "'+$dataDir+'"'
        if ($NoOpen -or $attempt -gt 0) { $arguments+=' --no-open' }
        if ($attempt -gt 0) { $arguments+=' --no-model-start' }
        $child=Start-Process -FilePath $node -ArgumentList $arguments -WindowStyle Hidden -PassThru
        $null=$child.Handle
        $child.WaitForExit()
        $code=$child.ExitCode
        if ($code -eq 0 -or $code -eq 42) { break }
        if ($attempt -lt 3) { Start-Sleep -Seconds ([int][Math]::Pow(2,$attempt+1)) }
      }
      Write-Output 'Grove startup stopped. Diagnose is available; no infinite restart loop.'
    } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
  }
  {$_ -in 'Open','Stop'} {
    $command=$Action.ToLowerInvariant()
    $result=Invoke-Control $command
    if ($result -ne 0) { throw 'Companion is not running under this controller. Use Run, or stop a manually launched companion in its own console.' }
  }
  {$_ -in 'Status','Diagnose'} {
    Write-Output ('Startup shortcut present: '+(Test-Path -LiteralPath $shortcut))
    Write-Output ('Settings prepared: '+(Test-Path -LiteralPath $settings))
    if (Test-Path -LiteralPath (Join-Path $dataDir 'running.json')) { $null=Invoke-Control 'status' }
    else { Write-Output 'Managed companion is not running.' }
    if ($Action -eq 'Diagnose') {
      Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object {$_.LocalPort -in 1235,43177} | Select-Object LocalAddress,LocalPort
      Write-Output 'Expected listeners: 127.0.0.1 only. Ports 1235 (LM Studio), 43177 (companion).'
      Write-Output 'Other Grove/PWA startup entries or scheduled tasks must be disabled separately to avoid duplicate browser windows.'
      Write-Output 'Do not enable LAN, CORS, tunnels or firewall exceptions. No task context is logged.'
    }
  }
}
