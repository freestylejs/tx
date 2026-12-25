import { describe, expect, test } from 'vitest'
import { importsOf, packageSources } from './support/package_sources.ts'

/**
 * Architecture boundaries of architecture §5 that a package manifest cannot express:
 * pure packages stay pure, only `@tailwind-x/tailwind` imports Tailwind (I4),
 * the identifier `channel` is banned, and no file exceeds 600 lines.
 */
const sources = packageSources()

const FILE_SYSTEM = /^(?:node:)?(?:fs|fs\/promises|child_process)$/u
const TAILWIND = /^(?:tailwindcss|@tailwindcss\/)/u
const PURE = new Set(['model', 'frontend', 'compiler', 'typegen'])

describe('architecture boundaries (architecture §5)', () => {
    test('pure packages never touch the file system, child processes or Tailwind', () => {
        const violations = sources
            .filter((source) => PURE.has(source.pkg) && !source.test)
            .flatMap((source) =>
                importsOf(source.text)
                    .filter(
                        (spec) => FILE_SYSTEM.test(spec) || TAILWIND.test(spec)
                    )
                    .map((spec) => `${source.file}: ${spec}`)
            )
        expect(violations).toEqual([])
    })

    test('only @tailwind-x/tailwind imports Tailwind or Oxide (I4)', () => {
        const violations = sources
            .filter((source) => source.pkg !== 'tailwind' && !source.test)
            .flatMap((source) =>
                importsOf(source.text)
                    .filter((spec) => TAILWIND.test(spec))
                    .map((spec) => `${source.file}: ${spec}`)
            )
        expect(violations).toEqual([])
    })

    test('package code never imports the test kit; only tests do (architecture §5)', () => {
        const violations = sources
            .filter((source) => !source.test && source.pkg !== 'testkit')
            .flatMap((source) =>
                importsOf(source.text)
                    .filter((spec) => spec.startsWith('@tailwind-x/testkit'))
                    .map((spec) => `${source.file}: ${spec}`)
            )
        expect(violations).toEqual([])
    })

    test('the identifier channel appears nowhere in package code', () => {
        const violations = sources
            .filter(
                (source) => !source.test && /\bchannels?\b/iu.test(source.text)
            )
            .map((source) => source.file)
        expect(violations).toEqual([])
    })

    test('no source file exceeds 600 lines', () => {
        const violations = sources
            .map(
                (source) =>
                    [source.file, source.text.split('\n').length] as const
            )
            .filter(([, lines]) => lines > 601)
            .map(([file, lines]) => `${file}: ${lines}`)
        expect(violations).toEqual([])
    })
})
