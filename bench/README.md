# NUC140 補全實驗

[查看四組 GPU 結果](GPU.md) · [完整統計](summary.csv) · [索引開關逐題差異](pairs.csv) · [檢索來源](retrieval.csv)

用同一份 `pokemon` 原始碼測試四組模型，各跑全關、只開 Library、只開 PDF、全開。每組 36 題 × 4 種設定，共 **576 次補全**。

| 報告名稱 | 測試代號 | 模型 | 量化 |
|---|---|---|---|
| Qwen2.5 7B Q4 | `q7r` | [Qwen2.5-Coder 7B Base](https://huggingface.co/Qwen/Qwen2.5-Coder-7B) | Q4_K_M |
| Qwen2.5 7B Q8 | `q7q8` | [Qwen2.5-Coder 7B Base](https://huggingface.co/Qwen/Qwen2.5-Coder-7B) | Q8_0 |
| Qwen2.5 14B | `q14` | [Qwen2.5-Coder 14B Base](https://huggingface.co/Qwen/Qwen2.5-Coder-14B) | Q4_K_M |
| DeepSeek 16B | `dsv2` | [DeepSeek Coder V2 Lite Base](https://huggingface.co/deepseek-ai/DeepSeek-Coder-V2-Lite-Base) | Q4_K_M |

[models.json](models.json) 用 `report` 標記要分析的設定，`runId` 指定同一權重的測試紀錄。兩種 7B 量化共用一個原始模型，因此[下載量統計](popularity.csv)有三列。下載量取自 [Model Pulse 快照](https://huggingface.co/datasets/modelpulse/model-pulse-data/tree/f46b3441e10dbad97a0bbc93057c36d7ccaf574e/series)，以 2026 年 12 月 22 日的累計值減去 2025 年底的累計值。

## 怎麼遮住答案

[題庫](cases.mjs) 從 [main.c](../pokemon/main.c)、[pokemon.c](../pokemon/pokemon.c) 和 [MCU_init.h](../pokemon/MCU_init.h) 取出遊標所在行、前面最多五行及後面通常一行。每次只在記憶體中遮住一段，保留左右程式碼讓模型填空。

| 題組 | 每組題數 | 遮住的內容 |
|---|---:|---|
| 一般邏輯 | 6 | 鄰近變數或運算式 |
| Library API | 8 | 函式名稱的一部分 |
| 手冊腳位 | 4 | LCD 的 SPI3 腳位，同時隱藏其他連號定義 |
| 板子與 SDK | 6 | 設定巨集、計時器與暫存器欄位 |
| 另測提示 | 4 | 重用腳位題，在遊標前加 `// LCD` |
| 另測行尾 | 8 | 從游標到該行結尾，含參數與分號 |

主試驗只計前四組共 24 題。題組代表預期有用的資訊來源。每題輪換四種索引設定的執行順序。實驗排除來自 `pokemon/` 的檢索片段，避免直接取回被遮住的答案。實際使用 [addContext](../tabby/context.mjs) 和 Tabby 的 `/v1/completions`，索引涵蓋 144 個 Library 檔案、10,268 個符號和 6 本 PDF 的 863 個文字頁面。

## 怎麼評分

- **整段正確** 要求輸出去除首尾空白後與原碼相同。另計首個名稱、第一行與半秒內整段正確的題數，行尾題與提示題獨立統計。
- **語法檢查** 把原始輸出填回完整 C 檔，用 Keil Arm Compiler 6.24 的 `armclang -fsyntax-only` 檢查 Cortex-M0 語法。主試驗有 19 題適用，排除可能靜默通過的 5 題標頭巨集。未連結、燒錄或執行。
- **逐題比對** [audit.mjs](audit.mjs) 重播檢索，核對實際採用的來源與 Qwen 各組提示。每筆輸出、延遲與提示雜湊保存在 [results](results)。[gpu.csv](gpu.csv) 的 `vs7Gain` 和 `vs7Loss` 是同一索引設定下，相對於 7B Q4 改對與改錯的題數。

## 從現有紀錄重建報告

完成[專案安裝](../README.md#快速開始)後，在專案根目錄執行以下指令，不會載入模型。Windows 預設使用 Keil 的 armclang，兩個平台都可以用環境變數 `ARMCLANG` 指定編譯器路徑。缺少編譯器時，語法欄位會顯示無可用樣本。

**Ubuntu**

```bash
./.runtime/node bench/audit.mjs
./.runtime/node bench/score.mjs
./.runtime/node bench/chart.mjs
```

**Windows**

```powershell
.\.runtime\node.exe bench/audit.mjs
.\.runtime\node.exe bench/score.mjs
.\.runtime\node.exe bench/chart.mjs
```

用瀏覽器開啟 `.runtime/bench/report.html`，點選模型與題目即可比較四種索引下的輸出。下載量可另用 `uv run bench/popularity.py` 更新。

## 重新測量四組模型

實測環境為 Windows x64、i7-10700K、32 GB RAM、RTX 3080 Ti 12 GB、CUDA 12.4、Tabby 0.32.0 與 llama.cpp b13043。Qwen 全層用 GPU，DeepSeek 由 GPU 和 CPU 分擔。整卡記憶體每 500 ms 取樣一次，包含其他程式的用量，可能漏掉短暫峰值。

上下文上限為 2,048 tokens，輸入上限 1,536，輸出上限 48。使用模型各自的填空格式，temperature 設為 0，seed 設為 42。停用提示快取，每組先暖機一次。部分測量時段同時下載權重，延遲僅供參考。

以下指令會下載四組實驗權重並覆蓋同代號的測試結果。完成後再執行上方的重建指令。

**Ubuntu** 需要支援 CUDA 12.8 的 NVIDIA 驅動程式和可用的 `nvidia-smi`。安裝腳本會下載對應的 llama.cpp 和 CUDA 執行庫。

```bash
./setup.sh
./bench/setup.sh --extended
./.runtime/node bench/run.mjs gpu q7r q7q8 q14 dsv2
```

**Windows**

```powershell
.\setup.ps1
.\bench\setup.ps1 -Extended
.\.runtime\node.exe bench/run.mjs gpu q7r q7q8 q14 dsv2
```

若只測一組，Ubuntu 用 `./bench/setup.sh --models q14`，Windows 用 `.\bench\setup.ps1 -Models q14`，再將執行指令的模型清單改為 `q14`。中斷後若模型、題庫與索引均未改動，可在單一模型的測試指令末尾加上 `--resume` 接續。

若只想在 Ubuntu 用 CPU 測試預設模型，執行以下指令。測試會沿用已下載的權重，結果寫入 `bench/results/q7-cpu.jsonl`，不會覆蓋 GPU 紀錄。

```bash
./bench/setup.sh --cpu-only --models q7
./.runtime/node bench/run.mjs cpu q7
```
