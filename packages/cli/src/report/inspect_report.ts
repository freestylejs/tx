import { compareUtf8, type PackageIndex } from '@tailwind-x/model'
import type {
    StyleInspection,
    ThemeInspection,
    TokenInspection,
} from '@tailwind-x/session'
import { relativeFile } from './portable.ts'

/** One answer of `tx inspect`, `inspect-token` or `inspect-theme`. */
export type InspectAnswer =
    | { readonly kind: 'style'; readonly style: StyleInspection }
    | {
          readonly kind: 'package'
          readonly file: string
          readonly index: PackageIndex
      }
    | { readonly kind: 'token'; readonly tokens: readonly TokenInspection[] }
    | { readonly kind: 'theme'; readonly themes: readonly ThemeInspection[] }

const COMMANDS: Readonly<Record<InspectAnswer['kind'], string>> = {
    style: 'inspect',
    package: 'inspect',
    token: 'inspect-token',
    theme: 'inspect-theme',
}

/** The answer as text lines (`line` and `pretty`) and as the `json` document (format 1, project-relative paths). */
export class InspectReport {
    readonly #answer: InspectAnswer
    readonly #root: string
    readonly #version: string

    constructor(answer: InspectAnswer, root: string, version: string) {
        this.#answer = answer
        this.#root = root
        this.#version = version
    }

    get command(): string {
        return COMMANDS[this.#answer.kind]
    }

    lines(): string[] {
        const answer = this.#answer
        switch (answer.kind) {
            case 'style':
                return styleLines(answer.style)
            case 'package':
                return packageLines(
                    relativeFile(this.#root, answer.file),
                    answer.index
                )
            case 'token':
                return answer.tokens.flatMap((token) => [
                    `${token.token} in ${token.entry}: var(${token.variable}) (contract ${token.contract}, ${token.exposure})`,
                    ...token.themes.map(
                        (theme) =>
                            `  ${theme.name ?? theme.id}: light ${theme.light}, dark ${theme.dark}`
                    ),
                ])
            case 'theme':
                return answer.themes.flatMap(themeLines)
        }
    }

    document(): Record<string, unknown> {
        const answer = this.#answer
        const head = {
            format: 1,
            tool: 'tailwind-x',
            version: this.#version,
            command: this.command,
        }
        switch (answer.kind) {
            case 'style':
                return { ...head, style: answer.style }
            case 'package':
                return {
                    ...head,
                    file: relativeFile(this.#root, answer.file),
                    index: answer.index,
                }
            case 'token':
                return { ...head, tokens: answer.tokens }
            case 'theme':
                return { ...head, themes: answer.themes }
        }
    }
}

/** The style id, then one line per class at the place it is written: `file:line:col: [variants] key candidate (mode)`. */
function styleLines(style: StyleInspection): string[] {
    return [
        `${style.id} in ${style.entry}`,
        `  ${style.file}:${style.line}:${style.column}: classes ${style.classes.join(' ') || '(empty)'}`,
        ...(style.rows.length === 0 ? [] : ['  writes:']),
        ...style.rows.map((row) => {
            const at = `${row.source.module}:${row.source.range.line}:${row.source.range.column}`
            const variants =
                row.path.length === 0 ? '' : `${row.path.join(':')}: `
            return `  ${at}: ${variants}${row.key ?? 'utilities'} ${row.candidate} (${row.mode})`
        }),
    ]
}

/** A record's entries in UTF-8 order of their keys. */
function sorted<T>(record: Readonly<Record<string, T>>): [string, T][] {
    return Object.entries(record).sort(([left], [right]) =>
        compareUtf8(left, right)
    )
}

/** A linked package index, validated: its identity, digest and signature, then its modules, exports and sidecars. */
function packageLines(file: string, index: PackageIndex): string[] {
    return [
        `${file}: ${index.package}@${index.version} (format ${index.format}, txAbi ${index.txAbi})`,
        `  manifest ${index.manifestDigest}${index.signature ? `, signed by ${index.signature.keyId}` : ', unsigned'}`,
        ...sorted(index.modules).map(
            ([module, reference]) =>
                `  module ${module} -> ${reference.file} ${reference.digest}`
        ),
        ...sorted(index.exports).map(
            ([name, entry]) => `  export ${name}: ${entry.modules.join(', ')}`
        ),
        ...sorted(index.sidecars).map(
            ([id, reference]) =>
                `  sidecar ${id} -> ${reference.file} ${reference.digest}`
        ),
    ]
}

/** The family, then each token's value in the inspected mode. */
function themeLines(theme: ThemeInspection): string[] {
    return [
        `${theme.name ?? theme.id} in ${theme.entry}: ${theme.inspectedMode} (id ${theme.id}, contract ${theme.contract}, ${theme.root ? 'root' : 'override'}, default ${theme.defaultMode})`,
        ...(theme.systemStrategy === null
            ? []
            : [`  system: ${theme.systemStrategy}`]),
        ...Object.entries(theme.assignments).map(
            ([token, value]) => `  ${token}: ${value}`
        ),
    ]
}
