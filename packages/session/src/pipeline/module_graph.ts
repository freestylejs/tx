import type { ModuleLinks } from '@tailwind-x/compiler'
import type { ModuleAnalysis, ModuleAnalyzer } from '@tailwind-x/frontend'
import type {
    ResolveAnswer,
    ResolverClient,
    ResolutionRead,
} from '../resolver/index.ts'
import { FileIdentity } from './file_identity.ts'
import type { FileChange } from './run_ledger.ts'

/** A resolver read under its lookup spelling, with the physical names observed for that read. */
export interface ObservedResolutionRead extends ResolutionRead {
    readonly names: readonly string[]
}

interface MemoGroup {
    readonly metadata: readonly ObservedResolutionRead[]
    readonly keys: Set<string>
}

interface MemoAnswer {
    readonly path: string | null
    readonly group: MemoGroup
}

/**
 * An entry's modules (architecture §8, the file grain): each module file analyzed
 * once per content digest by the frontend's memo, and every import specifier
 * resolved by the resolver child in one batch per build. A specifier that
 * resolves to a file outside the entry's modules links to `null`: the
 * compiler then treats what it imports as a runtime value.
 */
export class ModuleGraph {
    readonly #analyzer: ModuleAnalyzer
    readonly #resolver: ResolverClient
    /** Answers by importing file and specifier, indexed by the metadata each answer consulted. */
    readonly #answers = new Map<string, MemoAnswer>()
    readonly #dependents = new Map<string, Set<MemoGroup>>()
    /** The recorded read and identity per lookup name, shared by answers until invalidated. */
    readonly #reads = new Map<string, ObservedResolutionRead>()

    constructor(analyzer: ModuleAnalyzer, resolver: ResolverClient) {
        this.#analyzer = analyzer
        this.#resolver = resolver
    }

    /** Structural events may change extension/index choices; metadata edits invalidate just the affected answers. */
    invalidate(changes?: readonly FileChange[]): void {
        if (
            changes === undefined ||
            changes.some((change) => change.kind !== 'change')
        ) {
            this.#answers.clear()
            this.#dependents.clear()
            this.#reads.clear()
            return
        }
        const groups = new Set<MemoGroup>()
        for (const { file } of changes)
            for (const name of this.#reads.get(file)?.names ?? [file])
                for (const group of this.#dependents.get(name) ?? [])
                    groups.add(group)
        for (const group of groups) {
            for (const key of group.keys) this.#answers.delete(key)
            for (const read of group.metadata)
                for (const name of read.names) {
                    const dependents = this.#dependents.get(name)
                    dependents?.delete(group)
                    if (dependents?.size === 0) {
                        this.#dependents.delete(name)
                        this.#reads.delete(name)
                    }
                }
        }
    }

    /** The child shares equal dependency lists within a batch; index each list once, not once per import. */
    #remember(
        key: string,
        answer: ResolveAnswer,
        groups: Map<readonly ResolutionRead[], MemoGroup>
    ): void {
        let group = groups.get(answer.metadata)
        if (group === undefined) {
            const metadata = answer.metadata.map((read) => this.#observe(read))
            group = { metadata, keys: new Set() }
            groups.set(answer.metadata, group)
            for (const read of metadata)
                for (const name of read.names) {
                    let dependents = this.#dependents.get(name)
                    if (!dependents)
                        this.#dependents.set(name, (dependents = new Set()))
                    dependents.add(group)
                }
        }
        group.keys.add(key)
        this.#answers.set(key, {
            path: answer.status === 'resolved' ? answer.path : null,
            group,
        })
    }

    #observe(read: ResolutionRead): ObservedResolutionRead {
        const prior = this.#reads.get(read.path)
        if (
            prior?.digest === read.digest &&
            prior.kind === read.kind &&
            prior.missing === read.missing
        )
            return prior
        const observed = {
            ...read,
            names: read.missing
                ? [read.path]
                : new FileIdentity([read.path]).recordedNames(),
        }
        this.#reads.set(read.path, observed)
        return observed
    }

    analyze(texts: ReadonlyMap<string, string>): Map<string, ModuleAnalysis> {
        const modules = new Map<string, ModuleAnalysis>()
        for (const [file, text] of texts)
            modules.set(file, this.#analyzer.analyze(file, text))
        return modules
    }

    /**
     * The resolved imports of every module: `links` to the entry's own modules (`null` outside them), `paths` to any
     * file (`null` when unresolved; linked packages are attributed by it). `asked` counts the specifiers
     * sent to the child.
     */
    async link(modules: ReadonlyMap<string, ModuleAnalysis>): Promise<{
        links: ModuleLinks
        paths: ModuleLinks
        asked: number
        metadata: readonly ObservedResolutionRead[]
    }> {
        const missing = new Map<string, { from: string; specifier: string }>()
        for (const [file, analysis] of modules)
            for (const record of analysis.imports) {
                const key = keyOf(file, record.specifier)
                if (!this.#answers.has(key))
                    missing.set(key, {
                        from: file,
                        specifier: record.specifier,
                    })
            }
        if (missing.size > 0) {
            const requests = [...missing.values()].map(
                ({ from, specifier }) => ({
                    kind: 'source' as const,
                    specifier,
                    from,
                })
            )
            const answers = await this.#resolver.resolve(requests)
            const groups = new Map<readonly ResolutionRead[], MemoGroup>()
            ;[...missing.keys()].forEach((key, index) => {
                const answer = answers[index]
                if (!answer) throw new Error('Resolver answer missing')
                this.#remember(key, answer, groups)
            })
        }
        const metadata = new Map<string, ObservedResolutionRead>()
        const seen = new Set<MemoGroup>()
        const links = new Map<string, Map<string, string | null>>()
        const paths = new Map<string, Map<string, string | null>>()
        for (const [file, analysis] of modules) {
            const own = new Map<string, string | null>()
            const any = new Map<string, string | null>()
            for (const record of analysis.imports) {
                const answer = this.#answers.get(keyOf(file, record.specifier))
                if (answer && !seen.has(answer.group)) {
                    seen.add(answer.group)
                    for (const read of answer.group.metadata)
                        metadata.set(read.path, read)
                }
                const resolved = answer?.path ?? null
                any.set(record.specifier, resolved)
                own.set(
                    record.specifier,
                    resolved !== null && modules.has(resolved) ? resolved : null
                )
            }
            links.set(file, own)
            paths.set(file, any)
        }
        return {
            links,
            paths,
            asked: missing.size,
            metadata: [...metadata.values()],
        }
    }
}

const keyOf = (file: string, specifier: string): string =>
    `${file}\u0000${specifier}`
