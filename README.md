# Tabby CPU 補全

Tabby 接收 VS Code 的游標前後文，由 llama.cpp 在 Windows x64 CPU 上執行 **Qwen2.5-Coder 1.5B Base Q4_K_M**，補出中間缺少的程式碼。兩個服務只監聽 `127.0.0.1`。Tabby 以單機 API 模式執行，VS Code 免登入、免 token。

| 元件 | 版本或位置 |
| --- | --- |
| Tabby | `0.32.0`，`http://127.0.0.1:8080` |
| VS Code 擴充套件 | `TabbyML.vscode-tabby` 1.28.0 |
| llama.cpp | `b13043` Windows x64 CPU，`http://127.0.0.1:8081` |
| 生成模型 | `models/Qwen2.5-Coder-1.5B-Q4_K_M.gguf` |
| Tabby 內建向量功能使用的模型 | `models/nomic/ggml/model-00001-of-00001.gguf`（Nomic Embed Text v1.5 Q8_0） |

## 使用

在專案資料夾的 PowerShell 執行。首次安裝或要修復下載檔時執行 `setup.ps1`，約需下載 1.2 GB。安裝會檢查 SHA‑256。

```powershell
.\setup.ps1
.\start.ps1 -Check
.\start.ps1
```

`-Check` 會啟動服務，請 Tabby 補回 NUC140 範例中的 `TIMER_Start`，再關閉服務。平常跑 `start.ps1`，用 `Ctrl+C` 停止。可用 `-Threads 4 -BatchThreads 8` 調整 CPU 執行緒。程序日誌在 `.runtime/logs`，補全記錄在 `.runtime/tabby-data/events`，Tabby 設定來源是 `tabby/config.toml`。

在另一個 PowerShell 開啟專案內的 VS Code 環境。

```powershell
code --user-data-dir .runtime/vscode-data --extensions-dir .runtime/vscode-extensions .
```

若在另一台電腦重建，先用同樣的 `--user-data-dir` 與 `--extensions-dir`，將最後的 `.` 換成 `--install-extension TabbyML.vscode-tabby`。如使用平常的 VS Code，安裝工作區推薦的 Tabby 擴充套件即可。打開 `pokemon` 裡的 C 檔，等灰字出現後按 `Tab` 接受。若需要手動設定，執行 `Tabby: Connect to Server...` 並填 `http://127.0.0.1:8080`。

## 日後做 NUC140 LoRA

1. 從 `Library` 中的 BSP `.c`、`.h` 和 `pokemon` 的手寫 C 程式挑片段，拿掉一到數行，存成 `prefix`、`suffix`、`middle`。排除 `KEIL/obj`、`KEIL/lst`、BMP 陣列與重複的 SDK 副本。用 `docs` 的手冊核對暫存器和 API，再按來源檔拆分訓練與驗證資料。
2. 用原始 Hugging Face 權重 `Qwen/Qwen2.5-Coder-1.5B` 做 PEFT LoRA。沿用 Qwen 的 FIM 格式，把 `middle` 當成要預測的答案。訓練完成後，用 llama.cpp 原始碼裡的 `convert_lora_to_gguf.py` 轉換 PEFT adapter。

   ```text
   <|fim_prefix|>{prefix}<|fim_suffix|>{suffix}<|fim_middle|>{middle}<|endoftext|>
   ```

3. 將轉出的 adapter 放到 `adapters/nuc140.gguf`。停止原本服務後，從同一個 Tabby 網址使用微調版。用同一批保留的 GPIO、UART、Timer 片段對照補全是否可編譯和延遲。

   ```powershell
   .\start.ps1 -Lora .\adapters\nuc140.gguf
   ```

目前以編輯器送入的程式碼上下文做行內補全。專案內的 SDK、範例與手冊可供後續製作訓練資料或索引。

[Tabby 模型設定](https://tabby.tabbyml.com/docs/administration/model/) · [Qwen FIM 格式](https://github.com/QwenLM/Qwen3-Coder/blob/main/examples/Qwen2.5-Coder.md) · [llama.cpp LoRA 轉換器](https://github.com/ggml-org/llama.cpp/blob/b13043/convert_lora_to_gguf.py)
