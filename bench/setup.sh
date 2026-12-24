#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
source tabby/download.sh

cpu=false
extended=false
ids=()
while (( $# )); do
    case $1 in
        --cpu-only) cpu=true ;;
        --extended) extended=true ;;
        --models)
            shift
            if [[ -z ${1:-} || $1 == -* ]]; then echo '--models requires a model ID' >&2; exit 1; fi
            while (( $# )) && [[ $1 != -* ]]; do ids+=("$1"); shift; done
            continue ;;
        -h|--help)
            echo "Usage: $0 [--cpu-only] [--extended] [--models ID ...]"
            exit 0 ;;
        *) echo "Unknown option: $1. See $0 --help" >&2; exit 1 ;;
    esac
    shift
done
if [[ ! -x .runtime/node ]]; then echo 'Run ./setup.sh first.' >&2; exit 1; fi
if $cpu && (( ! ${#ids[@]} )); then ids=(q15 ds13 sc3 q3); fi

# 先驗證所有代號，再開始下載。q7 和 q7r 共用同一個權重檔。
files=$(.runtime/node --input-type=module - "$extended" "${ids[@]}" <<'JS'
import models from './bench/models.json' with { type: 'json' }
const [extended, ...ids] = process.argv.slice(2)
const extra = ['q7q8', 'q14', 'dsv2', 'q30', 'q32', 'next']
for (const id of ids) {
    if (!models.some(m => m.id === id || m.runId === id)) {
        console.error('Unknown model:', id)
        process.exit(1)
    }
}
for (const m of models) {
    const selected = ids.length ? ids.includes(m.id) || ids.includes(m.runId)
        : extended === 'true' ? m.report : !extra.includes(m.id)
    if (selected) console.log(m.repo, m.revision, m.file, m.sha256)
}
JS
)

if ! $cpu; then
    base=https://github.com/ggml-org/llama.cpp/releases/download/b13043
    archive=llama-b13043-bin-ubuntu-cuda-12.8-x64.tar.gz
    unpack "$base/$archive" .runtime/llama-cuda 1644353374d02c7a9550fb2686e549baf1fa6eeb1f0c8103e1781091b2eab699
    unpack "$base/cudart-$archive" .runtime/llama-cuda 3cb9b12ca3fc29d2f3bcbbde5937c6cd9ad544af1f63c99e397ac76d487e30ec
fi
while read -r repo revision file sha; do
    download "https://huggingface.co/$repo/resolve/$revision/$file?download=true" "models/$file" "$sha"
done <<<"$files"
