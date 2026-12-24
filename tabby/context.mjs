import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { win32 } from 'node:path'
import { boardContext } from './nuc140.mjs'

const ctags = process.platform === 'win32' ? '.runtime/ctags/ctags.exe' : '.runtime/ctags/ctags'

export function buildIndex() {
    const files = readdirSync('Library', { recursive: true })
        .filter(file => /\.[ch]$/i.test(file))
        .map(file => 'Library/' + file.replaceAll('\\', '/'))
    const tags = execFileSync(ctags, [
        '--options=NONE', '--output-format=json', '--sort=no', '--language-force=C',
        '--kinds-C=dfpx', '--fields=+ne-P', '-f', '-', '-L', '-'
    ], { input: files.join('\n') + '\n', encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true })

    // Keil 有編入的模組優先，例如 NewLCD 與 LCD。
    const project = readFileSync('pokemon/KEIL/Nu-LB-NUC140.uvproj', 'utf8')
    const active = new Set(Array.from(project.matchAll(/<FilePath>([^<]+)\.c<\/FilePath>/gi),
        match => win32.basename(match[1]).toLowerCase()))
    const symbols = []
    const functions = new Set()
    let current, lines
    for (const row of tags.trim().split('\n')) {
        const { name, path, kind, line, end, file } = JSON.parse(row)
        const header = /\.h$/i.test(path)
        if (!header && (kind !== 'function' || file)) continue
        if (path !== current) {
            current = path
            lines = readFileSync(path, 'utf8').split(/\r?\n/)
        }
        // 只收宣告，略過函式本體、標頭保護與大型巨集。
        let body = lines.slice(line - 1, Math.min(end ?? line, line + 4)).join(' ')
            .replace(/\/\*.*?\*\/|\/\/.*$/g, '').replace(/\s+/g, ' ').trim()
        if (kind === 'function') body = body.split('{')[0].trim() + ';'
        if (!body.includes(name) || body.length > 220 || body.endsWith('\\')) continue
        if (kind === 'macro' && body.endsWith(' ' + name)) continue
        if (kind === 'function' || kind === 'prototype') functions.add(name)
        const module = win32.parse(path).name.toLowerCase()
        const priority = (active.has(module) ? 8 : 0) + (header ? 4 : 0) + (kind === 'macro' ? 0 : 2)
        symbols.push({ name, key: name.toLowerCase(), path, module, body, priority })
    }
    console.log('Indexed', files.length, 'Library files,', symbols.length, 'symbols')
    return { symbols, functions, board: boardContext() }
}

export function addContext(request, { library, manuals }) {
    const { language, segments, debug_options, mode } = request
    if (!segments || !['c', 'cpp'].includes(language) || mode === 'next_edit_suggestion'
        || debug_options?.disable_retrieval_augmented_code_completion) return

    const { prefix, suffix } = segments
    const text = prefix.slice(-320).replace(/^\s*#\s*include.*$/gm, '')
    const nearby = text.split('\n').slice(-4).join('\n') + (suffix ?? '').slice(0, 80).split('\n')[0]
    const declarations = segments.declarations ?? []
    // Tabby 0.32 的片段上限是 768 bytes，依序保留編輯器、Library 和手冊。
    const budget = 768 - declarations.reduce((n, item) => n + Buffer.byteLength(item.body), 0)
    const extra = library ? libraryContext(library, prefix, text, nearby, declarations, Math.min(420, budget)) : []
    const remaining = budget - extra.reduce((n, item) => n + Buffer.byteLength(item.body), 0)
    const pdf = manuals?.search(nearby)
    if (pdf && Buffer.byteLength(pdf.body) <= remaining) extra.push(pdf)
    if (extra.length) segments.declarations = [...declarations, ...extra]
}

function libraryContext(index, prefix, text, nearby, declarations, budget) {
    const fragment = text.match(/[a-z_]\w*$/i)?.[0].toLowerCase() ?? ''
    const words = new Set(nearby.match(/[a-z_]\w*/gi))
    const current = new Set(nearby.split('\n').at(-1).match(/[a-z_]\w*/gi))
    const includes = new Set(Array.from(prefix.matchAll(/#\s*include\s*["<]([^">]+)\.h[">]/gi),
        match => win32.basename(match[1]).toLowerCase()))

    // 游標上的半個名稱優先，其次才是附近的呼叫。
    let hits = []
    for (const symbol of index.symbols) {
        const partial = fragment.length >= 3 && symbol.key.startsWith(fragment)
        if (!partial && !words.has(symbol.name)) continue
        let score = symbol.priority + (partial ? 80 : current.has(symbol.name) ? 40 : 0)
        if (includes.has(symbol.module)) score += 16
        if (symbol.key === fragment) score += 10
        hits.push({ symbol, score, partial })
    }
    hits.sort((a, b) => b.score - a.score)
    if (hits[0]?.partial) {
        // TIMER_ 等前綴可能對應幾十個 API，避免任意取前兩筆。
        hits = hits.filter(hit => hit.score === hits[0].score)
        if (hits.length > 2) hits = []
    }

    const existing = declarations.map(item => item.body).join('\n')
    const groups = new Map()
    const seen = new Set()
    for (const { symbol: { path, name, body } } of hits) {
        if (seen.has(name) || existing.includes(name)) continue
        if (Buffer.byteLength(body) + 1 > budget) continue
        groups.set(path, [...(groups.get(path) ?? []), body])
        budget -= Buffer.byteLength(body) + 1
        seen.add(name)
        if (seen.size === 2) break
    }
    const extra = Array.from(groups, ([filepath, lines]) => ({ filepath, body: lines.join('\n') }))
    for (const line of nearby.split('\n').reverse()) {
        const note = index.board.find(item => item.match.test(line) && Buffer.byteLength(item.body) <= budget)
        if (note) {
            extra.push({ filepath: note.filepath, body: note.body })
            break
        }
    }
    return extra
}
