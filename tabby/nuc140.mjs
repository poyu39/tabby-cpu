import { readFileSync } from 'node:fs'

export function boardContext() {
    const config = 'pokemon/MCU_init.h'
    const main = 'pokemon/main.c'
    const source = 'Library/Nu-LB-NUC140/Source/'
    const macros = readFileSync(config, 'utf8').split(/\r?\n/)
        .filter(line => /^\s*#define\s/.test(line))
        .map(line => line.split('//')[0].trim().replace(/\s+/g, ' '))
    const init = readFileSync(main, 'utf8').match(/^\s*init_\w+\(.*\);/gm) ?? []

    // 板上接線與驅動用途。頻率、腳位巨集與初始化參數取自目前專案。
    const lcd = /lcd|draw_\w*|printf_line|backlight|PD14|液晶|螢幕|背光/i
    const spi = /SPI3|PD(?:8|9|10|11)\b|init_lcd|lcdWrite|PIN_SPI/i
    const seg = /seg_|_seg\b|sevensegment|PC[4-7]\b|PE[0-7]\b|七段/i
    const key = /keypad|scankey|key_flag|is_pressed|GPAB|PA[0-5]\b|鍵盤|按鍵/i
    const timer3 = /(?:TIMER|TMR)3|round_timer|倒數/i
    const clock = /MCU_|CLK_|HXT|HCLK|SYS_Init|時脈/i
    const notes = []
    for (const [match, name] of [[/init_lcd/i, 'init_lcd'], [/init_seg/i, 'init_seg'],
        [/init_keypad/i, 'init_keypad_INT'], [/init_timer3/i, 'init_timer3']]) {
        const call = init.find(line => line.trim().startsWith(name + '('))
        if (call) notes.push({ match, filepath: main, body: call.trim() })
    }
    for (const [match, pattern] of [[spi, /SPI3/], [/(?:TIMER|TMR)0/i, /TMR0/],
        [/(?:TIMER|TMR)1/i, /TMR1/], [clock, /MCU_CLOCK/]]) {
        const body = macros.filter(line => pattern.test(line)).join('\n')
        if (body) notes.push({ match, filepath: config, body })
    }
    return [
        ...notes,
        { match: lcd, filepath: source + 'NewLCD.c',
            body: 'LCD 128x64, SPI3 mode 0, 9 bits. PD14 low = backlight on. Call show_lcd_buffer() after drawing.' },
        { match: seg, filepath: source + 'NewSevenSegment.c',
            body: 'PC4-PC7 digit select, PE0-PE7 segments. init_seg(TRUE, hz) uses TIMER0 for refresh.' },
        { match: key, filepath: source + 'NewScankey.c',
            body: 'PA0-PA2 columns (GPAB IRQ), PA3-PA5 rows. Key repeat uses TIMER1 at 100 Hz when enabled.' },
        { match: timer3, filepath: main,
            body: 'TIMER3: TMR3_IRQHandler updates round_timer.' +
                (macros.includes('#define MCU_INTERFACE_TMR3') ? '' : ' MCU_INTERFACE_TMR3 is not defined in MCU_init.h.') },
    ]
}
