# Force-kill only a newly created test companion, never the actual startup owner.
$ErrorActionPreference='Stop'
$project=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$node=(Get-Command node.exe).Source
$runtime=Get-Content (Join-Path $project '.local-speech/runtime.json') -Raw | ConvertFrom-Json
$fixture=Join-Path $project 'work/speech-parent-crash.mjs'
@'
import fs from 'node:fs'; import { createSpeechEngine } from '../scripts/local-speech.mjs';
const source=fs.readFileSync('work/speech-fixtures/1.wav');
const data=Buffer.alloc(960044);source.copy(data,0,0,44);
for(let p=44;p<data.length;p+=source.length-44)source.copy(data,p,44,Math.min(source.length,44+data.length-p));
data.writeUInt32LE(data.length-8,4); data.writeUInt32LE(data.length-44,40);
await createSpeechEngine().transcribe(data,AbortSignal.timeout(45000));
'@ | Set-Content -LiteralPath $fixture -Encoding UTF8
$parent=$null; $guardian=$null; $native=$null
try {
  $parent=Start-Process -FilePath $node -ArgumentList @('"'+$fixture+'"') -WorkingDirectory $project -WindowStyle Hidden -PassThru
  for($attempt=0;$attempt -lt 20;$attempt++){
    $guardian=Get-CimInstance Win32_Process -Filter "ParentProcessId=$($parent.Id)" | Where-Object { $_.CommandLine -like '*speech-worker.mjs*' } | Select-Object -First 1
    if($guardian){ $native=Get-CimInstance Win32_Process -Filter "ParentProcessId=$($guardian.ProcessId)" | Where-Object { $_.ExecutablePath -eq $runtime.executable } | Select-Object -First 1 }
    if($native){ break }; Start-Sleep -Milliseconds 100
  }
  if(!$native){ throw 'The owned test speech worker did not start.' }
  $owner=Get-CimInstance Win32_Process -Filter "ProcessId=$($parent.Id)"
  Write-Output ("Test ownership diagnostics: owner={0}; fixture={1}; executable={2}" -f [bool]$owner, [bool]($owner.CommandLine -like '*speech-parent-crash.mjs*'), [bool]($owner -and [IO.Path]::GetFullPath($owner.ExecutablePath) -eq [IO.Path]::GetFullPath($node)))
  if(!$owner -or $owner.CommandLine -notlike '*speech-parent-crash.mjs*' -or [IO.Path]::GetFullPath($owner.ExecutablePath) -ne [IO.Path]::GetFullPath($node)){ throw 'Refusing to stop an unverified process.' }
  Stop-Process -Id $parent.Id -Force
  for($attempt=0;$attempt -lt 30;$attempt++){
    if(!(Get-Process -Id $native.ProcessId -ErrorAction SilentlyContinue) -and !(Get-Process -Id $guardian.ProcessId -ErrorAction SilentlyContinue)){ break }
    Start-Sleep -Milliseconds 100
  }
  if(Get-Process -Id $native.ProcessId,$guardian.ProcessId -ErrorAction SilentlyContinue){ throw 'An owned speech process survived its companion.' }
  Write-Output 'PASS: abrupt companion termination closes IPC and removes both its guardian and CPU speech worker; no startup entries, microphones or production data touched.'
} finally {
  foreach($owned in @($native,$guardian)){
    if($owned){ $current=Get-CimInstance Win32_Process -Filter "ProcessId=$($owned.ProcessId)"; if($current -and $current.CreationDate -eq $owned.CreationDate -and $current.ExecutablePath -eq $owned.ExecutablePath){ Stop-Process -Id $owned.ProcessId -Force -ErrorAction SilentlyContinue } }
  }
  if($parent -and !$parent.HasExited){ Stop-Process -Id $parent.Id -Force -ErrorAction SilentlyContinue }
}
