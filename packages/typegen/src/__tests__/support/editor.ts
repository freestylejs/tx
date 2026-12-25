/**
 * The editor gate's requests (architecture I14): what a fresh checker creates for one editor
 * request in a prepared project. TS 6.0.2 counts through its language service (`getTypeCount`, what
 * `--extendedDiagnostics` reports as Types); tsgo, which has no type count in its API, counts each request's file
 * with `tsc --extendedDiagnostics`, less the same file against a floor schema whose every value is a string.
 *
 * It reads a project directory only (the generated `.tx/`, the facade by path, the token entry's modules), so the same
 * requests can measure two versions of the facade in one session. Node runs it directly (type stripping).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import ts from '@typescript/typescript6'
import { checkOptions, tsgoBinary } from './type_check.ts'

export const REFERENCE_REQUESTS = [
    'value',
    'key',
    'variant',
    'quickInfo',
    'diagnostics',
] as const
export const TOKEN_REQUESTS = [
    'tokenPath',
    'tokenDiagnostics',
    'themeValues',
] as const
/** Timed by `scripts/bench/editor_cost.mjs` only: the hover of a key, which shows its generated doc. */
export const BENCH_REQUESTS = ['keyInfo'] as const
export type EditorRequest =
    | (typeof REFERENCE_REQUESTS)[number]
    | (typeof TOKEN_REQUESTS)[number]
    | (typeof BENCH_REQUESTS)[number]

/** A prepared project: its root, the `@tailwind-x/core` facade (and any other path mapping), the generated `env.d.ts`. */
export interface EditorProject {
    readonly root: string
    readonly paths: Readonly<Record<string, readonly string[]>>
    /** The declaration that binds `@tailwind-x/core` to the project's schema (`.tx/env.d.ts`). */
    readonly binding: string
}

const STYLE = [
    'import { tx } from "@tailwind-x/core";',
    'export const card = tx.style({',
    '    display: "flex",',
    '    padding: "p-4",',
    '    backgroundColor: "bg-red-500",',
    '    borderColor: "border-red-500",',
    '    inset: "inset-0",',
    '    $hover: { color: "text-white" },',
    '});',
    '',
].join('\n')

const TOKEN_STYLE = [
    'import { tx } from "@tailwind-x/core";',
    'import { tokens } from "./tokens.ts";',
    'export const card = tx.style({',
    '    backgroundColor: tokens.color.accent,',
    '    padding: "p-4",',
    '});',
    '',
].join('\n')

const THEME_VALUES = [
    'import { tx } from "@tailwind-x/core";',
    'import { tokens } from "./tokens.ts";',
    'export const other = tx.createTheme(tokens, { color: {  } }, { root: false });',
    '',
].join('\n')

/** One request: the file it is asked in, and the position of a completion or quick info. */
export interface RequestShape {
    readonly source: string
    readonly position: number | null
    /** The file name its tsgo count is reported under: requests asked of the same file share it. */
    readonly shape: string
    /**
     * The file tsgo checks for it: the source, or for a request asked mid-typing the same write completed so it
     * parses (tsgo checks nothing in a file with a syntax error).
     */
    readonly checked: string
}

export function requestShape(request: EditorRequest): RequestShape {
    switch (request) {
        case 'value':
            return {
                source: STYLE,
                position: STYLE.indexOf('"p-4"') + 3,
                shape: 'style',
                checked: STYLE,
            }
        case 'key': {
            // Key completion is asked while the author types a key's first letter.
            const source = STYLE.replace('tx.style({', 'tx.style({\n    p')
            return {
                source,
                position: source.indexOf('\n    p\n') + 6,
                shape: 'typing-key',
                checked: STYLE.replace('tx.style({', 'tx.style({\n    p: "",'),
            }
        }
        case 'variant': {
            const source = STYLE.replace('tx.style({', 'tx.style({\n    $h')
            return {
                source,
                position: source.indexOf('\n    $h\n') + 7,
                shape: 'typing-variant',
                checked: STYLE.replace('tx.style({', 'tx.style({\n    $h: {},'),
            }
        }
        case 'quickInfo':
            return {
                source: STYLE,
                position: STYLE.indexOf('card'),
                shape: 'style',
                checked: STYLE,
            }
        case 'keyInfo':
            return {
                source: STYLE,
                position: STYLE.indexOf('padding'),
                shape: 'style',
                checked: STYLE,
            }
        case 'diagnostics':
            return {
                source: STYLE,
                position: null,
                shape: 'style',
                checked: STYLE,
            }
        case 'tokenPath': {
            const source = TOKEN_STYLE.replace(
                'tokens.color.accent',
                'tokens.color.'
            )
            return {
                source,
                position: source.indexOf('tokens.color.') + 13,
                shape: 'token-path',
                checked: TOKEN_STYLE.replace(
                    'tokens.color.accent',
                    'tokens.color.a'
                ),
            }
        }
        case 'tokenDiagnostics':
            return {
                source: TOKEN_STYLE,
                position: null,
                shape: 'token-style',
                checked: TOKEN_STYLE,
            }
        case 'themeValues':
            return {
                source: THEME_VALUES,
                position: THEME_VALUES.indexOf('{ color: {  } }') + 11,
                shape: 'theme-values',
                checked: THEME_VALUES,
            }
    }
}

const REQUEST_FILE = 'src/request.ts'

function service(project: EditorProject, source: string, exact: boolean) {
    const fileName = path.join(project.root, REQUEST_FILE)
    const { options } = ts.convertCompilerOptionsFromJson(
        { ...checkOptions(exact), paths: project.paths },
        project.root
    )
    const languageService = ts.createLanguageService(
        {
            getScriptFileNames: () => [fileName, project.binding],
            getScriptVersion: () => '1',
            getScriptSnapshot: (name) => {
                const text = name === fileName ? source : ts.sys.readFile(name)
                return text === undefined
                    ? undefined
                    : ts.ScriptSnapshot.fromString(text)
            },
            getCurrentDirectory: () => project.root,
            getCompilationSettings: () => options,
            getDefaultLibFileName: ts.getDefaultLibFilePath,
            fileExists: (name) => name === fileName || ts.sys.fileExists(name),
            readFile: (name) =>
                name === fileName ? source : ts.sys.readFile(name),
        },
        ts.createDocumentRegistry()
    )
    return { languageService, fileName }
}

/** What one request answered: the completion entries, the quick info text, or the diagnostics. */
export interface RequestResult {
    readonly types: number
    readonly answer: readonly string[]
}

/** The types a fresh TS 6 checker creates for `request` (`exactOptionalPropertyTypes` on), and its answer. */
export function editorTypes(
    project: EditorProject,
    request: EditorRequest
): RequestResult {
    const shape = requestShape(request)
    const { languageService, fileName } = service(project, shape.source, true)
    let answer: readonly string[]
    if (request === 'quickInfo' || request === 'keyInfo') {
        const info = languageService.getQuickInfoAtPosition(
            fileName,
            shape.position!
        )
        answer = [
            ...(info?.displayParts ?? []),
            ...(info?.documentation ?? []),
        ].map((part) => part.text)
    } else if (shape.position === null)
        answer = languageService
            .getSemanticDiagnostics(fileName)
            .map((diagnostic) =>
                ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
            )
    else
        answer = (
            languageService.getCompletionsAtPosition(
                fileName,
                shape.position,
                {}
            )?.entries ?? []
        ).map((entry) => entry.name)
    const checker = languageService
        .getProgram()!
        .getTypeChecker() as ts.TypeChecker & {
        getTypeCount(): number
    }
    return { types: checker.getTypeCount(), answer }
}

/** A key's value completion and the key completion, for completion parity (obligation 4). */
export function completions(
    project: EditorProject,
    source: string,
    positions: readonly number[],
    exact: boolean
): readonly (readonly string[])[] {
    const { languageService, fileName } = service(project, source, exact)
    return positions.map((position) =>
        (
            languageService.getCompletionsAtPosition(fileName, position, {})
                ?.entries ?? []
        ).map((entry) => entry.name.replace(/^"|"$/gu, ''))
    )
}

const FLOOR = 'floor.d.ts'

/** tsgo's Types for the request's file against the project's schema, and against the floor schema. */
export function tsgoTypes(
    project: EditorProject,
    request: EditorRequest
): { readonly types: number; readonly floor: number } {
    const { checked } = requestShape(request)
    mkdirSync(path.join(project.root, 'src'), { recursive: true })
    writeFileSync(path.join(project.root, REQUEST_FILE), checked)
    writeFileSync(
        path.join(project.root, FLOOR),
        'declare module "@tailwind-x/core/internal" {\n  interface Project {\n    readonly schema: import("@tailwind-x/core/internal").DefaultTxSchema;\n    readonly entryId: "app";\n  }\n}\nexport {};\n'
    )
    const count = (binding: string) => {
        const config = `tsconfig.${path.basename(binding, '.d.ts')}.json`
        writeFileSync(
            path.join(project.root, config),
            JSON.stringify({
                compilerOptions: {
                    ...checkOptions(true),
                    paths: project.paths,
                },
                files: [REQUEST_FILE, path.relative(project.root, binding)],
            })
        )
        let output: string
        try {
            output = execFileSync(
                process.execPath,
                [tsgoBinary(), '-p', config, '--extendedDiagnostics'],
                {
                    cwd: project.root,
                    encoding: 'utf8',
                }
            )
        } catch (error) {
            output = String((error as { stdout?: unknown }).stdout ?? '')
        }
        const types = /^Types:\s+([\d,]+)/mu.exec(output)
        if (types === null)
            throw new Error(
                `tsgo printed no type count:\n${output.slice(0, 2000)}`
            )
        return Number(types[1]!.replaceAll(',', ''))
    }
    return {
        types: count(project.binding),
        floor: count(path.join(project.root, FLOOR)),
    }
}
