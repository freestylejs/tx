import { sortedUniqueUtf8 } from '../text/utf8.ts'
import type {
    RootNamespaceRecord,
    StateOutline,
    TailwindEvidence,
    ThemeEntryRecord,
} from './evidence.ts'

/**
 * Which classes a project state can change against Level 1 (architecture §4.3).
 *
 * A class's compile is deterministic given the registrations of its name and
 * root, the theme lookups it makes, the prefix and the `important` flag. So a
 * Level 1 class can differ in a project only when its name or root has a
 * different number of registrations (`@utility`, `@plugin` and `@config`
 * register or override it; its root is a `-` prefix of its name, so every
 * prefix is checked and no name is parsed), when it looked up a theme key whose entry the
 * project adds, removes or changes, or enumerated a namespace holding one, or
 * when the prefix or `important` differ (then every class can). The
 * user-code host compiles exactly the predicted classes in the project's
 * state; `ProjectKnowledge` keeps those whose CSS really differs. A name Level 1 proposed that emits nothing there is
 * predicted by the same inputs, so a project can make it a class. Incremental
 * Level 2 equals a from-scratch derivation because every class whose CSS can
 * differ is predicted (invariant I1).
 */

export interface Prediction {
    /** Classes to compile in the project's state: added, or possibly changed. */
    readonly compile: readonly string[]
    /** Level 1 classes the project's catalogue lacks. */
    readonly removed: readonly string[]
    /** Whether every class recompiles: the prefix or `important` differ, or reads were not recorded. */
    readonly everything: boolean
    /**
     * Utility names the project registers differently from Level 1 (`@utility`, plugins, configs), UTF-8 order: the
     * classes of a linked package under `adapter-only` trust may use none of them. `null` when either state did not
     * record registrations.
     */
    readonly declared: readonly string[] | null
}

const sameEntry = (
    left: ThemeEntryRecord | undefined,
    right: ThemeEntryRecord | undefined
): boolean =>
    left?.value === right?.value &&
    left?.options.join() === right?.options.join()

/**
 * A state's theme by the key a compile looks up. Tailwind stores and looks a key up without the theme prefix and lists
 * its entries with it (`--tw-radius-md` for `prefix(tw)`).
 */
function themeByLookup(
    state: Pick<StateOutline, 'prefix' | 'theme'>
): ReadonlyMap<string, ThemeEntryRecord> {
    const lead = state.prefix === null ? null : `--${state.prefix}-`
    return new Map(
        state.theme.map((entry) => [
            lead !== null && entry.key.startsWith(lead)
                ? `--${entry.key.slice(lead.length)}`
                : entry.key,
            entry,
        ])
    )
}

const namespaceText = (record: RootNamespaceRecord): string =>
    JSON.stringify([record.groups, record.paired])

/**
 * Whether a class name is, or could parse under, one of `roots`: its own name (a static utility) or a root it
 * continues (`bg-red-500` under `bg` or `bg-red`), after the theme prefix and a negative sign. A functional
 * class's root is always such a prefix, whichever parse Tailwind picks.
 */
export function underRoot(
    name: string,
    prefix: string | null,
    roots: ReadonlySet<string>
): boolean {
    let bare =
        prefix !== null && name.startsWith(`${prefix}:`)
            ? name.slice(prefix.length + 1)
            : name
    if (bare.startsWith('-')) bare = bare.slice(1)
    if (roots.has(bare)) return true
    for (let at = bare.indexOf('-', 1); at > 0; at = bare.indexOf('-', at + 1))
        if (roots.has(bare.slice(0, at))) return true
    return false
}

function push(index: Map<string, string[]>, key: string, value: string): void {
    const list = index.get(key)
    if (list) list.push(value)
    else index.set(key, [value])
}

/** Predicts Level 2 against one Level 1; built once per installed Tailwind, asked once per project state. */
export class LevelTwoPredictor {
    readonly #levelOne: TailwindEvidence
    /** Level 1's classes. */
    readonly #classes: readonly string[]
    /** Every name Level 1 compiled: its classes and the names that emit nothing there. */
    readonly #names: ReadonlySet<string>
    readonly #registrations: ReadonlyMap<string, number>
    readonly #theme: ReadonlyMap<string, ThemeEntryRecord>
    readonly #namespaces: ReadonlyMap<string, string>
    /** Theme key → the Level 1 names whose compile looked it up. */
    readonly #keyReaders = new Map<string, string[]>()
    /** Theme namespace → the Level 1 names whose compile enumerated it. */
    readonly #namespaceReaders = new Map<string, string[]>()

    constructor(levelOne: TailwindEvidence) {
        this.#levelOne = levelOne
        this.#classes = levelOne.catalogue.map((entry) => entry.name)
        const compiled = [...levelOne.catalogue, ...levelOne.attempts]
        this.#names = new Set(compiled.map((entry) => entry.name))
        this.#registrations = new Map(
            levelOne.utilities.map((entry) => [entry.name, entry.registrations])
        )
        this.#theme = themeByLookup(levelOne)
        this.#namespaces = new Map(
            levelOne.namespaces.map((entry) => [
                entry.root,
                namespaceText(entry),
            ])
        )
        for (const entry of compiled) {
            for (const key of entry.themeKeys)
                push(this.#keyReaders, key, entry.name)
            for (const namespace of entry.themeNamespaces)
                push(this.#namespaceReaders, namespace, entry.name)
        }
    }

    predict(project: StateOutline): Prediction {
        const levelOne = this.#levelOne
        const projectNames = new Set(project.classes)
        const removed = sortedUniqueUtf8(
            this.#classes.filter((name) => !projectNames.has(name))
        )
        const everything =
            !levelOne.predictable ||
            !project.predictable ||
            project.prefix !== levelOne.prefix ||
            project.important !== levelOne.important
        const declared =
            levelOne.predictable && project.predictable
                ? this.#declared(project)
                : null
        if (everything)
            return {
                compile: sortedUniqueUtf8(projectNames),
                removed,
                everything,
                declared,
            }
        const roots = this.#changedRoots(project, declared ?? [])
        const readers = this.#readersOfChangedTheme(project)
        const compile: string[] = []
        for (const name of project.classes)
            if (
                !this.#names.has(name) ||
                readers.has(name) ||
                (roots.size > 0 && underRoot(name, project.prefix, roots))
            )
                compile.push(name)
        return {
            compile: sortedUniqueUtf8(compile),
            removed,
            everything,
            declared,
        }
    }

    /** Utility names the project registers a different number of times than Level 1, UTF-8 order. */
    #declared(project: StateOutline): readonly string[] {
        const projectRegistrations = new Map(
            project.utilities.map((entry) => [entry.name, entry.registrations])
        )
        return sortedUniqueUtf8(
            [
                ...new Set([
                    ...this.#registrations.keys(),
                    ...projectRegistrations.keys(),
                ]),
            ].filter(
                (name) =>
                    (this.#registrations.get(name) ?? 0) !==
                    (projectRegistrations.get(name) ?? 0)
            )
        )
    }

    /** Utility names the project registers differently (`declared`), or whose namespace requests differ. */
    #changedRoots(
        project: StateOutline,
        declared: readonly string[]
    ): ReadonlySet<string> {
        const roots = new Set<string>(declared)
        const projectNamespaces = new Map(
            project.namespaces.map((entry) => [
                entry.root,
                namespaceText(entry),
            ])
        )
        for (const root of new Set([
            ...this.#namespaces.keys(),
            ...projectNamespaces.keys(),
        ]))
            if (this.#namespaces.get(root) !== projectNamespaces.get(root))
                roots.add(root)
        return roots
    }

    /** Level 1 names whose compile looked up a changed theme key or enumerated a namespace holding one. */
    #readersOfChangedTheme(project: StateOutline): ReadonlySet<string> {
        const projectTheme = themeByLookup(project)
        const readers = new Set<string>()
        for (const key of new Set([
            ...this.#theme.keys(),
            ...projectTheme.keys(),
        ])) {
            if (sameEntry(this.#theme.get(key), projectTheme.get(key))) continue
            for (const name of this.#keyReaders.get(key) ?? [])
                readers.add(name)
            for (const [namespace, names] of this.#namespaceReaders)
                if (key === namespace || key.startsWith(`${namespace}-`))
                    for (const name of names) readers.add(name)
        }
        return readers
    }
}
