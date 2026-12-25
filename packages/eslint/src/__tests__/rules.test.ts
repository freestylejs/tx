/**
 * The three rules through ESLint 9's own `Linter`, over real sources: each reports its frontend codes at the frontend's
 * place (ESLint lines and UTF-16 columns), as `<code>: <message>`; supported forms report nothing; a `.vue` file goes
 * through the frontend's embedded path; a rule reports only the codes it owns.
 */
import { describe, expect, test } from 'vitest'
import plugin, { configs, createPlugin, rules } from '../index.ts'
import type { LintAnalysis } from '../lint_analysis.ts'
import { brief, lint } from './support/lint.ts'

const IMPORT = "import { tx } from '@tailwind-x/core'\n"

describe('the plugin', () => {
    test('exports its three rules and flat recommended config', () => {
        expect(Object.keys(rules).toSorted()).toEqual([
            'module-scope-markers',
            'no-dynamic-access',
            'no-method-extraction',
        ])
        expect(plugin).toMatchObject({ rules, configs })
        const enabled = {
            'tailwind-x/module-scope-markers': 'error',
            'tailwind-x/no-dynamic-access': 'error',
            'tailwind-x/no-method-extraction': 'error',
        }
        expect(Object.keys(configs)).toEqual(['recommended'])
        expect(configs.recommended.rules).toEqual(enabled)
        expect(configs.recommended.plugins?.['tailwind-x']).toBe(plugin)
    })

    test('a rule reports only its own codes, at the range the analysis gives', () => {
        const text = `${IMPORT}const a = 1\nconst b = 2\n`
        const analysis: LintAnalysis = {
            diagnostics: () => [
                { code: 'TX1003', message: 'placed', start: 38, end: 49 },
                {
                    code: 'TX1504',
                    message: 'not a rule code',
                    start: 0,
                    end: 6,
                },
                { code: 'TX1004', message: 'computed', start: 50, end: 61 },
            ],
        }
        const reported = lint('a.js', text, createPlugin(analysis))
        expect(reported).toEqual([
            {
                rule: 'tailwind-x/module-scope-markers',
                line: 2,
                column: 1,
                endLine: 2,
                endColumn: 12,
                message: 'TX1003: placed',
            },
            {
                rule: 'tailwind-x/no-dynamic-access',
                line: 3,
                column: 1,
                endLine: 3,
                endColumn: 12,
                message: 'TX1004: computed',
            },
        ])
    })
})

describe('module-scope-markers (TX1003)', () => {
    test('a declaration inside a function or bound with let is reported where the call starts', () => {
        const text = `${IMPORT}
export function Button() {
    const s = tx.style({ padding: 'p-4' })
    return tx.className(s)
}
export let loose = tx.style({ padding: 'p-2' })
`
        const reported = lint('button.js', text)
        expect(brief(reported)).toEqual([
            'tailwind-x/module-scope-markers TX1003 4:15',
            'tailwind-x/module-scope-markers TX1003 7:20',
        ])
        expect(reported[0]!.message).toMatch(/^TX1003: tx\.style\(\) /u)
    })

    test('columns count UTF-16 code units after Korean text and an emoji', () => {
        const text = `${IMPORT}// 버튼 스타일 🎨
const icon = '🎨'; export function f() { return tx.style({}) }
`
        expect(brief(lint('emoji.js', text))).toEqual([
            'tailwind-x/module-scope-markers TX1003 3:49',
        ])
    })

    test('a .vue file: the script region, at its line in the whole file', () => {
        const text = `<template>
  <div :class="cls" />
</template>
<script setup>
${IMPORT}function make() { return tx.style({ padding: 'p-4' }) }
const cls = tx.className(make())
</script>
`
        expect(brief(lint('Card.vue', text))).toEqual([
            'tailwind-x/module-scope-markers TX1003 6:26',
        ])
    })
})

describe('no-method-extraction (TX1006)', () => {
    test('a method read as a value, tx stored, and tx re-exported', () => {
        const text = `${IMPORT}const style = tx.style
const alias = tx
export { tx }
`
        expect(brief(lint('extract.js', text))).toEqual([
            'tailwind-x/no-method-extraction TX1006 2:15',
            'tailwind-x/no-method-extraction TX1006 3:15',
            'tailwind-x/no-method-extraction TX1006 4:10',
        ])
    })

    test('a default import of the facade', () => {
        expect(
            brief(lint('default.js', "import tx from '@tailwind-x/core'\n"))
        ).toEqual(['tailwind-x/no-method-extraction TX1006 1:8'])
    })
})

describe('no-dynamic-access (TX1004)', () => {
    test('a computed tx member, and a computed sheet name', () => {
        const text = `${IMPORT}const method = 'style'
export const s = tx[method]({ padding: 'p-4' })
const name = 'card'
export const t = tx.create({ [name]: { padding: 'p-4' } })
`
        expect(brief(lint('dynamic.js', text))).toEqual([
            'tailwind-x/no-dynamic-access TX1004 3:18',
            'tailwind-x/no-dynamic-access TX1004 5:31',
        ])
    })
})

describe('supported forms report nothing', () => {
    test('declarations at the top level, outputs anywhere, a condition key, a style spread', () => {
        const text = `${IMPORT}const childSvg = tx.condition('[&>svg]')
const part = tx.style({ cursor: 'cursor-pointer' })
export const s = tx.create({
    card: { ...part, padding: 'p-4', [childSvg]: { opacity: 'opacity-80' } },
})
export const one = tx.style({ display: 'flex' })
export function Card(on) {
    return tx.className(s.card, on && one)
}
export const props = tx.props(one)
`
        expect(lint('card.js', text)).toEqual([])
    })

    test('a tx that is not the facade, and a file that never imports it', () => {
        expect(
            lint(
                'local.js',
                'const tx = { style: () => 1 }\nexport function f() { return tx.style() }\n'
            )
        ).toEqual([])
        expect(
            lint(
                'other.js',
                "import { tx } from 'other-lib'\nexport function f() { return tx.style() }\n"
            )
        ).toEqual([])
    })
})
