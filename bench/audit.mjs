import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { cases, report } from './cases.mjs'
import { addContext, buildIndex } from '../tabby/context.mjs'
import { openManuals } from '../tabby/pdf.mjs'

const full = buildIndex()
const library = { ...full, board: full.board.filter(n => n.filepath.startsWith('Library/')) }
const manuals = openManuals()
const modes = { none: {}, lib: { library }, pdf: { manuals }, both: { library, manuals } }
const paths = new Map()
const csv = [['case', 'group', 'target', 'projectLeak', 'library', 'libHasSymbol', 'pdf', 'pdfHasPin']]

for (const t of cases) {
    const lookup = indexes => {
        const request = { language: 'c', segments: { filepath: 'pokemon/' + t.file, prefix: t.prefix, suffix: t.suffix } }
        addContext(request, indexes)
        return request.segments.declarations ?? []
    }
    const leak = lookup({ library: full, manuals }).some(d =>
        d.filepath.startsWith('pokemon/') && d.body.includes(t.symbol))
    for (const [mode, indexes] of Object.entries(modes)) {
        const hits = lookup(indexes)
        paths.set(mode + '/' + t.id, hits.map(d => d.filepath).sort())
        if (mode !== 'both') continue
        const lib = hits.filter(d => d.filepath.startsWith('Library/'))
        const pdf = hits.find(d => d.filepath.startsWith('docs/'))
        const pin = /^PD\d+$/.test(t.answer) ? +new RegExp('\\bG?' + t.answer + '\\b').test(pdf?.body ?? '') : ''
        const name = t.group === 'line' ? t.symbol.match(/^\w+/)[0] : t.symbol
        csv.push([t.id, t.group, t.symbol, +leak, lib.map(d => basename(d.filepath)).join('|'),
            +lib.some(d => d.body.includes(name)), pdf ? basename(pdf.filepath) : '', pin])
    }
}

// 同一個 Qwen 填空格式應收到完全相同的輸入。
const prompts = new Map()
// 重播檢索，核對每次 Tabby 實際使用的來源。
for (const run of Object.keys(report)) {
    const file = 'bench/results/' + run + '.jsonl'
    if (!existsSync(file)) continue
    for (const line of readFileSync(file, 'utf8').trim().split('\n')) {
        const r = JSON.parse(line)
        const key = r.mode + '/' + r.case
        assert.deepEqual(r.sources.sort(), paths.get(key), file + ' ' + r.case)
        if (r.model !== 'dsv2') {
            if (prompts.has(key)) assert.equal(r.promptHash, prompts.get(key), file + ' ' + key)
            prompts.set(key, r.promptHash)
        }
    }
}
writeFileSync('bench/retrieval.csv', csv.map(row => row.map(x => JSON.stringify(x)).join(',')).join('\n') + '\n')
