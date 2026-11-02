# Run with Windows PowerShell 5.1. All registration targets are isolated in project/work.
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$project=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$controller=Join-Path $PSScriptRoot 'windows-startup.ps1'
$sandbox=Join-Path $project ('work\startup-test-windows-'+[Guid]::NewGuid().ToString('N'))
$settings=Join-Path $sandbox 'data\settings.json'
$running=Join-Path $sandbox 'data\running.json'
$link=Join-Path $sandbox 'shortcuts\Grove Intelligent Startup.lnk'
$actual=Join-Path ([Environment]::GetFolderPath('Startup')) 'Grove Intelligent Startup.lnk'
$actualBefore=Test-Path -LiteralPath $actual
$supervisor=$null
$originalPath=$env:PATH
function Assert($condition,[string]$message) { if (-not $condition) { throw $message } }
function Wait-Until([scriptblock]$check) {
  for ($i=0;$i -lt 60;$i++) { if (& $check) { return }; Start-Sleep -Milliseconds 250 }
  throw 'Timed out waiting for isolated startup test.'
}
try {
  & $controller -Action Enable -SandboxRoot $sandbox -AutoConnect -WhatIf
  Assert (-not (Test-Path -LiteralPath $sandbox)) 'WhatIf wrote files'
  & $controller -Action Enable -SandboxRoot $sandbox -AutoConnect -Confirm:$false
  Assert (Test-Path -LiteralPath $link) 'Sandbox shortcut was not created'
  Assert ((Get-Content $settings -Raw | ConvertFrom-Json).autoConnect) 'Auto-connect configuration missing'
  Assert ((Get-Acl (Split-Path $settings)).AreAccessRulesProtected) 'Settings ACL is not private'
  & $controller -Action Enable -SandboxRoot $sandbox -Confirm:$false
  Assert ((Get-Content $settings -Raw | ConvertFrom-Json).autoConnect) 'Re-enabling reset preferences'
  $shell=New-Object -ComObject WScript.Shell
  $shortcut=$shell.CreateShortcut($link)
  Assert ($shortcut.Arguments.Contains('-Action Run') -and $shortcut.Arguments.Contains('-SandboxRoot')) 'Shortcut escaped sandbox'
  $hostExe=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $launchArgs='-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$controller+'" -Action Run -SandboxRoot "'+$sandbox+'" -NoOpen'
  $supervisor=Start-Process $hostExe -ArgumentList $launchArgs -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $sandbox 'supervisor.out') -RedirectStandardError (Join-Path $sandbox 'supervisor.err')
  Wait-Until { Test-Path -LiteralPath $running }
  $firstPid=(Get-Content $running -Raw | ConvertFrom-Json).pid
  $duplicate=Start-Process $hostExe -ArgumentList $launchArgs -WindowStyle Hidden -PassThru
  Assert ($duplicate.WaitForExit(10000)) 'Duplicate supervisor remained running'
  Assert ((Get-Content $running -Raw | ConvertFrom-Json).pid -eq $firstPid) 'Duplicate changed the companion'
  $owned=Get-CimInstance Win32_Process -Filter "ProcessId=$firstPid"
  Assert ($owned.Name -eq 'node.exe' -and $owned.CommandLine.Contains($sandbox) -and $owned.CommandLine.Contains('grove-startup.mjs')) 'Refusing to terminate a process outside this test'
  Stop-Process -Id $firstPid -Force
  Wait-Until { (Test-Path $running) -and ((Get-Content $running -Raw | ConvertFrom-Json).pid -ne $firstPid) }
  $restartedPid=(Get-Content $running -Raw | ConvertFrom-Json).pid
  $restarted=Get-CimInstance Win32_Process -Filter "ProcessId=$restartedPid"
  Assert ($restarted.CommandLine.Contains('--no-model-start') -and $restarted.CommandLine.Contains('--no-open')) 'Crash retry could create duplicate windows/model loads'
  & $controller -Action Diagnose -SandboxRoot $sandbox
  $env:PATH=Join-Path $env:SystemRoot 'System32'
  Assert (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) 'Node-less cleanup test still sees Node'
  & $controller -Action Stop -SandboxRoot $sandbox
  Assert ($supervisor.WaitForExit(10000)) 'Intentional Stop restarted or left the supervisor alive'
  Assert (-not (Test-Path $running)) 'Running credential file remained after Stop'
  & $controller -Action Disable -SandboxRoot $sandbox -Confirm:$false
  Assert (-not (Test-Path $link)) 'Disable failed'
  Assert (Test-Path $settings) 'Disable deleted preferences'
  & $controller -Action Uninstall -SandboxRoot $sandbox -Confirm:$false
  Assert (-not (Test-Path $settings)) 'Uninstall left settings'
  Assert ((Test-Path $actual) -eq $actualBefore) 'Real Windows startup entry changed'
  [IO.File]::WriteAllText((Join-Path $project 'work\startup-windows-results.json'),'{"sandboxOnly":true,"whatIf":true,"privateAcl":true,"shortcut":true,"duplicatePrevention":true,"crashRecovery":true,"stop":true,"disable":true,"uninstall":true,"nodeNotRequiredForRemoval":true,"realStartupUnchanged":true}')
  Write-Output 'PASS: Windows 5.1 sandbox install/WhatIf/ACL, duplicate prevention, real child crash recovery, Stop, Disable and Uninstall. Actual startup untouched.'
} finally {
  $env:PATH=$originalPath
  if (Test-Path $running) { try { & $controller -Action Stop -SandboxRoot $sandbox } catch { Write-Warning 'Test cleanup controller was already stopping.' } }
  if ($supervisor -and -not $supervisor.HasExited) { $supervisor.Kill(); $supervisor.WaitForExit() }
  # Keep the isolated logs for diagnosis; never recursively delete any system path.
}
