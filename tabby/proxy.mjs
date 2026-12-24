import { watch } from 'node:fs'
import { createServer, request } from 'node:http'
import { json } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { addContext, buildIndex } from './context.mjs'
import { callPrefix, isAutomatic, shortenContext, trimCall } from './inline.mjs'
import { boardContext } from './nuc140.mjs'

const index = {}
function watchFiles(dir, pattern, refresh) {
    let timer
    watch(dir, { recursive: true }, (_, file) => {
        if (!file || !pattern.test(file)) return
        clearTimeout(timer)
        timer = setTimeout(() => {
            try {
                refresh()
            } catch (error) {
                console.error('Keeping previous index:', error.message)
            }
        }, 400)
    })
}

if (!process.argv.includes('--no-library')) {
    const rebuild = () => { index.library = buildIndex() }
    rebuild()
    watchFiles('Library', /\.[ch]$/i, rebuild)
    watchFiles('pokemon/KEIL', /^Nu-LB-NUC140\.uvproj$/i, rebuild)
    watchFiles('pokemon', /^(MCU_init\.h|main\.c)$/i, () => { index.library.board = boardContext() })
}
if (!process.argv.includes('--no-pdf')) {
    const { openManuals } = await import('./pdf.mjs')
    index.manuals = openManuals()
    watchFiles('docs', /\.pdf$/i, index.manuals.refresh)
}

// 只有補全需要讀取 JSON，健康檢查和事件直接轉送。
const host = '127.0.0.1'
createServer(async (req, res) => {
    const { method, url, headers } = req
    let data, fragment
    if (method === 'POST' && url.split('?')[0] === '/v1/completions') {
        try {
            const payload = await json(req)
            const automatic = isAutomatic(payload, headers['user-agent'])
            if (automatic) {
                // 快速輸入時，先讓編輯器取消已過期的請求，避免占用唯一的推論槽。
                await delay(150)
                if (res.destroyed) return
            }
            addContext(payload, index)
            if (automatic) {
                shortenContext(payload.segments)
                if (index.library) fragment = callPrefix(payload.segments)
            }
            data = Buffer.from(JSON.stringify(payload))
        } catch (error) {
            if (res.destroyed) return
            console.error(error.message)
            res.writeHead(400).end()
            return
        }
        delete headers['transfer-encoding']
        headers['content-length'] = data.length
    }
    if (res.destroyed) return
    if (fragment) headers['accept-encoding'] = 'identity'
    const upstream = request({ host, port: 8082, method, path: url, headers }, async reply => {
        if (fragment && reply.statusCode === 200 && !reply.headers['content-encoding']
            && reply.headers['content-type']?.startsWith('application/json')) {
            try {
                const result = await json(reply)
                if (res.destroyed) return
                for (const choice of result.choices) choice.text = trimCall(choice.text, fragment, index.library)
                const body = Buffer.from(JSON.stringify(result))
                delete reply.headers['transfer-encoding']
                reply.headers['content-length'] = body.length
                res.writeHead(200, reply.headers).end(body)
            } catch (error) {
                if (!res.destroyed) {
                    console.error(error.message)
                    res.writeHead(502).end()
                }
            }
            return
        }
        res.writeHead(reply.statusCode, reply.headers)
        reply.pipe(res)
        reply.on('error', () => res.destroy())
    })
    upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502)
        res.end()
    })
    // 使用者繼續打字時，讓 Tabby 取消上一個補全。
    res.on('close', () => {
        if (!res.writableFinished) upstream.destroy()
    })
    if (data) upstream.end(data)
    else req.pipe(upstream)
}).listen(8080, host)
