<img align="right" src="docs/tabby-cpu.svg" width="96" alt="Tabby CPU 虎斑貓晶片">

# Tabby CPU 補全

在 Windows 或 Ubuntu x64 上用 CPU 執行 Qwen2.5-Coder Base，讓 VS Code 在本機補全程式碼，免登入。寫 C/C++ 時會自動參考 `Library`、[NUC140 設定](tabby/nuc140.mjs) 和 [PDF 手冊](docs/)。

## 快速開始

用 VS Code 開啟專案，安裝工作區推薦的 **Tabby** 擴充套件。在專案根目錄依作業系統執行以下指令。首次安裝預設使用 7B Q4，下載約 5 GB。Ubuntu 可改用較省記憶體的 `./setup.sh --model 1.5b`。

### Ubuntu x86_64（Bash）

```bash
sudo apt update
sudo apt install curl ca-certificates xz-utils libgomp1 universal-ctags poppler-utils
./setup.sh          # 首次安裝或升級
./start.sh --check  # 選用，測試補全和索引後自動停止
./start.sh          # 每次使用時啟動
```

腳本以一般使用者身分執行。Tabby、llama.cpp 和 Node.js 放在 `.runtime/`，模型放在 `models/`。若系統沒有 Universal Ctags，`./setup.sh` 會嘗試從 Ubuntu 套件庫下載並解壓到 `.runtime/`。

#### 切換 Ubuntu 補全模型

```bash
./setup.sh --model 1.5b  # 下載、驗證並記住本機預設模型
./start.sh               # 使用記住的模型
./start.sh --model 7b    # 僅這次改用已下載的 7B Q4
```

兩個腳本都接受 `--model 1.5b`、`3b`、`7b`（Q4_K_M）或 `7b-q8`（Q8_0）。`./setup.sh` 會在驗證成功後將選擇存到 `.runtime/completion-model`，保留先前下載的權重。若服務正在執行，按 `Ctrl+C` 停止後再啟動，模型才會切換。

### Windows x64（PowerShell）

```powershell
.\setup.ps1  # 首次安裝或升級
.\start.ps1  # 每次使用時啟動
```

### 使用補全

看到 `Tabby ready` 後，在 [pokemon/main.c](pokemon/main.c) 試著輸入 `draw_bitmap_`，按 `Tab` 接受灰字建議。回到終端機按 `Ctrl+C` 停止服務。

若未連線，在 VS Code 執行 `Tabby: Connect to Server...`，輸入 `http://127.0.0.1:8080`。

連續打字或移動游標時，Tabby 可能取消舊請求，紀錄中會看到 `Fetching completion canceled`。停下後看最新一筆 `Provided inline completion items`，數字為 0 表示這次沒有可顯示的建議。

為了減少 CPU 等待時間，代理程式收到 Tabby Agent 的 C/C++ 自動補全請求後會等 150 毫秒，略過已取消的請求。檢索後只送出游標前 6 行、後 3 行及相關片段。手動補全保留完整上下文。

## 啟動選項

在 `./start.sh` 或 `.\start.ps1` 後加上選項，可搭配使用。

| Ubuntu | Windows | 用途 |
| --- | --- | --- |
| `--check` | `-Check` | 測試補全和已啟用的索引後自動停止 |
| `--no-library` | `-NoLibrary` | 關閉 Library 和 NUC140 設定檢索 |
| `--no-pdf` | `-NoPdf` | 關閉 PDF 手冊檢索 |
| `--threads 4 --batch-threads 8` | `-Threads 4 -BatchThreads 8` | 調整 CPU 執行緒數 |
| `--lora ./adapters/nuc140.gguf` | `-Lora .\adapters\nuc140.gguf` | 載入已訓練的 LoRA |

[Tabby 設定](tabby/config.toml) · [NUC140 補全實測](bench/GPU.md) · [測試方法](bench/README.md)
