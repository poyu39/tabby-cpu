import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 檔案、行號、游標左側、缺口、右側。左右界都取自原始碼。
const main = 'main.c', game = 'pokemon.c', config = 'MCU_init.h'
const masks = {
    local: [
        [main, 110, 'if (now_skill_index < 0) ', 'now_skill_index', ' = 0;'],
        [main, 127, 'play_anime(', 'target, pokemon', ');'],
        [main, 152, 'show_name(', 'pc', ');'],
        [game, 32, 'defender->hp -= ', 'damage', ';'],
        [game, 60, ' : pokemon->', 'front_bmp', ';'],
        [game, 92, '100 / (', 'max - min', ');'],
    ],
    library: [
        [main, 133, 'draw_bitmap_', 'in_buffer', '(pc->'],
        [main, 135, 'show_l', 'cd_buffer', '();'],
        [main, 176, 'draw_rect', 'angle_in_buffer', '(3,'],
        [main, 205, 'TIMER_Clear', 'IntFlag', '(TIMER3);'],
        [main, 215, 'set_seg_', 'buffer_number', '(round_timer,'],
        [main, 234, 'init_key', 'pad_INT', '(30, 1);'],
        [game, 72, 'CLK_Sys', 'TickDelay', '(500000);'],
        [game, 100, 'draw_pix', 'el_in_buffer', '(x + i,'],
    ],
    pdf: [
        [config, 10, 'PIN_SPI3_SS0_', 'PD8', ''],
        [config, 11, 'PIN_SPI3_SCLK_', 'PD9', ''],
        [config, 12, 'PIN_SPI3_MISO0_', 'PD10', ''],
        [config, 13, 'PIN_SPI3_MOSI0_', 'PD11', ''],
    ],
    both: [
        [main, 90, 'srand(TIMER0->', 'TDR', ');'],
        [main, 222, 'TIMER_Open(TIMER3, ', 'TIMER_PERIODIC_MODE', ', timer_hz);'],
        [main, 224, 'NVIC_EnableIRQ(', 'TMR3_IRQn', ');'],
        [main, 231, '    ', 'PD14', ' = 0;'],
        [main, 237, 'init_lcd(FALSE, ', 'SPI3_CLOCK_FREQUENCY', ', TRUE);'],
        [config, 7, 'MCU_INTERFACE_', 'SPI3', ''],
    ],
    // 第二輪另測行尾補全。保留參數和分號作為答案的一部分。
    line: [
        [main, 115, 'pokemon->', 'now_skill_index = now_skill_index;', ''],
        [main, 153, 'show_', 'hp(pc);', ''],
        [game, 34, 'defender->', 'hp = 0;', ''],
        [main, 223, 'TIMER_En', 'ableInt(TIMER3);', ''],
        [main, 225, 'TIMER_St', 'art(TIMER3);', ''],
        [main, 235, 'init_se', 'g(TRUE, 200);', ''],
        [main, 239, 'clear_lc', 'd_buffer();', ''],
        [game, 108, 'draw_bitmap_', 'in_buffer(bmp, x, y, 32, 32, FG_COLOR);', ''],
    ]
}

export const sources = Object.fromEntries([main, game, config].map(file =>
    [file, readFileSync('pokemon/' + file, 'utf8').replaceAll('\r\n', '\n')]))

export const cases = []
export const models = JSON.parse(readFileSync('bench/models.json'))
// 同一份權重可能測過多次，報告只取指定的 GPU 紀錄。
export const report = Object.fromEntries(models.filter(m => m.report).map(m => [(m.runId ?? m.id) + '-gpu', m.report]))
export const extended = ['q7r', 'q7q8', 'q14', 'dsv2', 'q30', 'q32', 'next']
for (const [group, rows] of Object.entries(masks)) {
    for (const [file, line, left, answer, right] of rows) {
        const lines = sources[file].split('\n')
        const row = lines[line - 1]
        const start = row.indexOf(left + answer + right)
        assert.ok(start >= 0, 'Mask mismatch: ' + file + ':' + line)
        const col = start + left.length
        const before = row.slice(0, col), after = row.slice(col + answer.length)
        if (group === 'line') assert.equal(after, '')
        // 同一腳位表的其餘欄位會直接提示連續編號，整組移除。
        const prev = lines.slice(Math.max(0, (group === 'pdf' ? 10 : line) - 6), group === 'pdf' ? 9 : line - 1)
        const next = group === 'pdf' ? lines.slice(13, 15) : file === config ? [''] : lines.slice(line, line + 1)
        const prefix = [...prev, before].join('\n')
        const suffix = [after, ...next].join('\n')
        const id = file + ':' + line
        const symbol = (before.match(/\w*$/)[0] + answer + after.match(/^\w*/)[0])
        if (group !== 'local') assert.ok(!prefix.includes(symbol) && !suffix.includes(symbol), 'Duplicate: ' + id)
        const item = { id, group, file, line, col, answer, symbol, prefix, suffix }
        cases.push(item)
        // 額外配對實驗，重述周邊名稱，不給腳位。與主試驗分開統計。
        if (group === 'pdf') cases.push({ ...item, id: id + '+lcd', group: 'hint',
            prefix: [...prev, '// LCD', before].join('\n') })
    }
}
