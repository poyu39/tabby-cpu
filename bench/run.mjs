import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync, appendFileSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'
import { freemem } from 'node:os'
import { createInterface } from 'node:readline'
import { setTimeout as pause } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { cases, extended, models } from './cases.mjs'
import { addContext, buildIndex } from '../tabby/context.mjs'
import { openManuals } from '../tabby/pdf.mjs'

const [device, ...args] = process.argv.slice(2)
const resume = args.includes('--resume')
const ids = args.filter(s => s !== '--resume')
assert.ok(['cpu', 'gpu'].includes(device) && ids.length, 'run.mjs cpu|gpu <model ids>')
const root = resolve('.runtime/bench', device)
mkdirSync(root, { recursive: true })
mkdirSync('bench/results', { recursive: true })
process.env.TABBY_ROOT = root
process.env.TABBY_MODEL_CACHE_ROOT = resolve(root, 'models')
process.env.TABBY_DISABLE_USAGE_COLLECTION = '1'
const windows = process.platform === 'win32'
const tabbyExe = windows ? '.runtime/tabby/tabby_x86_64-windows-msvc-cpu/tabby.exe' : '.runtime/tabby/tabby'
const llamaDir = device === 'gpu' ? '.runtime/llama-cuda' : '.runtime/llama.cpp'
const llamaExe = llamaDir + (windows ? '/llama-server.exe' : '/llama-server')
if (windows && device === 'gpu') {
    const cuda = process.env.CUDA_PATH_V12_4 ?? 'C:/Program Files/NVIDIA GPU Computing Toolkit/CUDA/v12.4'
    process.env.PATH = cuda + '/bin;' + process.env.PATH
}
const library = buildIndex()
const manuals = openManuals()
// 留出整個 pokemon 專案，禁止用原始碼回填同檔或跨檔答案。
library.board = library.board.filter(note => note.filepath.startsWith('Library/'))
const indexes = { none: {}, lib: { library }, pdf: { manuals }, both: { library, manuals } }

const templates = {
    ds13: ['<｜fim▁begin｜>{prefix}<｜fim▁hole｜>{suffix}<｜fim▁end｜>', '<｜end▁of▁sentence｜>', '<｜EOT｜>'],
    sc3: ['<fim_prefix>{prefix}<fim_suffix>{suffix}<fim_middle>', '<|endoftext|>', '<file_sep>'],
    cl7: ['▁<PRE>{prefix}▁<SUF>{suffix}▁<MID>', '</s>', '<EOT>'],
    m2: ['<fim_suffix>{suffix}<fim_prefix>{prefix}<fim_middle>', '<|endoftext|>', '<filename>']
}
templates.dsv2 = templates.ds13
const port = device === 'gpu' ? 18181 : 18081
const llama = 'http://127.0.0.1:' + port
const tabby = 'http://127.0.0.1:' + (port + 1)
const children = new Set()
function stop() {
    for (const child of children) {
        if (!child.pid) continue
        if (windows) {
            if (child.exitCode === null) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {windowsHide:true})
        } else {
            // detached 讓每個服務自成一組，包含 Tabby 的 embedding 子程序。
            try { process.kill(-child.pid, 'SIGKILL') }
            catch (error) { if (error.code !== 'ESRCH') throw error }
        }
    }
    children.clear()
}
process.on('exit', stop)
process.on('SIGINT', () => process.exit(130))
process.on('SIGTERM', () => process.exit(143))
process.on('SIGHUP', () => process.exit(129))

async function start(exe, args, url, log) {
    const fd = openSync(log, 'w')
    const proc = spawn(exe, args, { windowsHide: true, detached: !windows, stdio: ['ignore', fd, fd] })
    closeSync(fd)
    children.add(proc)
    const deadline = Date.now() + 600_000
    while (Date.now() < deadline && proc.exitCode === null && proc.signalCode === null) {
        try {
            const r = await fetch(url, { signal: AbortSignal.timeout(1500) })
            if (r.ok) return proc
        } catch {}
        await pause(250)
    }
    throw Error('Startup failed: ' + log + '\n' + readFileSync(log, 'utf8').slice(-900))
}

async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(180000) })
    if (!r.ok) throw Error(await r.text())
    return r.json()
}

function input(t, mode) {
    const segments = { filepath: 'pokemon/' + t.file, prefix: t.prefix, suffix: t.suffix }
    const body = { language: 'c', temperature: 0, seed: 42, debug_options: { return_prompt: true, return_snippets: true }, segments }
    addContext(body, indexes[mode])
    return body
}

// 每半秒記一筆整張卡的用量，也保留載入前的基準。
function monitor(log, completed) {
    const query = ['-i','0','--query-gpu=memory.used,memory.free,utilization.gpu,temperature.gpu',
        '--format=csv,noheader,nounits']
    const baseline = spawnSync('nvidia-smi', query, { windowsHide: true, encoding: 'utf8' })
    assert.equal(baseline.status, 0, baseline.stderr)
    const [idleMiB, freeMiB] = baseline.stdout.trim().split(',').map(Number)
    const host = () => Math.round(freemem() / 1048576)
    const stats = { idleMiB, freeMiB, hostFreeMiB: host(), samples: 0, peakMiB: 0, minFreeMiB: freeMiB,
        minHostFreeMiB: host(), peakGpuPct: 0, peakTempC: 0 }
    const sampler = spawn('nvidia-smi', [...query, '-lms', '500'], { windowsHide: true, detached: !windows })
    children.add(sampler)
    function record(used, free, util, temp, ram) {
        stats.samples++
        stats.peakMiB = Math.max(stats.peakMiB, used)
        stats.minFreeMiB = Math.min(stats.minFreeMiB, free)
        stats.minHostFreeMiB = Math.min(stats.minHostFreeMiB, ram)
        stats.peakGpuPct = Math.max(stats.peakGpuPct, util)
        stats.peakTempC = Math.max(stats.peakTempC, temp)
    }
    if (completed) {
        for (const line of readFileSync(log + '.csv', 'utf8').trim().split('\n').slice(1)) {
            record(...line.split(',').slice(1).map(Number))
        }
        stats.resumedAfter = completed
        stats.previousSamples = stats.samples
    } else writeFileSync(log + '.csv', 'time,usedMiB,freeMiB,gpuPct,tempC,hostFreeMiB\n')
    let low = 0
    createInterface({ input: sampler.stdout }).on('line', line => {
        const [used, free, util, temp] = line.split(',').map(Number)
        if (!Number.isFinite(free)) return
        const ram = host()
        record(used, free, util, temp, ram)
        appendFileSync(log + '.csv', [Date.now(),used,free,util,temp,ram].join(',') + '\n')
        low = ram < 512 ? low + 1 : 0
        if (low >= 4) {
            console.error('Stopping benchmark: less than 512 MiB host RAM available for 2 s')
            process.exit(2)
        }
    })
    return stats
}

async function run(model) {
    const { id, file } = model
    const tag = id + '-' + device
    const output = 'bench/results/' + tag + '.jsonl'
    const log = root + '/' + tag
    let config = readFileSync('tabby/config.toml', 'utf8').replace(':8081', ':' + port)
        .replace(/^model_name = .*/m, 'model_name = ' + JSON.stringify(id))
    if (templates[id]) {
        const [format, ...stop] = templates[id]
        stop.push(...format.split(/\{prefix\}|\{suffix\}/))
        config = config.replace(/prompt_template = .*/, 'prompt_template = ' + JSON.stringify(format))
            .replace(/additional_stop_words = .*/, 'additional_stop_words = ' + JSON.stringify(stop))
    }
    writeFileSync(root + '/config.toml', config)
    const gpu = device === 'gpu'
    const expand = extended.includes(id)
    const partial = output + '.part'
    const done = resume ? readFileSync(partial, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []
    if (done.length) console.log('Resuming', tag, 'after', done.length, 'completions')
    const stats = expand && gpu ? monitor(log, done.length) : null
    const hybrid = ['dsv2','q30','q32','next'].includes(id)
    // Windows 的 CUDA 可用量比 nvidia-smi 樂觀，預留桌面與運算空間。
    const offload = hybrid ? ['-ngl','auto','--fit','on','-fitt','1792','-fitc','2048'] : ['-ngl','999']
    if (id === 'next') offload.push('--ctx-checkpoints','0')
    const args = ['-m', 'models/' + file, '--alias', id, '--host', '127.0.0.1', '--port', String(port),
        '--no-webui', '-c', '2048', '-np', '1', '-t', '6', '-tb', '8', '--no-cache-prompt', '--cache-ram', '0',
        ...gpu ? ['--device', 'CUDA0', ...offload, ...expand ? ['-lv','4'] : []] : ['--device', 'none']]
    console.log('Starting', tag)
    const launch = performance.now()
    const server = await start(llamaExe, args, llama + '/health', log + '.llama.log')
    if (windows && stats && ['q30','q32','next'].includes(id)) {
        // 載入後只回收這個子程序的快取頁面，避免 GPU 權重在 RAM 多留一份。
        const trim = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
            '-File', 'bench/trim.ps1', String(server.pid)], { windowsHide: true, encoding: 'utf8' })
        assert.equal(trim.status, 0, trim.stderr)
        stats.trimmedMiB = Number(trim.stdout.trim())
        console.log('Released from server working set:', stats.trimmedMiB, 'MiB')
    }
    if (stats) {
        const details = readFileSync(log + '.llama.log','utf8').split(/\r?\n/).filter(s =>
            /offloaded \d+\/|model buffer size|CUDA0.*KV buffer|CUDA0.*compute buffer|n_ctx_slot =/.test(s))
        Object.assign(stats, { loadMs: Math.round(performance.now() - launch), offload, details })
        console.log(tag, details.slice(-6).join('\n'))
    }
    const format = JSON.parse(config.match(/^prompt_template = (.+)$/m)[1])
    for (const token of format.split(/\{prefix\}|\{suffix\}/)) {
        const { tokens } = await post(llama + '/tokenize', { content: token, add_special: false, parse_special: true })
        assert.equal(tokens.length, 1, 'FIM token: ' + token)
    }
    await start(tabbyExe,
        ['serve', '--device', 'cpu', '--host', '127.0.0.1', '--port', String(port + 1), '--no-webserver'], tabby + '/v1/health', log + '.tabby.log')
    const endpoint = tabby + '/v1/completions'
    await post(endpoint, input({file:'warmup.c', prefix:'int twice(int x) { return x * ', suffix:'; }'}, 'none'))
    if (!resume) writeFileSync(partial, '')
    let count = 0
    // 先跑原本的 112 次，再獨立跑行尾題，保留原有順序。
    const batches = [cases.filter(t => t.group !== 'line')]
    if (expand) batches.push(cases.filter(t => t.group === 'line'))
    for (const batch of batches) for (let round = 0; round < 4; round++) {
        for (const [i, t] of batch.entries()) {
            const mode = Object.keys(indexes)[(round + i) % 4]
            if (count < done.length) {
                const prev = done[count++]
                assert.deepEqual([prev.model, prev.device, prev.case, prev.mode], [id, device, t.id, mode])
                continue
            }
            const startTime = performance.now()
            const body = input(t, mode)
            const result = await post(endpoint, body)
            const ms = Math.round(performance.now() - startTime)
            const { prompt, snippets } = result.debug_data
            assert.equal(snippets.length, body.segments.declarations?.length ?? 0)
            assert.ok(snippets.every(s => !s.filepath.startsWith('pokemon/') && prompt.includes(s.filepath)))
            assert.ok(prompt.includes(t.prefix) && prompt.includes(t.suffix))
            const prediction = result.choices[0].text
            const row = { model: id, device, case: t.id, mode, prediction, ms,
                sources: snippets.map(s => s.filepath), promptHash: createHash('sha256').update(prompt).digest('hex') }
            appendFileSync(partial, JSON.stringify(row) + '\n')
            count++
        }
        console.log(tag, count, 'completions')
    }
    if (stats) {
        assert.ok(stats.samples && stats.peakMiB > stats.idleMiB)
        writeFileSync('bench/results/' + tag + '.resources.json', JSON.stringify(stats, null, 2) + '\n')
    }
    renameSync(partial, output)
}

for (const id of ids) {
    const model = models.find(m => m.id === id || m.runId === id)
    assert.ok(model, 'Unknown model: ' + id)
    try { await run({ ...model, id }) }
    finally { stop() }
}
