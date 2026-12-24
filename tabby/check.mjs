import assert from 'node:assert/strict'

const library = !process.argv.includes('--no-library')
const pdf = !process.argv.includes('--no-pdf')

async function complete(prefix, suffix) {
    const response = await fetch('http://127.0.0.1:8080/v1/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            language: 'c', temperature: 0, debug_options: { return_prompt: true },
            segments: { filepath: 'pokemon/main.c', prefix, suffix }
        }),
        signal: AbortSignal.timeout(30000)
    })
    if (!response.ok) throw Error(`HTTP ${response.status}: ${await response.text()}`)
    const { choices, debug_data: { prompt } } = await response.json()
    if (!library) assert.doesNotMatch(prompt, /\/\/ Path: (Library|pokemon)\//)
    if (!pdf) assert.doesNotMatch(prompt, /\.pdf#page=/)
    return { text: choices[0].text.trim(), prompt }
}

const start = performance.now()
const timer = await complete(`void init_timer0(uint8_t timer_hz) {
    TIMER_Open(TIMER0, TIMER_PERIODIC_MODE, timer_hz);
    TIMER_EnableInt(TIMER0);
    NVIC_EnableIRQ(TMR0_IRQn);
    TIMER_`, '(TIMER0);\n}')
assert.equal(timer.text, 'Start')
console.log(`Tabby FIM result (${Math.round(performance.now() - start)} ms): ${timer.text}`)

if (library) {
    assert.match(timer.prompt, /TMR0_CLOCK_SOURCE_/)
    const lcd = await complete('#include "NewLCD.h"\n\nvoid draw_icon(uint8_t *icon) {\n    draw_bitmap_',
        '(icon, 0, 0, 32, 32, FG_COLOR);\n}\n')
    assert.match(lcd.prompt, /extern void draw_bitmap_in_buffer\(/)
    assert.equal(lcd.text, 'in_buffer')
    console.log('Library and board context OK: draw_bitmap_in_buffer, TMR0')
}

if (pdf) {
    const { prompt } = await complete('void enable_timer(void) {\n    TIMER0->TCSR |= ', ';\n}\n')
    assert.match(prompt, /NUC140_Technical_Reference_Manual[^\n]*\.pdf#page=316\b/)
    assert.match(prompt, /Timer Control Register/)
    console.log('PDF context OK: TCSR0, page 316')
}
