/**
 * Live tier, compiler ⇔ types (I8) on both Tailwind edges: the form modules of `support/forms` in a project, the
 * real session (both children) prepares its `.tx/` types and builds it. Every accepted module compiles clean and
 * type-checks; each rejection module gets exactly its code from the compiler, on the line its `@ts-expect-error`
 * marks (or the line the case names), and TypeScript uses that directive. A `buildOnly` rejection has no directive:
 * the compiler rejects it and the types accept it, for the reason the case gives. An `onlyOn` rejection is clean on
 * the other edges. A `pending` rejection compiles clean until the compiler makes it. A `columnAt` case also checks
 * the diagnostic's column.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import type { TxDiagnostic } from '@tailwind-x/model'
import {
    FORMS,
    formFiles,
    reportedColumn,
    reportedLine,
} from './support/forms/index.ts'
import { typeCheck } from './support/type_check.ts'

// Loaded by path, so this package's type check stays inside its sources (as record_fixtures.test.ts does).
const TESTKIT = '../../../testkit/src/index.ts'
const SESSION = '../../../session/src/session.ts'

interface LiveSession {
    prepare(): Promise<unknown>
    build(): Promise<{ readonly diagnostics: readonly TxDiagnostic[] }>
    dispose(): Promise<void>
}

const EDGES = ['4.0.0', '4.3.5'] as const

/** The project's generated `.tx/` files, as typegen files. */
function preparedFiles(root: string) {
    const directory = path.join(root, '.tx')
    return readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
            const file = path.join(entry.parentPath, entry.name)
            return {
                path: path.relative(root, file),
                content: readFileSync(file, 'utf8'),
            }
        })
}

for (const edge of EDGES)
    describe(`compiler ⇔ types on Tailwind ${edge}`, () => {
        for (const [name, cases] of Object.entries(FORMS))
            test(`${name}: the compiler and the prepared types accept and reject the same writes`, async () => {
                const { edgeProject } = (await import(TESTKIT)) as {
                    edgeProject(
                        edge: string,
                        files: Record<string, string>
                    ): string
                }
                const { Session } = (await import(SESSION)) as {
                    Session: {
                        start(options: {
                            root: string
                            css: 'served'
                        }): Promise<LiveSession>
                    }
                }
                const forms = formFiles(cases)
                const root = edgeProject(edge, {
                    'tx.config.ts':
                        "export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n",
                    'src/app.css': '@import "tailwindcss";\n',
                    ...forms,
                })
                const session = await Session.start({
                    root,
                    css: 'served',
                })
                let diagnostics: readonly TxDiagnostic[]
                try {
                    await session.prepare()
                    diagnostics = (await session.build()).diagnostics
                } finally {
                    await session.dispose()
                }
                const relative = (file: string) =>
                    path.isAbsolute(file) ? path.relative(root, file) : file
                const found = diagnostics.map(
                    (diagnostic) =>
                        `${relative(diagnostic.location?.file ?? '?')}:${diagnostic.location?.line ?? '?'} ${diagnostic.code}`
                )
                const expected = cases.rejected
                    .filter(
                        (rejected) =>
                            rejected.pending === undefined &&
                            (rejected.onlyOn === undefined ||
                                rejected.onlyOn.includes(edge))
                    )
                    .flatMap((rejected) =>
                        rejected.codes.map(
                            (code) =>
                                `${rejected.file}:${reportedLine(rejected)} ${code}`
                        )
                    )
                expect(found.toSorted()).toEqual(expected.toSorted())
                // Where the range matters, the diagnostic starts at the text the case names.
                for (const rejected of cases.rejected) {
                    const column = reportedColumn(rejected)
                    if (column === undefined || rejected.pending !== undefined)
                        continue
                    const at = diagnostics
                        .filter(
                            (diagnostic) =>
                                relative(diagnostic.location?.file ?? '?') ===
                                rejected.file
                        )
                        .map(
                            (diagnostic) =>
                                `${diagnostic.code}@${diagnostic.location?.line}:${diagnostic.location?.column}`
                        )
                    expect(at).toEqual(
                        rejected.codes.map(
                            (code) =>
                                `${code}@${reportedLine(rejected)}:${column}`
                        )
                    )
                }
                expect(
                    typeCheck(preparedFiles(root), forms).diagnostics
                ).toEqual([])
            }, 240_000)
    })
