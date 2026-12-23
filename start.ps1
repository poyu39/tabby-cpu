param(
    [string]$Lora,
    [int]$Threads = 6,
    [int]$BatchThreads = 8,
    [switch]$Check
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = $PSScriptRoot
$llamaExe = Join-Path $root '.runtime/llama.cpp/llama-server.exe'
$tabbyExe = Join-Path $root '.runtime/tabby/tabby_x86_64-windows-msvc-cpu/tabby.exe'
$model = Join-Path $root 'models/Qwen2.5-Coder-1.5B-Q4_K_M.gguf'
$embed = Join-Path $root 'models/nomic/ggml/model-00001-of-00001.gguf'
$logDir = Join-Path $root '.runtime/logs'
$llamaUrl = 'http://127.0.0.1:8081'
$tabbyUrl = 'http://127.0.0.1:8080'

foreach ($file in @($llamaExe, $tabbyExe, $model, $embed)) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing $file. Run .\setup.ps1." }
}

function Wait-Ready($Process, $Url, $Log) {
    $deadline = (Get-Date).AddSeconds(45)
    do {
        if ($Process.HasExited) { throw "$($Process.ProcessName) exited. See $Log" }
        try {
            $null = Invoke-RestMethod -Uri $Url -TimeoutSec 2
            return
        } catch {
            Start-Sleep -Milliseconds 250
        }
    } while ((Get-Date) -lt $deadline)
    throw "Service did not start at $Url. See $Log"
}

$argsLlama = @(
    '-m', ('"{0}"' -f $model), '--alias', 'Qwen2.5-Coder-1.5B',
    '--host', '127.0.0.1', '--port', '8081', '--cors-origins', 'localhost', '--no-webui',
    '--device', 'none', '-c', '2048', '-np', '1', '-t', $Threads, '-tb', $BatchThreads
)
if ($Lora) {
    $adapter = (Resolve-Path -LiteralPath $Lora).Path
    $argsLlama += @('--lora', ('"{0}"' -f $adapter))
}

foreach ($port in 8080, 8081) {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)
    try {
        $listener.Start()
    } finally {
        $listener.Stop()
    }
}

$null = New-Item -ItemType Directory -Path $logDir -Force
$env:TABBY_ROOT = Join-Path $root '.runtime/tabby-data'
$env:TABBY_MODEL_CACHE_ROOT = Join-Path $env:TABBY_ROOT 'models'
$env:TABBY_DISABLE_USAGE_COLLECTION = '1'
$null = New-Item -ItemType Directory -Path $env:TABBY_ROOT -Force
Copy-Item -LiteralPath (Join-Path $root 'tabby/config.toml') -Destination $env:TABBY_ROOT -Force
$llama = $tabby = $null

try {
    $llama = Start-Process -FilePath $llamaExe -ArgumentList $argsLlama -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logDir 'llama.out.log') -RedirectStandardError (Join-Path $logDir 'llama.err.log')
    Wait-Ready $llama "$llamaUrl/health" (Join-Path $logDir 'llama.err.log')

    $tabby = Start-Process -FilePath $tabbyExe -ArgumentList 'serve --device cpu --host 127.0.0.1 --port 8080 --no-webserver' -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logDir 'tabby.out.log') -RedirectStandardError (Join-Path $logDir 'tabby.err.log')
    Wait-Ready $tabby "$tabbyUrl/v1/health" $logDir

    if ($Check) {
        # 補回 BSP 實際呼叫的 TIMER_Start。
        $sourcePath = 'Library/Nu-LB-NUC140/Source/NewSevenSegment.c'
        $source = Get-Content -LiteralPath (Join-Path $root $sourcePath) -Raw
        $start = $source.IndexOf('void init_timer0(')
        $end = $source.IndexOf('}', $start) + 1
        $hole = $source.IndexOf('TIMER_Start(TIMER0)', $start) + 'TIMER_'.Length
        $suffixStart = $hole + 'Start'.Length
        $body = @{
            language = 'c'
            temperature = 0.0
            segments = @{
                filepath = $sourcePath
                prefix = $source.Substring($start, $hole - $start)
                suffix = $source.Substring($suffixStart, $end - $suffixStart)
            }
        } | ConvertTo-Json -Depth 3
        $watch = [System.Diagnostics.Stopwatch]::StartNew()
        $result = Invoke-RestMethod -Uri "$tabbyUrl/v1/completions" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 30
        $text = $result.choices[0].text
        if (!$text -or $text.Trim() -cne 'Start') { throw "Unexpected TIMER_Start completion: $text" }
        Write-Host ('Tabby FIM result ({0} ms): {1}' -f $watch.ElapsedMilliseconds, $text.Trim())
    } else {
        Write-Host "Tabby ready at $tabbyUrl. Press Ctrl+C to stop. Logs: $logDir"
        Wait-Process -Id $tabby.Id
    }
} finally {
    # 一併關掉 Tabby 啟動的 embedding 子程序。
    foreach ($process in @($tabby, $llama)) {
        if ($process -and !$process.HasExited) { taskkill.exe /PID $process.Id /T /F | Out-Null }
    }
}
