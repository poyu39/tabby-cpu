import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const pdftotext = process.platform === 'win32' ? '.runtime/poppler/poppler-26.09.0/Library/bin/pdftotext.exe' : 'pdftotext'

export function openManuals() {
    const db = new DatabaseSync('.runtime/manuals.sqlite')
    db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS pages USING fts5(path UNINDEXED, version UNINDEXED, page UNINDEXED, body)')
    const remove = db.prepare('DELETE FROM pages WHERE path = ?')
    const insert = db.prepare('INSERT INTO pages VALUES (?, ?, ?, ?)')
    const query = db.prepare(`
        SELECT path, page, snippet(pages, 3, '', '', '...', 30) AS excerpt
        FROM pages WHERE pages MATCH ? ORDER BY length(body) < 100, rank LIMIT 1
    `)

    function refresh() {
        const cached = new Map(db.prepare('SELECT DISTINCT path, version FROM pages').all().map(row => [row.path, row.version]))
        const files = readdirSync('docs', { recursive: true }).filter(name => /\.pdf$/i.test(name))
        for (const file of files) {
            const path = 'docs/' + file.replaceAll('\\', '/')
            const { size, mtimeMs } = statSync(path)
            const version = size + '-' + mtimeMs
            const changed = cached.get(path) !== version
            cached.delete(path)
            if (!changed) continue

            // 保留換頁符號，頁碼對應 PDF 閱讀器。
            try {
                const text = execFileSync(pdftotext, ['-layout', '-enc', 'UTF-8', path, '-'],
                    { encoding: 'utf8', windowsHide: true, stdio: 'pipe', maxBuffer: 32 * 1024 * 1024 })
                db.exec('BEGIN')
                remove.run(path)
                for (const [i, page] of text.split('\f').entries()) {
                    const body = page.replace(/^.*NUC130\/NUC140 Technical Reference Manual.*$/gmi, '')
                        .replace(/\s+/g, ' ').trim()
                    if (body) insert.run(path, version, i + 1, body)
                }
                db.exec('COMMIT')
                console.log('Updated', path)
            } catch (error) {
                if (db.isTransaction) db.exec('ROLLBACK')
                console.error('Could not index', path, error.message)
            }
        }
        for (const path of cached.keys()) remove.run(path)
        const { count, books } = db.prepare('SELECT count(*) AS count, count(DISTINCT path) AS books FROM pages').get()
        console.log('Indexed', books, 'PDF files,', count, 'pages')
    }

    function search(nearby) {
        // SDK 位元遮罩先查欄位名，例如 CLK_APBCLK_TMR0_EN_Msk 對應 TMR0_EN。
        const line = nearby.split('\n').at(-1)
        const field = line.match(/\b[A-Z0-9]+_[A-Z0-9]+_([A-Z0-9_]+)_(?:Msk|Pos)\b/)
        let hit = field && query.get('"' + field[1] + '"')
        const timer = line.match(/\bTIMER([0-3])\s*->\s*([A-Z]+)\b/)
        if (!hit && timer) hit = query.get(timer[2] + timer[1])

        const terms = new Set()
        // 避免只靠 TIMER_(TIMER0) 這類未寫完的呼叫猜測手冊章節。
        const code = line.replace(/\b\w+_\s*\([^)]*\)/g, '')
        for (const name of code.match(/\b[A-Za-z]\w+\b/g) ?? []) {
            if (/^P[A-F]\d+$/i.test(name)) terms.add('G' + name)
            if (/^(SysTick|NVIC|GPIO|UART|SPI|I2C|PWM|ADC|WDT|LCD|RTC|USB|TIMER)_\w+/i.test(name)) terms.add(name.split('_')[0])
            if (/^[A-Z][A-Z0-9_]{2,}$/.test(name) && !/^(TRUE|FALSE|NULL|BIT\d+|UINT\d+_MAX)$|_$/.test(name)) terms.add(name)
            if (/^SysTick$/i.test(name)) terms.add(name)
        }
        const comment = nearby.match(/\/\/[^\n]*/g)?.at(-1) ?? ''
        for (const word of comment.match(/\b[a-zA-Z]\w{2,}\b/g) ?? []) {
            if (!/^(the|and|for|from|this|with|that|into|set|get|use|not|are|can)$/i.test(word)) terms.add(word)
        }
        for (const [keyword, term] of Object.entries({ 時脈: 'clock', 中斷: 'interrupt', 計時器: 'timer',
            鮑率: 'baud', 背光: 'LCD', 鍵盤: 'keypad', 七段: 'segment' })) {
            if (comment.includes(keyword)) terms.add(term)
        }
        if (!hit && terms.size) {
            const keywords = [...terms].slice(0, 10).map(term => '"' + term + '"')
            hit = query.get(keywords.join(' AND ')) ?? query.get(keywords.join(' OR '))
        }
        if (hit) return { filepath: hit.path + '#page=' + hit.page, body: hit.excerpt.trim() }
    }

    refresh()
    return { refresh, search }
}
