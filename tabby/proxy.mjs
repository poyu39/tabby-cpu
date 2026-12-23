import { watch } from 'node:fs'
import { createServer, request } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { addContext, buildIndex } from './context.mjs'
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

// 只有補全需要讀取 JSON，健康檢查、事件和回應直接轉送。
const host = '127.0.0.1'
createServer(async (req, res) => {
    const { method, url, headers } = req
    let data
    if ((index.library || index.manuals) && method === 'POST' && url.split('?')[0] === '/v1/completions') {
        try {
            const payload = JSON.parse(await buffer(req))
            addContext(payload, index)
            data = Buffer.from(JSON.stringify(payload))
        } catch (error) {
            console.error(error.message)
            res.writeHead(400).end()
            return
        }
        delete headers['transfer-encoding']
        headers['content-length'] = data.length
    }
    if (res.destroyed) return
    const upstream = request({ host, port: 8082, method, path: url, headers }, reply => {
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
