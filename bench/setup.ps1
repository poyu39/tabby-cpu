param([string[]]$Models, [switch]$CpuOnly, [switch]$Extended)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path $PSScriptRoot -Parent
if ($CpuOnly -and !$Models) { $Models = 'q15', 'ds13', 'sc3', 'q3' }
$extra = 'q7q8', 'q14', 'dsv2', 'q30', 'q32', 'next'

function Get-BenchmarkFile($Url, $Name, $Hash) {
    $path = Join-Path $root $Name
    if ((Test-Path -LiteralPath $path) -and (Get-FileHash $path).Hash -eq $Hash) { return $path }
    Write-Host "Downloading $Name"
    curl.exe -fsSL --retry 3 --connect-timeout 20 --speed-limit 1024 --speed-time 60 -C - -o "$path.part" $Url
    if ($LASTEXITCODE -or (Get-FileHash "$path.part").Hash -ne $Hash) { throw "Download or hash failure: $Name" }
    Move-Item -LiteralPath "$path.part" -Destination $path -Force
    return $path
}

if (!$CpuOnly) {
    $name = 'llama-b13043-bin-win-cuda-12.4-x64.zip'
    $zip = Get-BenchmarkFile "https://github.com/ggml-org/llama.cpp/releases/download/b13043/$name" ".runtime/downloads/$name" `
        'a43b0335fbd77dcd1849db01d797c85069dd355114be7fc679371eab8f955cd3'
    Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $root '.runtime/llama-cuda') -Force
}

foreach ($m in (Get-Content "$PSScriptRoot/models.json" -Raw | ConvertFrom-Json)) {
    if (!$Models -and $Extended -and !$m.report) { continue }
    if (!$Models -and !$Extended -and $m.id -in $extra) { continue }
    if ($Models -and $m.id -notin $Models -and $m.runId -notin $Models) { continue }
    $url = "https://huggingface.co/$($m.repo)/resolve/$($m.revision)/$($m.file)?download=true"
    $null = Get-BenchmarkFile $url "models/$($m.file)" $m.sha256
}
