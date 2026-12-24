// Tabby Agent 手動要求多個候選時會指定 temperature，保留完整上下文。
export function isAutomatic(request, userAgent = '') {
    return userAgent.includes('tabby-agent/') && ['c', 'cpp'].includes(request.language)
        && request.segments != null && request.temperature == null && !request.debug_options
        && (!request.mode || request.mode === 'standard')
}

// 檢索仍用完整的 include 和周邊程式碼，送進 CPU 的部分只留游標附近。
export function shortenContext(segments) {
    segments.prefix = segments.prefix.split('\n').slice(-6).join('\n')
    if (segments.suffix) segments.suffix = segments.suffix.split('\n', 3).join('\n').replace(/\r$/, '')
}

export function callPrefix({ prefix, suffix }) {
    if (/^[ \t]*\(/.test(suffix)) return prefix.match(/\b[a-z_]\w{2,}$/i)?.[0]
}

// 游標後已有參數時，只保留能與 SDK 符號完全對上的函式名稱補全。
export function trimCall(text, prefix, library) {
    const rest = text.match(/^\w+/)?.[0]
    if (rest && library.functions.has(prefix + rest)) return rest
    return text
}
