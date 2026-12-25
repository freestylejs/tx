/**
 * Type-checks a program against the `@tailwind-x/core` facade sources and generated `.tx/` declarations: a temporary project
 * holding the generated files and the case files, checked by TypeScript. Returns every diagnostic as text, so a test
 * expects `[]`; a case that must fail carries `// @ts-expect-error`, which TypeScript itself enforces.
 *
 * The default checker is TS 6.0.2's API. The I8 legs check the same projects with TS 5.0.4 and 5.9.3 (their
 * APIs) and with tsgo 7.0.2 (its `tsc`, which has no API for this).
 */
import { execFileSync } from 'node:child_process'
import {
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import type { TypegenFile } from '../../index.ts'

export const FACADE = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../core/src/index.ts'
)

/** The `paths` of a facade given by its root module: `@tailwind-x/core`, and the `/internal` its generated files name. */
export const facadePaths = (root: string): Record<string, string[]> => ({
    '@tailwind-x/core': [root],
    '@tailwind-x/core/internal': [
        path.join(
            path.dirname(root),
            path.basename(root).replace('index', 'internal')
        ),
    ],
})

export interface CheckedProgram {
    readonly diagnostics: readonly string[]
}

/** A TypeScript's JS API, as far as a check uses it (TS 5.x and 6.x share it). */
export type TypeScriptApi = typeof ts

/** One TypeScript a project is checked with. */
export interface Checker {
    readonly name: string
    /** Every diagnostic of the program of `roots`, `<file relative to root>:<line>: <message>`. */
    check(root: string, roots: readonly string[]): readonly string[]
}

/** The compiler options of every check: strict, bundler resolution, the facade by source. */
export function checkOptions(exact = false) {
    return {
        strict: true,
        exactOptionalPropertyTypes: exact,
        noEmit: true,
        skipLibCheck: true,
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        allowImportingTsExtensions: true,
        customConditions: ['@tailwind-x/source'],
        types: [] as string[],
        paths: facadePaths(FACADE),
    }
}

let declarations: string | null = null

/**
 * The facade as a project installs it: its declarations, emitted once per process by TS 6.0.2 from the sources. The
 * editor gate measures against them, as an application's checker reads `@tailwind-x/core`'s published `.d.ts` and never
 * checks the facade's own implementation.
 */
export function facadeDeclarations(): string {
    if (declarations !== null) return declarations
    const out = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'tx-facade-')))
    const { options } = ts.convertCompilerOptionsFromJson(
        {
            ...checkOptions(),
            noEmit: false,
            declaration: true,
            emitDeclarationOnly: true,
            outDir: out,
            rootDir: path.dirname(FACADE),
            paths: {},
        },
        out
    )
    const emitted = ts
        .createProgram(Object.values(facadePaths(FACADE)).flat(), options)
        .emit()
    if (emitted.emitSkipped)
        throw new Error('the facade declarations were not emitted')
    declarations = path.join(out, 'index.d.ts')
    return declarations
}

/** A checker over a TypeScript JS API (`createProgram`, `getPreEmitDiagnostics`). */
export function apiChecker(name: string, api: TypeScriptApi): Checker {
    return {
        name,
        check(root, roots) {
            const { options, errors } = api.convertCompilerOptionsFromJson(
                checkOptions(),
                root
            )
            if (errors.length > 0)
                return errors.map((error) =>
                    api.flattenDiagnosticMessageText(error.messageText, '\n')
                )
            const program = api.createProgram([...roots], options)
            return api.getPreEmitDiagnostics(program).map((diagnostic) => {
                const message = api.flattenDiagnosticMessageText(
                    diagnostic.messageText,
                    '\n'
                )
                if (!diagnostic.file || diagnostic.start === undefined)
                    return message
                const { line } = diagnostic.file.getLineAndCharacterOfPosition(
                    diagnostic.start
                )
                return `${path.relative(root, diagnostic.file.fileName)}:${line + 1}: ${message}`
            })
        },
    }
}

export const TS6 = apiChecker('TypeScript 6.0.2', ts)

const require = createRequire(import.meta.url)

/** tsgo's `tsc` (the workspace's `typescript` 7.0.2). */
export function tsgoBinary(): string {
    const manifest = require.resolve('typescript/package.json')
    return path.join(path.dirname(manifest), 'bin', 'tsc')
}

/** tsgo through its `tsc`, over a `tsconfig.json` holding `checkOptions` and the roots. */
export function tsgoChecker(extraArgs: readonly string[] = []): Checker {
    return {
        name: 'tsgo 7.0.2',
        check(root, roots) {
            writeFileSync(
                path.join(root, 'tsconfig.json'),
                JSON.stringify({
                    compilerOptions: checkOptions(),
                    files: roots.map((file) => path.relative(root, file)),
                })
            )
            let output: string
            try {
                output = execFileSync(
                    process.execPath,
                    [
                        tsgoBinary(),
                        '-p',
                        'tsconfig.json',
                        '--pretty',
                        'false',
                        ...extraArgs,
                    ],
                    { cwd: root, encoding: 'utf8' }
                )
            } catch (error) {
                output = String((error as { stdout?: unknown }).stdout ?? error)
            }
            return output
                .split('\n')
                .filter((line) => /\(\d+,\d+\): error TS\d+/u.test(line))
                .map((line) => {
                    const match =
                        /^(.*)\((\d+),\d+\): error TS\d+: (.*)$/u.exec(line)!
                    return `${match[1]}:${match[2]}: ${match[3]}`
                })
        },
    }
}

/** Writes `generated` and `cases` into a fresh directory and passes it to `use`; the directory is removed after. */
export function withProject<T>(
    generated: readonly TypegenFile[],
    cases: Readonly<Record<string, string>>,
    use: (root: string, roots: readonly string[]) => T
): T {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'tx-types-')))
    try {
        const write = (file: string, content: string) => {
            mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
            writeFileSync(path.join(root, file), content)
        }
        for (const file of generated) write(file.path, file.content)
        for (const [file, content] of Object.entries(cases))
            write(file, content)
        const roots = [
            ...Object.keys(cases).map((file) => path.join(root, file)),
            ...generated
                .filter((file) => file.path.endsWith('env.d.ts'))
                .map((file) => path.join(root, file.path)),
        ]
        return use(root, roots)
    } finally {
        rmSync(root, { recursive: true, force: true })
    }
}

/** Checks `cases` (file name → source) in a project holding `generated`, with `.tx/env.d.ts` included when present. */
export function typeCheck(
    generated: readonly TypegenFile[],
    cases: Readonly<Record<string, string>>,
    checker: Checker = TS6
): CheckedProgram {
    return {
        diagnostics: withProject(generated, cases, (root, roots) =>
            checker.check(root, roots)
        ),
    }
}
