import {
    compareUtf8,
    type PackageExport,
    packageNameOf,
} from '@tailwind-x/model'
import type { PackageModuleSource } from './package_source.ts'

/** Names imported from other packages: package → its names, or `'*'` for all of them. */
export type ImportedNames = Map<string, Set<string> | '*'>

/** What the index routes (library reference G): each name's modules, the package-wide imports, shard edges. */
export interface ExportMap {
    readonly exports: Readonly<Record<string, PackageExport>>
    readonly imports: Readonly<Record<string, '*' | readonly string[]>>
    /** Each shard module's nearest shard modules through its static closure, UTF-8 order. */
    readonly dependencies: ReadonlyMap<string, readonly string[]>
}

/**
 * The producer's export map. A name maps to the shard modules in the static closure of the modules that declare it
 * (re-exports followed to the declaration, so a barrel `index.ts` adds nothing), and to what that closure imports from
 * other packages. Every import form is an edge: static, side-effect, a literal `import()` or `require()`. A closure
 * holding an opaque `import(x)` maps the name to every shard and the package-wide imports. Names are package-wide.
 */
export class PackageExportMap {
    readonly #modules: ReadonlyMap<string, PackageModuleSource>
    readonly #shards: ReadonlySet<string>
    readonly #self: string

    constructor(
        modules: readonly PackageModuleSource[],
        shards: ReadonlySet<string>,
        packageName: string
    ) {
        this.#modules = new Map(
            modules.map((module) => [module.moduleId, module])
        )
        this.#shards = shards
        this.#self = packageName
    }

    build(): ExportMap {
        const packageWide: ImportedNames = new Map()
        for (const module of this.#modules.values())
            merge(packageWide, this.#external(module))
        const allShards = [...this.#shards].sort(compareUtf8)
        const names = new Set<string>()
        for (const module of this.#modules.values())
            for (const record of module.exports)
                if (record.name !== '*') names.add(record.name)
        const exports: Record<string, PackageExport> = Object.fromEntries(
            [...names].sort(compareUtf8).map((name) => {
                const declared = new Set<string>()
                const external: ImportedNames = new Map()
                for (const module of this.#modules.values())
                    if (module.exports.some((record) => record.name === name))
                        this.#declaring(
                            module.moduleId,
                            name,
                            declared,
                            external,
                            new Set()
                        )
                const closure = this.#closure([...declared])
                if (
                    [...closure].some(
                        (id) => this.#modules.get(id)!.opaqueImports
                    )
                ) {
                    return [
                        name,
                        {
                            modules: allShards,
                            imports: plain(packageWide),
                        },
                    ]
                }
                for (const id of closure)
                    merge(external, this.#external(this.#modules.get(id)!))
                return [
                    name,
                    {
                        modules: [...closure]
                            .filter((id) => this.#shards.has(id))
                            .sort(compareUtf8),
                        imports: plain(external),
                    },
                ]
            })
        )
        return {
            exports,
            imports: plain(packageWide),
            dependencies: new Map(
                allShards.map((id) => [id, this.#nearestShards(id)])
            ),
        }
    }

    /** The modules that declare `name` as seen from `moduleId`, following re-exports; other packages it comes from. */
    #declaring(
        moduleId: string,
        name: string,
        declared: Set<string>,
        external: ImportedNames,
        seen: Set<string>
    ): void {
        const key = `${moduleId}\0${name}`
        const module = this.#modules.get(moduleId)
        if (module === undefined || seen.has(key)) return
        seen.add(key)
        const direct = module.exports.filter((record) => record.name === name)
        const through =
            direct.length > 0
                ? direct
                : module.exports.filter((record) => record.name === '*')
        for (const record of through) {
            if (record.kind === 'local') {
                declared.add(moduleId)
                continue
            }
            const specifier = module.imports[record.import]?.specifier
            if (specifier === undefined) continue
            const target = module.resolved.get(specifier) ?? null
            const imported =
                record.imported === '*' && record.name === '*'
                    ? name
                    : record.imported
            if (target === null) {
                const other = packageNameOf(specifier)
                if (other !== null && other !== this.#self)
                    add(external, other, imported === '*' ? '*' : [imported])
            } else if (imported === '*') declared.add(target)
            else this.#declaring(target, imported, declared, external, seen)
        }
    }

    /** `start` and every project module it reaches through any import form. */
    #closure(start: readonly string[]): Set<string> {
        const seen = new Set<string>()
        const pending = [...start]
        for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
            if (seen.has(id)) continue
            seen.add(id)
            pending.push(...this.#targets(id))
        }
        return seen
    }

    /** The nearest shard modules `id` reaches: the walk stops at each shard it meets. */
    #nearestShards(id: string): string[] {
        const found = new Set<string>()
        const seen = new Set<string>([id])
        const pending = this.#targets(id)
        for (
            let next = pending.pop();
            next !== undefined;
            next = pending.pop()
        ) {
            if (seen.has(next)) continue
            seen.add(next)
            if (this.#shards.has(next)) found.add(next)
            else pending.push(...this.#targets(next))
        }
        return [...found].sort(compareUtf8)
    }

    #targets(id: string): string[] {
        const module = this.#modules.get(id)
        if (module === undefined) return []
        return [...module.resolved.values()].filter(
            (target): target is string => target !== null
        )
    }

    /** What one module imports from other packages, by form: names, or `'*'` for a namespace or an unbound import. */
    #external(module: PackageModuleSource): ImportedNames {
        const out: ImportedNames = new Map()
        module.imports.forEach((record, index) => {
            if (module.resolved.get(record.specifier) !== null) return
            const other = packageNameOf(record.specifier)
            if (other === null || other === this.#self) return
            if (record.form !== 'static' || record.namespace !== null) {
                add(out, other, '*')
                return
            }
            if (record.names.length > 0) {
                add(
                    out,
                    other,
                    record.names.map((name) => name.imported)
                )
                return
            }
            // A re-export source: its names are the exports that read it.
            for (const reexport of module.exports)
                if (reexport.kind === 'reexport' && reexport.import === index)
                    add(
                        out,
                        other,
                        reexport.imported === '*' ? '*' : [reexport.imported]
                    )
        })
        return out
    }
}

function add(
    into: ImportedNames,
    name: string,
    names: '*' | readonly string[]
): void {
    const known = into.get(name)
    if (known === '*') return
    if (names === '*') {
        into.set(name, '*')
        return
    }
    const set = known ?? new Set<string>()
    for (const item of names) set.add(item)
    into.set(name, set)
}

function merge(into: ImportedNames, from: ImportedNames): void {
    for (const [name, names] of from)
        add(into, name, names === '*' ? '*' : [...names])
}

function plain(names: ImportedNames): Record<string, '*' | readonly string[]> {
    return Object.fromEntries(
        [...names.keys()].sort(compareUtf8).map((name) => {
            const value = names.get(name)!
            return [name, value === '*' ? '*' : [...value].sort(compareUtf8)]
        })
    )
}
