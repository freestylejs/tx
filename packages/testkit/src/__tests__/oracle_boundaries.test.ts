/**
 * What keeps the universe oracle independent, and the completion lists in their place (architecture §5): the oracle imports no
 * package of this workspace and never reads a completion list; production code reads each of Tailwind's completion lists
 * in one file, so nothing else can take a list for the set of classes or variants.
 */
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
    importsOf,
    packageSources,
    type SourceFile,
} from './support/package_sources.ts'

const sources = packageSources()

const ORACLE = 'testkit/src/oracle/'

const oracleFiles = (files: readonly SourceFile[]) =>
    files.filter((source) => source.file.startsWith(ORACLE))

/** Imports of the oracle that are neither Node's nor the oracle's own. */
const foreignImports = (files: readonly SourceFile[]): string[] =>
    oracleFiles(files).flatMap((source) =>
        importsOf(source.text)
            .filter((spec) => {
                if (spec.startsWith('node:')) return false
                return (
                    !spec.startsWith('.') ||
                    !path.posix
                        .join(path.posix.dirname(source.file), spec)
                        .startsWith(ORACLE)
                )
            })
            .map((spec) => `${source.file}: ${spec}`)
    )

const codeOf = (text: string) =>
    text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '')

/** Production files that reach a design system's `method`, called or passed on. */
const readersOf = (files: readonly SourceFile[], method: string): string[] =>
    files
        .filter(
            (source) =>
                !source.test &&
                new RegExp(`\\.\\s*${method}\\b`, 'u').test(codeOf(source.text))
        )
        .map((source) => source.file)

const OWNERS = {
    getClassList: 'tailwind/src/evidence/class_universe.ts',
    getVariants: 'tailwind/src/evidence/state_records.ts',
} as const

const planted = (file: string, text: string): SourceFile[] => [
    ...sources,
    { pkg: file.split('/')[0] ?? '', file, test: false, text },
]

describe('the universe oracle is independent', () => {
    test('it imports no package of the workspace', () => {
        expect(oracleFiles(sources).length).toBeGreaterThan(5)
        expect(foreignImports(sources)).toEqual([])
    })

    test('it never names a completion list', () => {
        expect(
            oracleFiles(sources)
                .filter((source) =>
                    /getClassList|getVariants|getCompletions/u.test(source.text)
                )
                .map((source) => source.file)
        ).toEqual([])
    })

    test('it imports a computed module in two places: the installed Tailwind, and the JavaScript parser', () => {
        expect(
            oracleFiles(sources)
                .filter((source) =>
                    /\bimport\s*\(\s*[^'"\s]/u.test(codeOf(source.text))
                )
                .map((source) => source.file)
                .sort()
        ).toEqual([`${ORACLE}installed.ts`, `${ORACLE}words.ts`])
        expect(
            sources.find((source) => source.file === `${ORACLE}words.ts`)?.text
        ).toContain("const PARSER_MODULE = 'vite'")
    })

    test('control: a workspace import, by name or by path, is a violation', () => {
        const file = `${ORACLE}planted.ts`
        expect(
            foreignImports(
                planted(
                    file,
                    "import { authoringKey } from '@tailwind-x/model'\nimport { tempProject } from '../edge_project.ts'\n"
                )
            )
        ).toEqual([`${file}: @tailwind-x/model`, `${file}: ../edge_project.ts`])
    })
})

describe('a completion list is read in one production file', () => {
    test.each(Object.entries(OWNERS))('%s in %s', (method, owner) => {
        expect(readersOf(sources, method)).toEqual([owner])
    })

    test.each(Object.keys(OWNERS))(
        'control: a second reader of %s is found, however it calls it',
        (method) => {
            const before = readersOf(sources, method)
            for (const call of [
                `ds.${method}()`,
                `ds?.${method}?.()`,
                `Reflect.apply(ds.${method}, ds, [])`,
            ])
                expect(
                    readersOf(
                        planted(
                            'tailwind/src/planted.ts',
                            `export const list = (ds) => ${call}\n`
                        ),
                        method
                    )
                ).toEqual([...before, 'tailwind/src/planted.ts'])
            expect(
                readersOf(
                    planted(
                        'tailwind/src/planted.ts',
                        `/** Like \`ds.${method}()\`. */\nexport const none = 1\n`
                    ),
                    method
                )
            ).toEqual(before)
        }
    )
})
