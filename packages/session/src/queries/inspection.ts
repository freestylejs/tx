/**
 * `tx inspect`, `tx inspect-token` and `tx inspect-theme`: answers over one build of the project as it
 * is on disk, which commits nothing (`Session.inspection`). A style is named `project:<module>#<const>[.<member>]`
 * (`project:src/Button.tsx#styles.root`) and shows the rows its classes were lowered to; a token is `<group>.<path>`
 * (`color.surface`); a Theme Family is its `const` name or id. An unknown name is TX0001 (a style) or TX1259 (a token
 * or a family) with the nearest known name; a mode other than light, dark or system is TX1261.
 */
import path from 'node:path'
import type { CompiledStyle, ThemeFamilyView } from '@tailwind-x/compiler'
import { type SourceRange, SourceText } from '@tailwind-x/frontend'
import {
    compareUtf8,
    nearestName,
    type ThemeExposure,
    type ThemeMode,
    TxError,
} from '@tailwind-x/model'
import type { EntryRevision } from '../pipeline/entry_revision.ts'

/** One class a style was lowered to. */
export interface InspectedRow {
    /** The canonical variant path (`['hover']`), empty at the base. */
    readonly path: readonly string[]
    /** The authoring key, `null` under `utilities`. */
    readonly key: string | null
    readonly mode: 'replace' | 'marker' | 'verbatim'
    readonly candidate: string
    readonly cells: readonly string[]
    /** Where the property is written: its module (project-relative) and range. */
    readonly source: { readonly module: string; readonly range: SourceRange }
}

export interface StyleInspection {
    readonly id: string
    readonly entry: string
    readonly file: string
    readonly line: number
    readonly column: number
    readonly handle: CompiledStyle['handle']
    readonly classes: readonly string[]
    /** Authored writes, including writes that merging removed; the handle is the final value. */
    readonly rows: readonly InspectedRow[]
}

export interface TokenInspection {
    readonly entry: string
    /** The Token Contract's id. */
    readonly contract: string
    readonly token: string
    /** `--color` and `surface`: the theme variable `--color-surface`. */
    readonly namespace: string
    readonly name: string
    readonly variable: string
    readonly exposure: ThemeExposure
    /** Resolved values, joined from the compiler's existing theme inventory. */
    readonly themes: readonly {
        readonly id: string
        readonly name: string | null
        readonly light: string
        readonly dark: string
    }[]
}

export interface ThemeInspection {
    readonly entry: string
    readonly id: string
    readonly name: string | null
    readonly contract: string
    readonly root: boolean
    readonly defaultMode: ThemeMode
    readonly inspectedMode: ThemeMode
    /** How `system` applies (`null` for light and dark). */
    readonly systemStrategy: string | null
    /** Each token's value in the inspected mode (`system`: the light baseline), UTF-8 order of tokens. */
    readonly assignments: Readonly<Record<string, string>>
}

const MODES: readonly ThemeMode[] = ['light', 'dark', 'system']
const SYSTEM_STRATEGY =
    'light baseline with a prefers-color-scheme: dark override'
const KNOWN_LIMIT = 20

const relative = (root: string, file: string): string =>
    path.relative(root, file).split(path.sep).join('/')

export class Inspection {
    readonly #root: string
    readonly #entries: ReadonlyMap<string, EntryRevision>
    #styles: Map<string, StyleInspection> | null = null

    /** `entries`: the build's revisions by entry id. */
    constructor(root: string, entries: ReadonlyMap<string, EntryRevision>) {
        this.#root = root
        this.#entries = entries
    }

    /** Every style id of the build, UTF-8 order. */
    styleIds(): string[] {
        return [...this.#styleMap().keys()].sort(compareUtf8)
    }

    /** The style named `id`; TX0001 with the nearest id when no entry has it. */
    style(id: string): StyleInspection {
        const found = this.#styleMap().get(id)
        if (found !== undefined) return found
        const nearest = nearestName(id, this.styleIds())
        throw new TxError('TX0001', `unknown style ${id}`, {
            suggestedResolution:
                nearest === undefined
                    ? 'Pass a style id such as project:src/Button.tsx#styles.root: the module, then the const and its member.'
                    : `Did you mean ${nearest}?`,
        })
    }

    /** The token `query` (`<group>.<path>`, or `<group>.<name>`) in `entryId`; TX1259 with the nearest token. */
    token(entryId: string, query: string): TokenInspection {
        const revision = this.#entry(entryId)
        const [group = '', ...rest] = query.split('.')
        const match = revision.projection.tokens.find(
            (token) =>
                token.group === group &&
                (token.path === rest.join('.') || token.name === rest.join('-'))
        )
        if (match === undefined) {
            const known = revision.projection.tokens.map(
                (token) => `${token.group}.${token.path}`
            )
            throw new TxError(
                'TX1259',
                `token ${query} is not in entry ${entryId}`,
                { suggestedResolution: suggestion(query, known, 'tokens') }
            )
        }
        return {
            entry: entryId,
            contract: match.contract,
            token: `${match.group}.${match.path}`,
            namespace: match.namespace,
            name: match.name,
            variable: `${match.namespace}-${match.name}`,
            exposure: match.exposure,
            themes: revision.themes.flatMap((family) => {
                if (family.contract !== match.contract) return []
                const value = family.values.find(
                    (item) => item.token === `${match.group}.${match.path}`
                )
                return value === undefined
                    ? []
                    : [
                          {
                              id: family.id,
                              name: family.name,
                              light: value.light,
                              dark: value.dark,
                          },
                      ]
            }),
        }
    }

    /** The Theme Family `query` (its `const` name or id) in `entryId`, in `mode`; TX1259, TX1261. */
    theme(entryId: string, query: string, mode: string): ThemeInspection {
        if (!(MODES as readonly string[]).includes(mode))
            throw new TxError(
                'TX1261',
                `theme mode ${JSON.stringify(mode)} is not "light", "dark" or "system"`
            )
        const revision = this.#entry(entryId)
        const family = revision.themes.find(
            (view) => view.name === query || view.id === query
        )
        if (family === undefined) {
            const known = revision.themes.map((view) => view.name ?? view.id)
            throw new TxError(
                'TX1259',
                `Theme Family ${query} is not in entry ${entryId}`,
                {
                    suggestedResolution:
                        known.length === 0
                            ? `Entry ${entryId} declares no Theme Family.`
                            : suggestion(query, known, 'Theme Families'),
                }
            )
        }
        return themeOf(entryId, family, mode as ThemeMode)
    }

    #entry(entryId: string): EntryRevision {
        const revision = this.#entries.get(entryId)
        if (revision === undefined)
            throw new TxError('TX0001', `unknown entry ${entryId}`, {
                entryId,
            })
        return revision
    }

    /** Every named style of every entry, by id; the first entry in id order owns a module two entries compile. */
    #styleMap(): Map<string, StyleInspection> {
        if (this.#styles !== null) return this.#styles
        const styles = new Map<string, StyleInspection>()
        const entries = [...this.#entries.values()].sort((left, right) =>
            compareUtf8(left.spec.id, right.spec.id)
        )
        for (const revision of entries) {
            const texts = new Map<string, SourceText>()
            const rangeOf = (module: string, start: number, end: number) => {
                let text = texts.get(module)
                if (text === undefined) {
                    text = new SourceText(revision.texts.get(module) ?? '')
                    texts.set(module, text)
                }
                return text.range(start, end)
            }
            const rows = new Map<string, InspectedRow[]>()
            for (const [module, file] of revision.program.files)
                for (const row of file.evidence) {
                    if (row.declaration === null) continue
                    const id = `project:${relative(this.#root, module)}#${row.declaration}${row.style === null ? '' : `.${row.style}`}`
                    if (styles.has(id)) continue
                    const list = rows.get(id) ?? []
                    list.push({
                        path: row.path,
                        key: row.key,
                        mode: row.mode,
                        candidate: row.candidate,
                        cells: row.cells,
                        source: {
                            module: relative(this.#root, row.source.module),
                            range: rangeOf(
                                row.source.module,
                                row.source.range[0],
                                row.source.range[1]
                            ),
                        },
                    })
                    rows.set(id, list)
                }
            for (const [module, file] of revision.program.files)
                for (const value of file.styles) {
                    const fileName = relative(this.#root, module)
                    const id = `project:${fileName}#${value.name}`
                    if (styles.has(id)) continue
                    const at = rangeOf(module, value.range[0], value.range[1])
                    styles.set(id, {
                        id,
                        entry: revision.spec.id,
                        file: fileName,
                        line: at.line,
                        column: at.column,
                        handle: value.handle,
                        classes: value.classes,
                        rows: rows.get(id) ?? [],
                    })
                }
        }
        this.#styles = styles
        return styles
    }
}

function suggestion(
    query: string,
    known: readonly string[],
    kind: string
): string {
    const nearest = nearestName(query, known)
    if (nearest !== undefined) return `Did you mean ${nearest}?`
    const listed = known.slice(0, KNOWN_LIMIT).join(', ')
    return `Known ${kind}: ${listed}${known.length > KNOWN_LIMIT ? ', …' : ''}.`
}

function themeOf(
    entry: string,
    family: ThemeFamilyView,
    mode: ThemeMode
): ThemeInspection {
    return {
        entry,
        id: family.id,
        name: family.name,
        contract: family.contract,
        root: family.root,
        defaultMode: family.defaultMode,
        inspectedMode: mode,
        systemStrategy: mode === 'system' ? SYSTEM_STRATEGY : null,
        assignments: Object.fromEntries(
            family.values.map((value) => [
                value.token,
                mode === 'dark' ? value.dark : value.light,
            ])
        ),
    }
}
