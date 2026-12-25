import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parse } from 'postcss'
import { edgePackage, linkPackage, type Edge } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const USED = [
    'border-2',
    'font-semibold',
    'important-font',
    'dark:shadow-none',
    'p-4',
] as const
const FALLBACKS = ['bg-red-500/50', 'ring-black/5'] as const
const CANDIDATES = [...USED, ...FALLBACKS, 'nope-x'] as const

interface Declaration {
    readonly property: string
    readonly value: string
    readonly important: boolean
}

function declarations(css: string): Declaration[] {
    const found: Declaration[] = []
    parse(css).walkDecls((declaration) => {
        found.push({
            property: declaration.prop,
            value: declaration.value,
            important: declaration.important === true,
        })
    })
    return found
}

function builtDeclarations(sheet: string, candidate: string): Declaration[] {
    // Keep declarations from every matching rule; repeated declarations are significant.
    const found: Declaration[] = []
    const selector = candidate.replace(
        /[^a-zA-Z0-9_-]/gu,
        (character) => `\\${character}`
    )
    parse(sheet).walkRules((rule) => {
        if (!rule.selector.includes(`.${selector}`)) return
        rule.walkDecls((declaration) => {
            found.push({
                property: declaration.prop,
                value: declaration.value,
                important: declaration.important === true,
            })
        })
    })
    return found
}

function sameDeclaration(left: Declaration, right: Declaration): boolean {
    return (
        left.property === right.property &&
        left.value === right.value &&
        left.important === right.important
    )
}

function assertAccountsForBuilt(
    css: readonly Declaration[],
    omitted: readonly Declaration[],
    built: readonly Declaration[],
    candidate: string
): void {
    let cssIndex = 0
    let omittedIndex = 0
    for (const declaration of built) {
        const retained = css[cssIndex]
        if (retained !== undefined && sameDeclaration(retained, declaration)) {
            cssIndex += 1
            continue
        }
        const excluded = omitted[omittedIndex]
        if (excluded !== undefined && sameDeclaration(excluded, declaration)) {
            omittedIndex += 1
            continue
        }
        assert.fail(
            `${candidate}: built declaration is unaccounted for or out of order: ${JSON.stringify(declaration)}`
        )
    }
    assert.equal(
        cssIndex,
        css.length,
        `${candidate}: classification has extra or out-of-order CSS declarations`
    )
    assert.equal(
        omittedIndex,
        omitted.length,
        `${candidate}: omission list has extra or out-of-order declarations`
    )
}

for (const edge of EDGES)
    describe(`candidate declaration provenance on Tailwind ${edge}`, () => {
        test(
            'classify accounts for every built declaration and exposes each exclusion',
            // architecture §7: each edge starts a cold session and builds its committed knowledge state.
            { timeout: 180_000 },
            async () => {
                const root = fs.mkdtempSync(
                    path.join(os.tmpdir(), `tx-${edge}-`)
                )
                try {
                    fs.writeFileSync(
                        path.join(root, 'tx.config.ts'),
                        "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n"
                    )
                    fs.writeFileSync(
                        path.join(root, 'app.css'),
                        '@import "tailwindcss";\n@utility important-font {\n  --tw-font-weight: var(--font-weight-semibold) !important;\n  font-weight: var(--font-weight-semibold) !important;\n}\n'
                    )
                    fs.writeFileSync(
                        path.join(root, 'app.ts'),
                        `export const classes = '${[...USED, ...FALLBACKS].join(' ')}'\n`
                    )
                    for (const name of ['tailwindcss', '@tailwindcss/oxide'])
                        linkPackage(root, name, edgePackage(edge, name))
                    const session = createDevelopmentBuildSession({
                        rootDirectory: root,
                        config: { kind: 'file', file: 'tx.config.ts' },
                    })
                    try {
                        await session.start()
                        const sheet = session.css('app')
                        const answer = await session.candidates('app', {
                            kinds: ['classify'],
                            candidates: CANDIDATES,
                        })
                        const byCandidate = new Map(
                            answer.results.classify.map(
                                (result) => [result.candidate, result] as const
                            )
                        )
                        const border = byCandidate.get('border-2')
                        const font = byCandidate.get('font-semibold')
                        const importantFont = byCandidate.get('important-font')
                        const padding = byCandidate.get('p-4')
                        const missing = byCandidate.get('nope-x')
                        assert.ok(border)
                        assert.ok(font)
                        assert.ok(importantFont)
                        assert.ok(padding)
                        assert.ok(missing)
                        const isolated = await session.candidates('app', {
                            kinds: ['classify'],
                            candidates: ['border-2'],
                        })
                        assert.deepEqual(isolated.results.classify[0], border)

                        assert.match(border.css ?? '', /border-width: 2px;/u)
                        assert.doesNotMatch(border.css ?? '', /border-style:/u)
                        assert.deepEqual(border.omitted, [
                            {
                                property: 'border-style',
                                value: 'var(--tw-border-style)',
                                important: false,
                                reason: 'certified-default',
                            },
                        ])
                        assert.match(
                            font.css ?? '',
                            /font-weight: var\(--font-weight-semibold\);/u
                        )
                        assert.doesNotMatch(
                            font.css ?? '',
                            /--tw-font-weight:/u
                        )
                        assert.deepEqual(font.omitted, [
                            {
                                property: '--tw-font-weight',
                                value: 'var(--font-weight-semibold)',
                                important: false,
                                reason: 'unread-custom-property',
                            },
                        ])
                        assert.match(
                            importantFont.css ?? '',
                            /font-weight: var\(--font-weight-semibold\) !important;/u
                        )
                        assert.deepEqual(importantFont.omitted, [
                            {
                                property: '--tw-font-weight',
                                value: 'var(--font-weight-semibold)',
                                important: true,
                                reason: 'unread-custom-property',
                            },
                        ])
                        assert.deepEqual(padding.omitted, [])
                        assert.equal(missing.css, null)
                        assert.deepEqual(missing.omitted, [])

                        for (const classification of [
                            border,
                            font,
                            importantFont,
                            padding,
                            missing,
                        ]) {
                            assert.ok(Object.isFrozen(classification.omitted))
                            for (const omitted of classification.omitted) {
                                assert.ok(Object.isFrozen(omitted))
                                assert.equal(
                                    Object.getPrototypeOf(omitted),
                                    Object.prototype
                                )
                            }
                        }

                        for (const candidate of USED) {
                            const classification = byCandidate.get(candidate)
                            assert.ok(classification, candidate)
                            const built = builtDeclarations(sheet, candidate)
                            const css = declarations(classification.css ?? '')
                            const omitted = classification.omitted
                            assert.ok(
                                built.length > 0,
                                `${candidate}: built utility rule exists`
                            )
                            assertAccountsForBuilt(
                                css,
                                omitted,
                                built,
                                candidate
                            )
                        }

                        for (const candidate of FALLBACKS) {
                            const classification = byCandidate.get(candidate)
                            assert.ok(classification, candidate)
                            assert.deepEqual(classification.omitted, [])
                            const css = classification.css ?? ''
                            assert.match(css, /color-mix\(in oklab/u)
                            assert.doesNotMatch(css, /color-mix\(in srgb/u)
                            const built = builtDeclarations(sheet, candidate)
                            const fallbacks = built.filter((declaration) =>
                                declaration.value.includes('color-mix(in srgb')
                            )
                            const fallback = built.findIndex((declaration) =>
                                declaration.value.includes('color-mix(in srgb')
                            )
                            const refinement = built.findIndex((declaration) =>
                                declaration.value.includes('color-mix(in oklab')
                            )
                            assert.equal(
                                fallbacks.length,
                                edge === '4.3.5' ? 1 : 0,
                                `${edge}: ${candidate} built-sheet fallback count`
                            )
                            assert.ok(
                                refinement >= 0,
                                `${candidate}: built refinement exists`
                            )
                            if (fallback >= 0)
                                assert.ok(
                                    refinement > fallback,
                                    `${candidate}: the supports refinement follows its fallback`
                                )

                            // The 4.3.5 serializer adds an unconditional fallback after compileAstNodes has
                            // produced the knowledge AST. It is emitted CSS, not a declaration knowledge read
                            // and omitted; `rules` returns it as printed
                            // without changing classify's provenance contract.
                            const knowledgeBuilt = built.filter(
                                (declaration) =>
                                    !declaration.value.includes(
                                        'color-mix(in srgb'
                                    )
                            )
                            assertAccountsForBuilt(
                                declarations(css),
                                classification.omitted,
                                knowledgeBuilt,
                                candidate
                            )
                            assert.equal(
                                declarations(css).some((declaration) =>
                                    declaration.value.includes(
                                        'color-mix(in srgb'
                                    )
                                ),
                                false,
                                `${candidate}: knowledge CSS does not contain the serializer-only fallback`
                            )
                        }
                    } finally {
                        await session.dispose()
                    }
                } finally {
                    fs.rmSync(root, { recursive: true, force: true })
                }
            }
        )
    })
