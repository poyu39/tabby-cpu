param(
    [string]$Lora,
    [int]$Threads = 6,
    [int]$BatchThreads = 8,
    [switch]$NoLibrary,
    [switch]$NoPdf,
    [switch]$Check
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = $PSScriptRoot
$llamaExe = Join-Path $root '.runtime/llama.cpp/llama-server.exe'
$tabbyExe = Join-Path $root '.runtime/tabby/tabby_x86_64-windows-msvc-cpu/tabby.exe'
$nodeExe = Join-Path $root '.runtime/node.exe'
$modelName = 'Qwen2.5-Coder-7B'
$model = Join-Path $root "models/$modelName.Q4_K_M.gguf"
$embed = Join-Path $root 'models/nomic/ggml/model-00001-of-00001.gguf'
$logDir = Join-Path $root '.runtime/logs'
$llamaUrl = 'http://127.0.0.1:8081'
$tabbyUrl = 'http://127.0.0.1:8080'

$files = @($llamaExe, $tabbyExe, $model, $embed, $nodeExe)
$proxyArgs = @('tabby/proxy.mjs')
if ($NoLibrary) { $proxyArgs += '--no-library' }
else { $files += Join-Path $root '.runtime/ctags/ctags.exe' }
if ($NoPdf) { $proxyArgs += '--no-pdf' }
else { $files += Join-Path $root '.runtime/poppler/poppler-26.09.0/Library/bin/pdftotext.exe' }
foreach ($file in $files) {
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
    '-m', ('"{0}"' -f $model), '--alias', $modelName,
    '--host', '127.0.0.1', '--port', '8081', '--cors-origins', 'localhost', '--no-webui',
    '--device', 'none', '-c', '2048', '-np', '1', '-t', $Threads, '-tb', $BatchThreads
)
if ($Lora) {
    $adapter = (Resolve-Path -LiteralPath $Lora).Path
    $argsLlama += @('--lora', ('"{0}"' -f $adapter))
}

foreach ($port in 8080, 8081, 8082) {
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
$llama = $tabby = $proxy = $null

try {
    Write-Host "Loading $modelName Q4_K_M on CPU"
    $llama = Start-Process -FilePath $llamaExe -ArgumentList $argsLlama -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logDir 'llama.out.log') -RedirectStandardError (Join-Path $logDir 'llama.err.log')
    Wait-Ready $llama "$llamaUrl/health" (Join-Path $logDir 'llama.err.log')

    $tabby = Start-Process -FilePath $tabbyExe -ArgumentList 'serve --device cpu --host 127.0.0.1 --port 8082 --no-webserver' -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logDir 'tabby.out.log') -RedirectStandardError (Join-Path $logDir 'tabby.err.log')
    Wait-Ready $tabby 'http://127.0.0.1:8082/v1/health' $logDir

    Write-Host "Indexing enabled - Library: $(!$NoLibrary), PDF: $(!$NoPdf)"
    $proxy = Start-Process -FilePath $nodeExe -ArgumentList $proxyArgs -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logDir 'context.out.log') -RedirectStandardError (Join-Path $logDir 'context.err.log')
    Wait-Ready $proxy "$tabbyUrl/v1/health" (Join-Path $logDir 'context.err.log')

    if ($Check) {
        function Test-Completion($Prefix, $Suffix) {
            $body = @{
                language = 'c'
                temperature = 0.0
                debug_options = @{ return_prompt = $true }
                segments = @{ filepath = 'pokemon/main.c'; prefix = $Prefix; suffix = $Suffix }
            } | ConvertTo-Json -Depth 3
            $result = Invoke-RestMethod -Uri "$tabbyUrl/v1/completions" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 30
            $prompt = $result.debug_data.prompt
            if ($NoLibrary -and $prompt -match '// Path: (Library|pokemon)/') { throw 'Unexpected Library context' }
            if ($NoPdf -and $prompt -match '\.pdf#page=') { throw 'Unexpected PDF context' }
            return $result
        }

        # 四種模式都可測試，不必讀取已關閉的資料來源。
        $prefix = @'
void init_timer0(uint8_t timer_hz) {
    TIMER_Open(TIMER0, TIMER_PERIODIC_MODE, timer_hz);
    TIMER_EnableInt(TIMER0);
    NVIC_EnableIRQ(TMR0_IRQn);
    TIMER_
'@
        $watch = [System.Diagnostics.Stopwatch]::StartNew()
        $result = Test-Completion $prefix "(TIMER0);`n}"
        $text = $result.choices[0].text
        if (!$text -or $text.Trim() -cne 'Start') { throw "Unexpected TIMER_Start completion: $text" }
        Write-Host ('Tabby FIM result ({0} ms): {1}' -f $watch.ElapsedMilliseconds, $text.Trim())

        if (!$NoLibrary) {
            if ($result.debug_data.prompt -notmatch 'TMR0_CLOCK_SOURCE_') { throw 'Missing MCU_init.h context' }
            $result = Test-Completion "#include `"NewLCD.h`"`n`nvoid draw_icon(uint8_t *icon) {`n    draw_bitmap_" "(icon, 0, 0, 32, 32, FG_COLOR);`n}`n"
            if ($result.debug_data.prompt -notmatch 'extern void draw_bitmap_in_buffer\(') { throw 'Missing NewLCD.h context' }
            $text = $result.choices[0].text
            if (!$text -or $text.Trim() -cne 'in_buffer') { throw "Unexpected draw_bitmap_in_buffer completion: $text" }
            Write-Host 'Library and board context OK: draw_bitmap_in_buffer, TMR0'
        }

        if (!$NoPdf) {
            $result = Test-Completion "void enable_timer(void) {`n    TIMER0->TCSR |= " ";`n}`n"
            $prompt = $result.debug_data.prompt
            if ($prompt -notmatch 'NUC140_Technical_Reference_Manual[^\n]*\.pdf#page=316\b' -or $prompt -notmatch 'Timer Control Register') {
                throw 'Missing TCSR0 manual context'
            }
            Write-Host 'PDF context OK: TCSR0, page 316'
        }
    } else {
        Write-Host "Tabby ready at $tabbyUrl. Press Ctrl+C to stop. Logs: $logDir"
        while (!$proxy.HasExited -and !$tabby.HasExited -and !$llama.HasExited) { Start-Sleep -Seconds 1 }
        throw "A service stopped unexpectedly. See $logDir"
    }
} finally {
    # 一併關掉 Tabby 啟動的 embedding 子程序。
    foreach ($process in @($proxy, $tabby, $llama)) {
        if ($process -and !$process.HasExited) { taskkill.exe /PID $process.Id /T /F | Out-Null }
    }
}
