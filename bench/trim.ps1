param([int]$ServerId)

$ErrorActionPreference = 'Stop'
$server = Get-Process -Id $ServerId
$exe = Join-Path (Split-Path $PSScriptRoot -Parent) '.runtime/llama-cuda/llama-server.exe'
if ($server.Path -ne (Resolve-Path -LiteralPath $exe).Path) { throw 'Unexpected benchmark server' }
Add-Type -Name WorkingSet -Namespace Bench -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern bool K32EmptyWorkingSet(System.IntPtr process);
'@
$before = $server.WorkingSet64
if (![Bench.WorkingSet]::K32EmptyWorkingSet($server.Handle)) { throw 'Working set trim failed' }
$server.Refresh()
[Math]::Round(($before - $server.WorkingSet64) / 1MB)
