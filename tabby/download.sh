# shellcheck shell=bash
# 保留中斷的下載，驗證成功才替換現有檔案。
download() {
    local url=$1 file=$2 sha=$3
    if [[ -f $file ]] && sha256sum --check --status <<<"$sha  $file"; then
        return
    fi

    mkdir -p "$(dirname "$file")"
    echo "Downloading $file"
    curl --fail --location --retry 3 --connect-timeout 20 --speed-limit 1024 --speed-time 60 \
        --continue-at - --output "$file.part" "$url"
    if ! sha256sum --check --status <<<"$sha  $file.part"; then
        rm -f "$file.part"
        echo "SHA-256 verification failed: $file" >&2
        exit 1
    fi
    mv -f "$file.part" "$file"
}

unpack() {
    local url=$1 dest=$2 sha=$3 archive=".runtime/downloads/${1##*/}"
    download "$url" "$archive" "$sha"
    mkdir -p "$dest"
    tar -xf "$archive" -C "$dest" --strip-components=1
}
