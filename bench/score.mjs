import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { cases, sources, report } from './cases.mjs'

const modes = ['none', 'lib', 'pdf', 'both']
const byId = new Map(cases.map(t => [t.id, t]))
const dir = 'bench/results/'
const compiler = process.env.ARMCLANG ?? process.env.LOCALAPPDATA + '/Keil_v5/ARM/ARMCLANG/bin/armclang.exe'
const syntax = existsSync(compiler)
const checks = new Map()

// 在記憶體中還原整個 C 檔。未被使用的錯誤巨集也可能編譯通過，故排除 .h。
function check(t, prediction) {
    if (!syntax || !t.file.endsWith('.c')) return null
    const lines = sources[t.file].split('\n')
    const row = lines[t.line - 1]
    lines[t.line - 1] = row.slice(0, t.col) + prediction + row.slice(t.col + t.answer.length)
    const input = lines.join('\n')
    if (!checks.has(input)) {
        const run = spawnSync(compiler, [
            '--target=arm-arm-none-eabi', '-mcpu=cortex-m0', '-std=c99', '-DDEBUG_ENABLE_SEMIHOST',
            '-Wno-nonportable-include-path', '-Werror=implicit-function-declaration', '-ferror-limit=1',
            '-ILibrary/CMSIS/Include', '-ILibrary/StdDriver/inc', '-ILibrary/Device/Nuvoton/NUC100Series/Include',
            '-ILibrary/Nu-LB-NUC140/Include', '-Ipokemon', '-ILibrary', '-fsyntax-only', '-x', 'c', '-'
        ], { input, windowsHide: true, encoding: 'utf8', timeout: 20000 })
        if (run.error) throw run.error
        if (input === sources[t.file]) assert.equal(run.status, 0, run.stderr)
        checks.set(input, run.status === 0)
    }
    return checks.get(input)
}
if (syntax) {
    for (const t of cases.filter(t => t.file.endsWith('.c'))) check(t, t.answer)
}

const summary = []
const pairs = [['run', 'from', 'to', 'gain', 'loss', 'net', 'gainedCases', 'lostCases']]
const scores = {}
const rows = []
for (const run of Object.keys(report)) {
    const file = run + '.jsonl'
    if (!existsSync(dir + file)) continue
    const results = readFileSync(dir + file, 'utf8').trim().split('\n').map(JSON.parse)
    assert.equal(results.length, cases.length * modes.length)
    const keys = new Set()
    const predictions = new Map()
    scores[run] = {}
    for (const r of results) {
        const t = byId.get(r.case)
        assert.ok(t)
        const key = r.mode + '/' + t.id
        assert.ok(!keys.has(key) && modes.includes(r.mode) && run === r.model + '-' + r.device)
        keys.add(key)
        for (const path of r.sources) {
            assert.ok(path.startsWith('docs/') ? ['pdf','both'].includes(r.mode)
                : path.startsWith('Library/') && ['lib','both'].includes(r.mode))
        }
        const text = r.prediction.trim()
        const em = text === t.answer
        const firstLine = text.split('\n', 1)[0].trimEnd() === t.answer
        const first = /^\w+$/.test(t.answer) ? text.match(/^\w+/)?.[0] === t.answer : null
        const ok = check(t, r.prediction)
        if (predictions.has(r.promptHash) && predictions.get(r.promptHash) !== text) {
            console.warn('Different outputs for identical prompt:', run, key)
        }
        predictions.set(r.promptHash, text)
        scores[run][key] = { em, first, ok }
        rows.push({ ...r, run, group: t.group, em, first, firstLine, ok })
    }
    // 每次只開一種索引，分開記錄被改對和改錯的題目。
    for (const [from, to] of [['none','lib'], ['pdf','both'], ['none','pdf'], ['lib','both']]) {
        const gained = [], lost = []
        for (const t of cases) {
            if (t.group === 'hint' || t.group === 'line') continue
            const a = scores[run][from + '/' + t.id].em
            const b = scores[run][to + '/' + t.id].em
            if (a !== b) (b ? gained : lost).push(t.id)
        }
        pairs.push([run, from, to, gained.length, lost.length, gained.length - lost.length,
            gained.join('|'), lost.join('|')])
    }
    const groups = ['main', 'local', 'library', 'pdf', 'both', 'hint', 'line']
    for (const group of groups) {
        for (const mode of modes) {
            const part = rows.filter(r => r.run === run && r.mode === mode &&
                (group === 'main' ? !['hint','line'].includes(r.group) : r.group === group))
            const base = r => scores[run]['none/' + r.case].em
            const ms = part.map(r => r.ms).sort((a,b) => a-b)
            const n = part.length
            const count = fn => part.filter(fn).length
            summary.push({ run, group, mode, n, exact: count(r => r.em),
                wins: count(r => r.em && !base(r)), losses: count(r => !r.em && base(r)),
                first: count(r => r.first), identifiers: count(r => r.first !== null),
                firstLine: count(r => r.firstLine),
                syntax: count(r => r.ok), compiled: count(r => r.ok !== null),
                libHits: count(r => r.sources.some(s => s.startsWith('Library/'))),
                pdfHits: count(r => r.sources.some(s => s.startsWith('docs/'))),
                exact500ms: count(r => r.em && r.ms <= 500), exact1s: count(r => r.em && r.ms <= 1000),
                medianMs: (ms[Math.floor((n-1)/2)] + ms[Math.floor(n/2)]) / 2, p95Ms: ms[Math.ceil(.95*n)-1] })
        }
    }
}
assert.ok(summary.length, 'No completed GPU runs for this report')
const csv = [Object.keys(summary[0]), ...summary.map(Object.values)].map(r => r.join(',')).join('\n')
writeFileSync('bench/summary.csv', csv + '\n')
writeFileSync('bench/pairs.csv', pairs.map(r => r.join(',')).join('\n') + '\n')

// 固定索引設定，以同輪 7B 為對照。
const gpu = [['run','mode','exact','vs7Gain','vs7Loss','exact500ms','medianMs','p95Ms','lineExact','lineFirst',
    'idleMiB','peakMiB','minFreeMiB','minHostFreeMiB','peakTempC','cudaModelMiB','hostModelMiB']]
for (const run of Object.keys(scores)) {
    const stats = JSON.parse(readFileSync(dir + run + '.resources.json'))
    const modelBuffer = name => stats.details.filter(s => s.includes(name) && s.includes('model buffer size'))
        .reduce((sum,s) => sum + Number(s.match(/=\s*([\d.]+) MiB/)[1]), 0).toFixed(2)
    const results = summary.filter(r => r.run === run)
    for (const m of results.filter(r => r.group === 'main')) {
        const line = results.find(r => r.group === 'line' && r.mode === m.mode)
        const main = rows.filter(r => r.run === run && r.mode === m.mode && !['hint','line'].includes(r.group))
        const base = r => scores['q7r-gpu'][r.mode + '/' + r.case].em
        const gain = scores['q7r-gpu'] ? main.filter(r => r.em && !base(r)).length : ''
        const loss = scores['q7r-gpu'] ? main.filter(r => !r.em && base(r)).length : ''
        gpu.push([run,m.mode,m.exact,gain,loss,m.exact500ms,m.medianMs,m.p95Ms,line.exact,line.firstLine,
            stats.idleMiB,stats.peakMiB,stats.minFreeMiB,stats.minHostFreeMiB,stats.peakTempC,modelBuffer('CUDA0'),modelBuffer('CPU')])
    }
}
if (gpu.length > 1) writeFileSync('bench/gpu.csv', gpu.map(r => r.join(',')).join('\n') + '\n')
writeFileSync('bench/scores.json', JSON.stringify(scores, (key, val) =>
    val?.em !== undefined ? [val.em, val.first, val.ok].map(x => x === null ? '-' : +x).join('') : val, 2) + '\n')
console.table(summary.filter(r => r.group === 'main'))
