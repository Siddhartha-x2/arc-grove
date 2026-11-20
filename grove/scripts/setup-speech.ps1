# Downloads only the CPU runtime and a quantized English model into this project.
# No service, firewall rule, microphone permission or startup registration.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Join-Path (Split-Path $PSScriptRoot -Parent) '.local-speech'
New-Item -ItemType Directory -Path $root -Force | Out-Null
$release = Invoke-RestMethod 'https://api.github.com/repos/ggml-org/whisper.cpp/releases/tags/v1.9.2'
$asset = $release.assets | Where-Object name -eq 'whisper-bin-x64.zip'
if (!$asset -or $asset.browser_download_url -notlike 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/*') { throw 'Unexpected runtime release' }
$zip = Join-Path $root 'runtime.zip'
Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($asset.digest -and $asset.digest -ne "sha256:$hash") { throw 'Runtime checksum mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $root 'runtime') -Force
$modelInfo = Invoke-RestMethod 'https://huggingface.co/api/models/ggerganov/whisper.cpp?blobs=true'
$modelName = 'ggml-base.en-q5_1.bin'
$modelHash = ($modelInfo.siblings | Where-Object rfilename -eq $modelName).lfs.sha256
if (!$modelHash -or $modelInfo.sha -notmatch '^[a-f0-9]{40}$') { throw 'Missing model identity' }
$model = Join-Path $root $modelName
Invoke-WebRequest "https://huggingface.co/ggerganov/whisper.cpp/resolve/$($modelInfo.sha)/$modelName" -OutFile $model -UseBasicParsing
if ((Get-FileHash $model -Algorithm SHA256).Hash.ToLowerInvariant() -ne $modelHash) { throw 'Model checksum mismatch' }
$exe = Get-ChildItem (Join-Path $root 'runtime') -Filter whisper-cli.exe -Recurse | Select-Object -First 1
if (!$exe) { throw 'Missing CPU executable' }
@{ version=1; release='v1.9.2'; runtimeSha256=$hash; modelRevision=$modelInfo.sha; modelSha256=$modelHash; executable=$exe.FullName; model=$model; threads=4 } | ConvertTo-Json | Set-Content (Join-Path $root 'runtime.json') -Encoding UTF8
Remove-Item -LiteralPath $zip
Write-Output 'Local CPU speech runtime ready. No microphone or startup settings changed.'
