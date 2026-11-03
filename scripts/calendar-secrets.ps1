# DPAPI CurrentUser only. Called with a bounded JSON request on stdin; never token argv.
$ErrorActionPreference='Stop'
try {
  Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1')
  Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')
  Add-Type -AssemblyName System.Security
  $raw=[Console]::In.ReadToEnd();if($raw.Length -gt 64000){throw 'Too large'}
  $r=$raw|ConvertFrom-Json
  $acl=Get-Acl -LiteralPath $r.directory
  $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
  if(!$acl.AreAccessRulesProtected -or $rules.Count -ne 2){throw 'Private directory required'}
  foreach($rule in $rules){if($rule.IdentityReference.Value -notin $sid,'S-1-5-18' -or $rule.AccessControlType -ne 'Allow' -or ($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::FullControl) -ne [Security.AccessControl.FileSystemRights]::FullControl){throw 'Private permissions required'}}
  $bytes=[Convert]::FromBase64String($r.value)
  $scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
  $entropy=[Text.Encoding]::UTF8.GetBytes('ARC.Calendar.Credentials.v1')
  if($r.operation -eq 'protect'){$result=[Security.Cryptography.ProtectedData]::Protect($bytes,$entropy,$scope)}
  elseif($r.operation -eq 'unprotect'){$result=[Security.Cryptography.ProtectedData]::Unprotect($bytes,$entropy,$scope)}
  else{throw 'Invalid operation'}
  [Console]::Out.Write([Convert]::ToBase64String($result))
  [Array]::Clear($bytes,0,$bytes.Length)
}catch{exit 1}
