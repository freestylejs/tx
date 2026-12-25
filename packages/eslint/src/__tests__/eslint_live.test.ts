/**
 * Live tier: ESLint 9's `ESLint` class over a project on disk, with the recommended flat config (and vue-eslint-parser
 * for `.vue`), as a user runs `eslint .`. Each file's TX diagnostics come back once per rule they belong to, and a clean
 * file reports nothing.
 */
import {
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ESLint } from 'eslint'
import vueParser from 'vue-eslint-parser'
import { afterAll, describe, expect, test } from 'vitest'
import { configs } from '../index.ts'

const IMPORT = "import { tx } from '@tailwind-x/core'\n"
const FILES: Readonly<Record<string, string>> = {
    'src/clean.js': `${IMPORT}export const card = tx.style({ padding: 'p-4' })\nexport const name = tx.className(card)\n`,
    'src/inside.js': `${IMPORT}export function f() {\n    return tx.style({ padding: 'p-4' })\n}\n`,
    'src/extract.js': `${IMPORT}export const style = tx.style\n`,
    'src/dynamic.js': `${IMPORT}const name = 'style'\nexport const s = tx[name]({})\n`,
    'src/Card.vue': `<template><div :class="cls" /></template>\n<script setup>\n${IMPORT}const make = () => tx.style({ padding: 'p-4' })\nconst cls = tx.className(make())\n</script>\n`,
}

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'tx-eslint-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('ESLint 9 over a project', () => {
    test('eslint . reports each TX diagnostic under its rule, and nothing for a clean file', async () => {
        for (const [file, text] of Object.entries(FILES)) {
            mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
            writeFileSync(path.join(root, file), text)
        }
        const eslint = new ESLint({
            cwd: root,
            overrideConfigFile: true,
            overrideConfig: [
                { files: ['**/*.js'], ...configs.recommended },
                {
                    files: ['**/*.vue'],
                    languageOptions: { parser: vueParser },
                    ...configs.recommended,
                },
            ],
        })
        const results = await eslint.lintFiles(['src'])
        const found = Object.fromEntries(
            results.map((result) => [
                path.relative(root, result.filePath),
                result.messages.map(
                    (message) =>
                        `${message.ruleId} ${message.message.slice(0, 6)} ${message.line}:${message.column}`
                ),
            ])
        )
        expect(found).toEqual({
            'src/Card.vue': ['tailwind-x/module-scope-markers TX1003 4:20'],
            'src/clean.js': [],
            'src/dynamic.js': ['tailwind-x/no-dynamic-access TX1004 3:18'],
            'src/extract.js': ['tailwind-x/no-method-extraction TX1006 2:22'],
            'src/inside.js': ['tailwind-x/module-scope-markers TX1003 3:12'],
        })
    }, 60_000)
})
