<img align="right" src="docs/tabby-cpu.svg" width="96" alt="Tabby CPU 虎斑貓晶片">

# Tabby CPU 補全

在 Windows x64 上預設用 CPU 執行 Qwen2.5-Coder 7B Base（Q4_K_M），讓 VS Code 在本機補全程式碼，免登入。寫 C/C++ 時會自動參考 `Library`、[NUC140 設定](tabby/nuc140.mjs) 和 [PDF 手冊](docs/)。

## 快速開始

用 VS Code 開啟專案，安裝工作區推薦的 **Tabby** 擴充套件。在專案根目錄開啟 PowerShell，執行以下指令。

```powershell
.\setup.ps1  # 首次安裝或升級時執行，首次下載約 5 GB
.\start.ps1  # 每次使用時啟動
```

看到 `Tabby ready` 後，在 [pokemon/main.c](pokemon/main.c) 試著輸入 `draw_bitmap_`，按 `Tab` 接受灰字建議。回到 PowerShell 按 `Ctrl+C` 停止服務。

若未連線，在 VS Code 執行 `Tabby: Connect to Server...`，輸入 `http://127.0.0.1:8080`。

## 啟動選項

在 `.\start.ps1` 後加上選項，可搭配使用。

| 選項 | 用途 |
| --- | --- |
| `-Check` | 測試補全和已啟用的索引後自動停止 |
| `-NoLibrary` | 關閉 Library 和 NUC140 設定檢索 |
| `-NoPdf` | 關閉 PDF 手冊檢索 |
| `-Threads 4 -BatchThreads 8` | 調整 CPU 執行緒數 |
| `-Lora .\adapters\nuc140.gguf` | 載入已訓練的 LoRA |

[Tabby 設定](tabby/config.toml) · [NUC140 補全實測](bench/GPU.md) · [測試方法](bench/README.md)
