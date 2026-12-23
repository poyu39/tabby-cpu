import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cases, report as names } from './cases.mjs'

const scores = JSON.parse(readFileSync('bench/scores.json'))
const runs = Object.keys(names).filter(run => scores[run])
const samples = cases.map(t => ({ id: t.id, group: t.group, answer: t.answer,
    line: t.prefix.split('\n').at(-1).trimStart() + '▰' + t.suffix.split('\n')[0] }))
const data = {}
const hardware = {}
const [header, ...rows] = readFileSync('bench/gpu.csv', 'utf8').trim().split(/\r?\n/).map(s => s.split(','))
for (const row of rows) {
    const [run, mode] = row
    if (runs.includes(run) && mode === 'lib') hardware[run] = Object.fromEntries(header.slice(2).map((k,i) => [k, +row[i+2]]))
}
const answers = new Map(cases.map(t => [t.id, t.answer]))
for (const run of runs) {
    data[run] = {}
    const lines = readFileSync('bench/results/' + run + '.jsonl', 'utf8').trim().split('\n')
    for (const line of lines) {
        const r = JSON.parse(line)
        const key = r.mode + '/' + r.case
        const text = r.prediction.replaceAll('\n',' ↵ ')
        const firstLine = r.prediction.trim().split('\n', 1)[0].trimEnd() === answers.get(r.case)
        const score = scores[run][key]
        data[run][key] = [score + Number(firstLine) + Number(score[0]==='1' && r.ms <= 500),
            r.ms, text.slice(0, 90) + (text.length > 90 ? '…' : '')]
    }
}
const json = JSON.stringify({ names, runs, samples, data, hardware }).replaceAll('<', '\\u003c')
const template = readFileSync('bench/chart.html', 'utf8')
mkdirSync('.runtime/bench', { recursive: true })
writeFileSync('.runtime/bench/report.html', template.replace('/*DATA*/null', () => json))
