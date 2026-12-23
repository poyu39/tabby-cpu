$ErrorActionPreference = 'Stop'

function Get-Asset($Url, $RelativePath, $Sha256) {
    $path = Join-Path $PSScriptRoot $RelativePath
    if ((Test-Path -LiteralPath $path) -and (Get-FileHash -LiteralPath $path).Hash -eq $Sha256) {
        return $path
    }

    New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force | Out-Null
    $partial = "$path.part"
    Write-Host "Downloading $RelativePath"
    curl.exe --fail --location --retry 2 --connect-timeout 20 --speed-limit 1024 --speed-time 60 --output $partial $Url
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $partial).Hash -ne $Sha256) {
        throw "Download or SHA-256 verification failed: $RelativePath"
    }
    Move-Item -LiteralPath $partial -Destination $path -Force
    return $path
}

$tabbyZip = Get-Asset `
    'https://github.com/TabbyML/tabby/releases/download/v0.32.0/tabby_x86_64-windows-msvc-cpu.zip' `
    '.runtime/downloads/tabby_x86_64-windows-msvc-cpu.zip' `
    'd492b1e49433fcdbe5be954ae54adf56a3f3cc20f8a824fa957b992b5ed3ac78'
$llamaZip = Get-Asset `
    'https://github.com/ggml-org/llama.cpp/releases/download/b13043/llama-b13043-bin-win-cpu-x64.zip' `
    '.runtime/downloads/llama-b13043-bin-win-cpu-x64.zip' `
    'cda6bd83045242f4d1490bc7ff7bf44720db61e71175d23a67c7a86cc5d57886'

Expand-Archive -LiteralPath $tabbyZip -DestinationPath (Join-Path $PSScriptRoot '.runtime/tabby') -Force
Expand-Archive -LiteralPath $llamaZip -DestinationPath (Join-Path $PSScriptRoot '.runtime/llama.cpp') -Force

# Tabby 啟動時需要本機 embedding 模型。
$null = Get-Asset `
    'https://huggingface.co/nomic-ai/nomic-embed-text-v1.5-GGUF/resolve/main/nomic-embed-text-v1.5.Q8_0.gguf?download=true' `
    'models/nomic/ggml/model-00001-of-00001.gguf' `
    '3e24342164b3d94991ba9692fdc0dd08e3fd7362e0aacc396a9a5c54a544c3b7'
$null = Get-Asset `
    'https://huggingface.co/tensorblock/Qwen2.5-Coder-1.5B-GGUF/resolve/f513fa231ace3a530793e1a5449db2de003ac756/Qwen2.5-Coder-1.5B-Q4_K_M.gguf?download=true' `
    'models/Qwen2.5-Coder-1.5B-Q4_K_M.gguf' `
    '3ccaae0f0c8b3d1d51e1338a9bc2dad6d6d93bfd89269624df4ba9a1b918f6f8'

Write-Host 'Setup complete. Run .\start.ps1 -Check to verify completion.'
