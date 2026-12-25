/**
 * Request routing (session reference §14): TX owns a request only when it carries a module's own bytes. An embedded
 * frontend's file (`.vue`, `.svelte`, `.astro`, `.mdx`) is a module; its framework's block requests are not.
 */
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
    isPlainCssRequest,
    moduleGraphFileOf,
    requestFileOf,
    sessionFileOf,
    sourceFileOf,
} from '../requests.ts'

describe('sourceFileOf', () => {
    test.each([
        '/p/src/a.ts',
        '/p/src/a.tsx',
        '/p/src/a.mjs',
        '/p/src/App.vue',
        '/p/src/App.svelte',
        '/p/src/Page.astro',
        '/p/src/doc.mdx',
    ])('%s is a module request', (id) => {
        expect(sourceFileOf(id)).toBe(id)
    })

    test.each([
        '/p/src/App.vue?vue&type=template&lang.js',
        '/p/src/App.vue?vue&type=style&index=0&lang.css',
        '/p/src/App.vue?vue&type=script&setup=true&lang.ts',
        '/p/src/App.svelte?svelte&type=style&lang.css',
        '/p/src/Page.astro?astro&type=script&index=0&lang.ts',
        '/p/src/a.ts?raw',
        '\0virtual:App.vue',
        'src/App.vue',
        '/p/src/a.css',
        '/p/src/a.md',
    ])('%s is not', (id) => {
        expect(sourceFileOf(id)).toBe(null)
    })

    test('the file of a block request, and plain CSS', () => {
        expect(
            requestFileOf('/p/src/App.vue?vue&type=style&index=0&lang.css')
        ).toBe('/p/src/App.vue')
        expect(
            isPlainCssRequest('/p/src/App.vue?vue&type=style&index=0&lang.css')
        ).toBe(false)
    })
})

describe('a file as Vite and as the session spell it', () => {
    test('on Windows, a request names the file with /; the session gets the native spelling', () => {
        expect(sourceFileOf('C:/p/src/a.ts', path.win32)).toBe(
            'C:\\p\\src\\a.ts'
        )
        expect(sourceFileOf('C:/p/src/a.ts?raw', path.win32)).toBe(null)
        expect(
            requestFileOf(
                'C:/p/src/App.vue?vue&type=style&index=0&lang.css',
                path.win32
            )
        ).toBe('C:\\p\\src\\App.vue')
        expect(sessionFileOf('C:/p/src/styles.css', path.win32)).toBe(
            'C:\\p\\src\\styles.css'
        )
    })

    test("on Windows, the module graph is asked with Vite's spelling", () => {
        expect(moduleGraphFileOf('C:\\p\\src\\a.ts', path.win32)).toBe(
            'C:/p/src/a.ts'
        )
    })

    test('elsewhere the spellings are one', () => {
        expect(sourceFileOf('/p/src/a.ts', path.posix)).toBe('/p/src/a.ts')
        expect(sessionFileOf('/p/src/a.ts', path.posix)).toBe('/p/src/a.ts')
        expect(moduleGraphFileOf('/p/src/a.ts', path.posix)).toBe('/p/src/a.ts')
    })
})
