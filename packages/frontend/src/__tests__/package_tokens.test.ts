/**
 * `tx.packageTokens(pkg, name)`: a call the analysis reads anywhere, with its two string literals; the
 * compiler resolves it against the linked packages. Anything but two non-empty string literals is TX1001.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { analyzeModule, type TxCall } from '../index.ts'

const FACADE = `import { tx } from '@tailwind-x/core'\n`

const analyze = (body: string) =>
    analyzeModule(`${FACADE}${body}`, { fileName: 'app.ts' })

describe('tx.packageTokens()', () => {
    test('is read as a call, declared or inline, with its package and name', () => {
        const analysis =
            analyze(`const ui = tx.packageTokens('@acme/ui', 'src/tokens.ts#uiTokens')
export const theme = tx.createTheme(tx.packageTokens("@acme/ui", 'uiTokens'), { color: { brand: '#fff' } })
export const teal = tx.createThemeOverride(ui, { color: { brand: '#0f8f86' } })
`)
        assert.deepEqual(analysis.diagnostics, [])
        const reads = analysis.calls
            .filter(
                (call): call is TxCall & { method: 'packageTokens' } =>
                    call.method === 'packageTokens'
            )
            .map((call) => [
                call.declaration,
                call.package?.value,
                call.name?.value,
            ])
        assert.deepEqual(reads, [
            ['ui', '@acme/ui', 'src/tokens.ts#uiTokens'],
            [null, '@acme/ui', 'uiTokens'],
        ])
        const theme = analysis.calls.find(
            (call) => call.method === 'createTheme'
        )!
        assert.equal(
            theme.method === 'createTheme' && theme.contract.kind,
            'call'
        )
    })

    test('anything but two non-empty string literals is TX1001', () => {
        for (const args of [
            `'@acme/ui'`,
            `'@acme/ui', name`,
            `'@acme/ui', ''`,
            `'@acme/ui', 'a', 'b'`,
        ]) {
            const analysis = analyze(`const ui = tx.packageTokens(${args})\n`)
            assert.deepEqual(
                analysis.diagnostics.map((diagnostic) => diagnostic.code),
                ['TX1001'],
                args
            )
        }
    })
})
