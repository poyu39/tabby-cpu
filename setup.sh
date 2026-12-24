#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source tabby/download.sh
source tabby/model.sh

if (( $# )) && [[ $# != 2 || $1 != --model || -z ${2:-} ]]; then
    echo "Usage: $0 [--model $model_choices]"
    [[ $# == 1 && ( $1 == --help || $1 == -h ) ]] && exit 0
    exit 1
fi
model_key=$(select_model "${2:-}")
if [[ $(uname -sm) != 'Linux x86_64' ]]; then
    echo 'This setup requires Ubuntu x86_64.' >&2
    exit 1
fi
for tool in curl tar xz setsid pdftotext; do
    if ! command -v "$tool" >/dev/null; then
        echo "Missing $tool. Run sudo apt install curl ca-certificates tar xz-utils util-linux libgomp1 poppler-utils" >&2
        exit 1
    fi
done

# 優先用 Ubuntu 已安裝的 Universal Ctags，否則只解開套件到專案內。
mkdir -p .runtime/ctags
if command -v ctags-universal >/dev/null; then
    ln -sfn "$(command -v ctags-universal)" .runtime/ctags/ctags
elif [[ ! -x .runtime/ctags/ctags ]]; then
    (
        cd .runtime/ctags
        apt-get download universal-ctags || {
            echo 'Run sudo apt update and sudo apt install universal-ctags.' >&2
            exit 1
        }
        dpkg-deb -x universal-ctags_*.deb .
        ln -sfn usr/bin/ctags-universal ctags
    )
fi
if ! .runtime/ctags/ctags --version | grep -q '+json'; then
    echo 'Universal Ctags with JSON support is required. Run sudo apt install universal-ctags' >&2
    exit 1
fi

unpack 'https://github.com/TabbyML/tabby/releases/download/v0.32.0/tabby_x86_64-manylinux_2_28.tar.gz' \
    .runtime/tabby 048b44cf251519398c67fd880dc9f0d44e2e01c56f1e4e2f2c83b26120b14497
unpack 'https://github.com/ggml-org/llama.cpp/releases/download/b13043/llama-b13043-bin-ubuntu-x64.tar.gz' \
    .runtime/llama.cpp 97afa2b9ca26cbec258f5dccd9f1dc05a0d3ec2b498fef13df67a8ab12a16831

node='node-v24.24.0-linux-x64'
download "https://nodejs.org/dist/v24.24.0/$node.tar.xz" ".runtime/downloads/$node.tar.xz" \
    e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
tar -xf ".runtime/downloads/$node.tar.xz" -C .runtime --strip-components=2 "$node/bin/node"
.runtime/node --version
.runtime/tabby/tabby --version
.runtime/llama.cpp/llama-server --version

download 'https://huggingface.co/nomic-ai/nomic-embed-text-v1.5-GGUF/resolve/main/nomic-embed-text-v1.5.Q8_0.gguf?download=true' \
    models/nomic/ggml/model-00001-of-00001.gguf 3e24342164b3d94991ba9692fdc0dd08e3fd7362e0aacc396a9a5c54a544c3b7
info=$(model_info "$model_key")
read -r _ model_file sha url <<<"$info"
download "$url" "$model_file" "$sha"

# 下載和驗證成功後才切換本機預設值。
echo "$model_key" > .runtime/completion-model
echo "Setup complete. Default model: $model_key. Run ./start.sh --check to verify completion."
