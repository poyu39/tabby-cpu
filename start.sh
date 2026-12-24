#!/usr/bin/env bash
set -euo pipefail
root=$(dirname "${BASH_SOURCE[0]}")
# shellcheck source=tabby/model.sh
source "$root/tabby/model.sh"

fail() {
    echo "$*" >&2
    exit 1
}

threads=6
batch_threads=8
requested_model=
lora=()
check=false
library=true
pdf=true
options=()
while (( $# )); do
    case $1 in
        --check) check=true ;;
        --no-library) library=false; options+=("$1") ;;
        --no-pdf) pdf=false; options+=("$1") ;;
        --model)
            [[ -n ${2:-} ]] || fail "--model requires one of $model_choices"
            requested_model=$2
            shift ;;
        --threads|--batch-threads)
            [[ ${2:-} =~ ^[1-9][0-9]*$ ]] || fail "$1 requires a positive integer"
            if [[ $1 == --threads ]]; then threads=$2; else batch_threads=$2; fi
            shift ;;
        --lora)
            [[ -f ${2:-} ]] || fail '--lora requires an existing adapter file'
            lora=(--lora "$(realpath -- "$2")")
            shift ;;
        -h|--help)
            echo "Usage: $0 [--model $model_choices] [--check] [--no-library] [--no-pdf] [--threads N] [--batch-threads N] [--lora FILE]"
            exit 0 ;;
        *) fail "Unknown option: $1. See $0 --help" ;;
    esac
    shift
done

cd "$root"
model_key=$(select_model "$requested_model")
log_dir="$PWD/.runtime/logs"
for exe in .runtime/node .runtime/llama.cpp/llama-server .runtime/tabby/{tabby,llama-server}; do
    [[ -x $exe ]] || fail "Missing $exe. Run ./setup.sh --model $model_key."
done
info=$(model_info "$model_key")
read -r model_name model _ <<<"$info"
for file in "$model" models/nomic/ggml/model-00001-of-00001.gguf; do
    [[ -f $file ]] || fail "Missing $file. Run ./setup.sh --model $model_key."
done
if $library; then
    [[ -x .runtime/ctags/ctags ]] || fail 'Missing Universal Ctags. Run ./setup.sh.'
fi
if $pdf; then
    command -v pdftotext >/dev/null || fail 'Missing pdftotext. Run sudo apt install poppler-utils.'
fi

# 先檢查三個埠，避免把其他服務的健康檢查誤認為啟動成功。
.runtime/node --input-type=module <<'JS'
import { createServer } from 'node:net'
for (const port of [8080, 8081, 8082]) {
    const server = createServer()
    server.on('error', error => {
        console.error(error.message)
        process.exitCode = 1
    })
    server.listen(port, '127.0.0.1', () => server.close())
}
JS

export TABBY_ROOT="$PWD/.runtime/tabby-data"
export TABBY_MODEL_CACHE_ROOT="$TABBY_ROOT/models"
export TABBY_DISABLE_USAGE_COLLECTION=1
mkdir -p "$log_dir" "$TABBY_ROOT"
sed "s/^model_name = .*/model_name = \"$model_name\"/" tabby/config.toml > "$TABBY_ROOT/config.toml"

# 每個服務各自建立行程群組，一併清理 Tabby 啟動的 embedding 子程序。
groups=()
cleanup() {
    if (( ${#groups[@]} )); then
        kill -TERM -- "${groups[@]}" 2>/dev/null || true
        for ((i=0; i<30; i++)); do
            kill -0 -- "${groups[@]}" 2>/dev/null || break
            sleep 0.1
        done
        kill -KILL -- "${groups[@]}" 2>/dev/null || true
        wait || true
    fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

start_service() {
    local name=$1 url=$2 pid deadline=$((SECONDS + 45))
    shift 2
    setsid "$@" >"$log_dir/$name.out.log" 2>"$log_dir/$name.err.log" &
    pid=$!
    groups+=("-$pid")
    while (( SECONDS < deadline )); do
        kill -0 "$pid" 2>/dev/null || fail "$name exited. See $log_dir/$name.*.log"
        if curl --noproxy '*' --silent --fail --max-time 2 "$url" >/dev/null; then
            return
        fi
        sleep 0.25
    done
    fail "Timeout waiting for $url. See $log_dir/$name.*.log"
}

echo "Loading ${model##*/} on CPU"
start_service llama http://127.0.0.1:8081/health .runtime/llama.cpp/llama-server \
    -m "$model" --alias "$model_name" --host 127.0.0.1 --port 8081 --cors-origins localhost --no-webui \
    --device none -c 2048 -np 1 --batch-size 64 -t "$threads" -tb "$batch_threads" "${lora[@]}"
start_service tabby http://127.0.0.1:8082/v1/health .runtime/tabby/tabby \
    serve --device cpu --host 127.0.0.1 --port 8082 --no-webserver
echo "Indexing enabled - Library: $library, PDF: $pdf"
start_service context http://127.0.0.1:8080/v1/health .runtime/node tabby/proxy.mjs "${options[@]}"

if $check; then
    .runtime/node tabby/check.mjs "${options[@]}"
else
    echo "Tabby ready at http://127.0.0.1:8080. Press Ctrl+C to stop. Logs: $log_dir"
    wait -n || true
    fail "A service stopped unexpectedly. See $log_dir"
fi
