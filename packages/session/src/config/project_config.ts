import fs from 'node:fs/promises'
import path from 'node:path'
import {
    type DiagnosticLocation,
    nearestName,
    normalizeConfig,
    sha256,
    type TailwindHost,
    type TxConfig,
    type TxDiagnostic,
    TxError,
} from '@tailwind-x/model'
import type { EntrySpec } from '../pipeline/entry_pipeline.ts'

/** The config file the CLI reads from the project root when `--config` names none. */
export const DEFAULT_CONFIG_FILE = 'tx.config.ts'

/**
 * The project's configuration (architecture §6, docs/reference/configuration.md):
 * `tx.config.ts` evaluated to data inside the user-code host, then normalized
 * and checked by `model`. A config error is located at its key in the file.
 */
export class ProjectConfig {
    readonly file: string
    readonly config: TxConfig
    /** Whether the config was evaluated from `file` (else it was given as data, and `file` only names it). */
    readonly fromFile: boolean
    readonly #root: string
    /** The config file's text, when it was evaluated from it: a setting's diagnostics locate in it. */
    readonly #text: string | null

    private constructor(
        root: string,
        file: string,
        config: TxConfig,
        text: string | null
    ) {
        this.#root = root
        this.file = file
        this.config = config
        this.fromFile = text !== null
        this.#text = text
    }

    static async load(
        host: TailwindHost,
        root: string,
        file: string
    ): Promise<ProjectConfig> {
        let text: string
        try {
            text = await fs.readFile(file, 'utf8')
        } catch {
            throw new TxError(
                'TX0001',
                `${path.relative(root, file) || file} is missing`,
                {
                    location: { file, line: 1, column: 1 },
                    suggestedResolution:
                        'Run tx init, or pass --config <file> (bundler plugins take a config option).',
                }
            )
        }
        const reply = await host.config(root, file)
        try {
            return new ProjectConfig(
                root,
                file,
                normalizeConfig(reply.result.data),
                text
            )
        } catch (error) {
            if (!(error instanceof TxError)) throw error
            throw TxError.of(
                error.diagnostics.map((diagnostic) =>
                    locate(diagnostic, file, text)
                ) as [TxDiagnostic, ...TxDiagnostic[]]
            )
        }
    }

    /** A config given as data (the session API's `{ kind: 'object' }`), normalized as a file's would be. */
    static of(root: string, file: string, data: unknown): ProjectConfig {
        return new ProjectConfig(root, file, normalizeConfig(data), null)
    }

    /** The digest of the config file's text; `null` when the config was given as data. */
    get digest(): string | null {
        return this.#text === null ? null : sha256(this.#text)
    }

    get defaultEntry(): string {
        return this.config.defaultEntry
    }

    /** The configured entries, or the `selected` ones (`--entry`); an unknown id is TX0001. */
    entries(
        selected?: readonly string[],
        sourceFiles: Readonly<Record<string, readonly string[]>> = {}
    ): EntrySpec[] {
        const ids = Object.keys(this.config.entries)
        for (const id of selected ?? []) {
            if (Object.hasOwn(this.config.entries, id)) continue
            const nearest = nearestName(id, ids)
            throw new TxError('TX0001', `unknown entry ${id}`, {
                entryId: id,
                suggestedResolution: `${nearest === undefined ? '' : `Did you mean ${nearest}? `}Use one of: ${ids.join(', ')}.`,
            })
        }
        const strict = this.config.strict
        const disableArbitraryLiteral =
            typeof strict === 'object' &&
            strict.disableArbitraryLiteral === true
        const dynamicValues = this.config.dynamicValues?.mode
        return (selected ?? ids).map((id) => {
            const entry = this.config.entries[id]!
            return {
                id,
                css: path.resolve(this.#root, entry.css),
                sources: entry.include,
                exclude: entry.exclude ?? [],
                cssCandidates: entry.cssCandidates ?? [],
                tailwindAutoSource: entry.tailwindAutoSource ?? false,
                output: path.resolve(this.#root, entry.output),
                packages: entry.packages,
                ...(this.config.trust ? { trust: this.config.trust } : {}),
                ...(entry.theme === undefined
                    ? {}
                    : {
                          theme: {
                              text: entry.theme,
                              location: this.#themeLocation(id),
                          },
                      }),
                ...(disableArbitraryLiteral
                    ? { disableArbitraryLiteral: true }
                    : {}),
                ...(dynamicValues === undefined ? {} : { dynamicValues }),
                ...(this.config.build?.minify === true ? { minify: true } : {}),
                ...(Object.hasOwn(sourceFiles, id)
                    ? {
                          files: sourceFiles[id]!.map((file) =>
                              path.resolve(this.#root, file)
                          ),
                      }
                    : {}),
            }
        })
    }

    /**
     * Where the config writes entry `id`'s `theme` (its root Theme Family locator): the first `theme` key after the
     * entry's own key in `entries`, else the first in the file (the single-entry form), else the file's first line.
     */
    #themeLocation(id: string): DiagnosticLocation {
        const text = this.#text ?? ''
        const entry = /\bentries\s*:/u.test(text)
            ? keyOffset(text, id, 0)
            : null
        const offset = keyOffset(text, 'theme', entry ?? 0)
        return offset === null
            ? { file: this.file, line: 1, column: 1 }
            : { file: this.file, ...position(text, offset) }
    }
}

/** The offset of the first `key:` of `text` at or after `from` (quoted or not), `null` when none. */
function keyOffset(text: string, key: string, from: number): number | null {
    const pattern = new RegExp(
        `(?:^|[\\s,{])["']?${key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}["']?\\s*:`,
        'gmu'
    )
    pattern.lastIndex = from
    const match = pattern.exec(text)
    return match === null ? null : match.index + match[0].indexOf(key)
}

/** The 1-based line and column of `offset` in `text`. */
function position(
    text: string,
    offset: number
): { line: number; column: number } {
    const before = text.slice(0, offset)
    return {
        line: before.split('\n').length,
        column: offset - before.lastIndexOf('\n'),
    }
}

/** A config diagnostic at the first line of the file that writes its last key segment. */
function locate(
    diagnostic: TxDiagnostic,
    file: string,
    text: string
): TxDiagnostic {
    const key = diagnostic.details?.key
    if (typeof key !== 'string' || diagnostic.location) return diagnostic
    const last = key
        .split('.')
        .at(-1)!
        .replace(/\[\d+\]$/u, '')
    const offset = keyOffset(text, last, 0)
    if (offset === null)
        return { ...diagnostic, location: { file, line: 1, column: 1 } }
    return { ...diagnostic, location: { file, ...position(text, offset) } }
}
