/**
 * Precompiled JavaScript: emitted paths, the specifiers the session resolved to packaged modules
 * rewritten to their emitted files (UTF-16 spans, quotes kept), the CSS imports first and after a directive prologue, and real
 * oxc-transform type stripping with JSX kept.
 */
import { describe, expect, test } from 'vitest'
import { PrecompiledModuleEmitter } from '../package/precompiled/module_emitter.ts'
import {
    cssPathOf,
    emittedPathOf,
    relativeSpecifier,
} from '../package/precompiled/module_paths.ts'
import {
    moduleRequestsOf,
    rewriteRequests,
} from '../package/precompiled/specifiers.ts'
import { OxcTypeStripper } from '../package/precompiled/type_stripper.ts'

describe('emitted paths', () => {
    test('.ts, .mts and .cts become .js; .tsx becomes .jsx; JavaScript keeps its name', () => {
        expect(
            ['a.ts', 'a.mts', 'a.cts', 'a.tsx', 'a.js', 'a.jsx', 'a.mjs'].map(
                emittedPathOf
            )
        ).toEqual(['a.js', 'a.js', 'a.js', 'a.jsx', 'a.js', 'a.jsx', 'a.mjs'])
        expect(cssPathOf('src/ui/button.tsx')).toBe('src/ui/button.css')
        expect(relativeSpecifier('src/ui/button.jsx', 'foundation.css')).toBe(
            '../../foundation.css'
        )
        expect(relativeSpecifier('src/a.js', 'src/b.js')).toBe('./b.js')
    })
})

describe('module requests', () => {
    const code = `"use client";\nconst é = '"';\nimport { y } from "./y.js";\nexport * from './z';\nexport { q } from "./q";\nconst w = import("./w");\nconst v = import(name);\n`

    test('static imports, re-exports and literal import() in order, with UTF-16 spans', () => {
        const requests = moduleRequestsOf('a.js', code)
        expect(requests.map((request) => request.specifier)).toEqual([
            './y.js',
            './z',
            './q',
            './w',
        ])
        for (const request of requests)
            expect(code.slice(request.start + 1, request.end - 1)).toBe(
                request.specifier
            )
    })

    test('a rewrite keeps the quote and leaves everything else', () => {
        expect(
            rewriteRequests('a.js', code, (specifier) =>
                specifier === './z' ? './z.js' : null
            )
        ).toBe(code.replace("'./z'", "'./z.js'"))
    })
})

describe('the emitter, with oxc-transform', () => {
    const emitter = new PrecompiledModuleEmitter(new OxcTypeStripper())
    const resolved = new Map<string, string | null>([
        ['./theme.js', 'src/theme.ts'],
        ['./styles.js', 'src/styles.ts'],
        ['@tailwind-x/runtime/merge', null],
    ])

    test('types stripped, JSX kept, specifiers rewritten, CSS imports first after the directive', async () => {
        const emitted = await emitter.emit({
            moduleId: 'src/button.tsx',
            code: `'use client'\nimport type { Props } from './theme.js'\nimport { s } from './styles.js'\nimport { merge } from '@tailwind-x/runtime/merge'\nexport const Button = (props: Props) => <button className={merge(s, props.xstyle)}>é</button>\n`,
            appliesClasses: true,
            hasCss: true,
            resolved,
        })
        expect(emitted.path).toBe('src/button.jsx')
        expect(emitted.code).toBe(
            `"use client";\nimport "../foundation.css";\nimport "./button.css";\nimport { s } from "./styles.js";\nimport { merge } from "@tailwind-x/runtime/merge";\nexport const Button = (props) => <button className={merge(s, props.xstyle)}>é</button>;\n`
        )
        expect(emitted.packages).toEqual(['@tailwind-x/runtime/merge'])
    })

    test('a module that applies no classes imports no CSS', async () => {
        const emitted = await emitter.emit({
            moduleId: 'src/theme.ts',
            code: 'export const size: number = 4\n',
            appliesClasses: false,
            hasCss: false,
            resolved: new Map(),
        })
        expect(emitted).toEqual({
            path: 'src/theme.js',
            code: 'export const size = 4;\n',
            packages: [],
        })
    })
})
