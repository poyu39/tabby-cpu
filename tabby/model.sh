# shellcheck shell=bash
# 只列出能共用 tabby/config.toml 填空格式的 Qwen Base 模型。
declare -A model_ids=([1.5b]=q15 [3b]=q3 [7b]=q7 [7b-q8]=q7q8)
model_choices='1.5b|3b|7b|7b-q8'

select_model() {
    local key=$1
    if [[ -z $key && -f .runtime/completion-model ]]; then
        key=$(<.runtime/completion-model)
    fi
    key=${key:-7b}
    key=${key,,}
    if [[ -z ${model_ids[$key]:-} ]]; then
        echo "Unknown model: $key. Choose $model_choices." >&2
        return 1
    fi
    echo "$key"
}

# 檔名、來源版本和 SHA-256 與測試腳本共用同一份清單。
model_info() {
    .runtime/node --input-type=module - "${model_ids[$1]}" <<'JS'
import models from './bench/models.json' with { type: 'json' }
const { model, file, repo, revision, sha256 } = models.find(m => m.id === process.argv[2])
console.log(model.split('/').at(-1), 'models/' + file, sha256,
    `https://huggingface.co/${repo}/resolve/${revision}/${file}?download=true`)
JS
}
