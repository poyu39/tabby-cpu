import assert from 'node:assert/strict'
import test from 'node:test'
import { callPrefix, isAutomatic, shortenContext, trimCall } from './inline.mjs'

test('只縮短 Tabby Agent 的 C/C++ 自動補全', () => {
    const userAgent = 'Node.js/v24 tabby-agent/1.9.0-dev'
    const request = { language: 'c', segments: { prefix: 'CLK_Sys', suffix: '(50000)' } }
    assert.ok(isAutomatic(request, userAgent))
    assert.ok(isAutomatic({ ...request, language: 'cpp' }, userAgent))
    assert.ok(!isAutomatic(request, 'curl'))
    for (const other of [{ language: 'python' }, { temperature: 0.8 }, { debug_options: { return_prompt: true } },
        { mode: 'next_edit_suggestion' }]) {
        assert.ok(!isAutomatic({ ...request, ...other }, userAgent))
    }
})

test('保留游標附近的程式碼、換行格式和已檢索的宣告', () => {
    for (const newline of ['\n', '\r\n']) {
        const declarations = [{ filepath: 'clk.h', body: 'void CLK_SysTickDelay(uint32_t us);' }]
        const segments = {
            prefix: ['0', '1', '2', '3', '4', '5', 'CLK_Sys'].join(newline),
            suffix: ['(50000)', '', '// next', 'void f()'].join(newline), declarations
        }
        shortenContext(segments)
        assert.equal(segments.prefix, ['1', '2', '3', '4', '5', 'CLK_Sys'].join(newline))
        assert.equal(segments.suffix, ['(50000)', '', '// next'].join(newline))
        assert.equal(segments.declarations, declarations)
    }
})

test('只截取已知 SDK 呼叫的名稱，保留使用者的參數', () => {
    const library = { functions: new Set(['CLK_SysTickDelay']) }
    const prefix = callPrefix({ prefix: '    CLK_Sys', suffix: '(50000)' })
    assert.equal(prefix, 'CLK_Sys')
    assert.equal(trimCall('TickDelay(1000000);\n    // 1秒', prefix, library), 'TickDelay')
    assert.equal(trimCall('TickDelay = CLK_SysTickDelay', prefix, library), 'TickDelay')
    assert.equal(trimCall('Unknown(42);', prefix, library), 'Unknown(42);')
    assert.equal(trimCall('TickDelay', prefix, library), 'TickDelay')
    assert.equal(callPrefix({ prefix: 'CLK_Sys', suffix: '\n(50000)' }), undefined)
    assert.equal(callPrefix({ prefix: 'CLK_Sys', suffix: '' }), undefined)
})
