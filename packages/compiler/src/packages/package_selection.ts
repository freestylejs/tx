import path from 'node:path'
import type { ImportRecord, ModuleAnalysis } from '@tailwind-x/frontend'
import {
    compareUtf8,
    packageNameOf,
    type PackageStyleContract,
    type TxDiagnostic,
} from '@tailwind-x/model'
import type { ModuleLinks } from '../designator.ts'
import type { PackageContracts } from '../package_contracts.ts'
import {
    isInside,
    type LinkedPackage,
    type PackageUse,
} from './linked_package.ts'

type Names = Set<string> | '*'

// A side-effect import of a stylesheet is not a module import (configuration "Which library CSS ships").
const STYLESHEET = new Set([
    '.css',
    '.scss',
    '.sass',
    '.less',
    '.styl',
    '.pcss',
    '.postcss',
])

/**
 * Which shards of each configured package an entry loads (library reference G, configuration "Which library
 * CSS ships"): the modules the index's `exports` lists for the names the entry's sources import, or every module for
 * an import that names none (namespace, `export *`, a script side-effect import, `import()`, `require()`, a name the
 * index does not list, a source TX does not parse whose text names the package); then each name's imports of other
 * configured packages, to a fixpoint; then each selected shard's dependencies. TX1610: a package that selects nothing.
 */
export class PackageSelection {
    readonly #packages: readonly LinkedPackage[]
    readonly #byName: ReadonlyMap<string, LinkedPackage>

    constructor(packages: readonly LinkedPackage[]) {
        this.#packages = packages
        this.#byName = new Map(packages.map((linked) => [linked.name, linked]))
    }

    /** The configured package an import belongs to: by its specifier, else by where it resolves. */
    attribute(
        specifier: string,
        resolved: string | null
    ): LinkedPackage | undefined {
        const name = packageNameOf(specifier)
        const named = name === null ? undefined : this.#byName.get(name)
        if (named !== undefined || resolved === null) return named
        return this.#packages.find((linked) => isInside(linked.root, resolved))
    }

    /** The compiler's port to the packages' Style Contracts: an import attributed as `attribute` does. */
    contracts(paths: ModuleLinks): PackageContracts {
        return {
            contract: (fromModule, specifier, exportName) =>
                contractOf(
                    this.attribute(
                        specifier,
                        paths.get(fromModule)?.get(specifier) ?? null
                    ),
                    exportName
                ),
        }
    }

    select(
        modules: ReadonlyMap<string, ModuleAnalysis>,
        paths: ModuleLinks,
        others: ReadonlyMap<string, string>
    ): { uses: PackageUse[]; diagnostics: TxDiagnostic[] } {
        const names = new Map<string, Names>()
        for (const [file, analysis] of modules)
            analysis.imports.forEach((record, index) => {
                const linked = this.attribute(
                    record.specifier,
                    paths.get(file)?.get(record.specifier) ?? null
                )
                if (linked !== undefined)
                    add(names, linked.name, namesOf(record, index, analysis))
            })
        for (const text of others.values())
            for (const linked of this.#packages)
                if (text.includes(linked.name)) add(names, linked.name, '*')
        this.#fixpoint(names)
        const uses: PackageUse[] = []
        const diagnostics: TxDiagnostic[] = []
        for (const linked of this.#packages) {
            const selected = names.get(linked.name)
            const roots =
                selected === undefined
                    ? []
                    : selected === '*'
                      ? Object.keys(linked.index.modules)
                      : [...selected].flatMap(
                            (name) => linked.index.exports[name]?.modules ?? []
                        )
            uses.push({ linked, modules: closure(linked, roots) })
            if (selected === undefined)
                diagnostics.push({
                    code: 'TX1610',
                    message: `The linked package ${linked.name} selects no module: no source of this entry imports it, so none of its component CSS ships. Its tokens and themes still apply.`,
                    suggestedResolution: `Import a name from ${linked.name} in a source of this entry, or add import "${linked.name}" to ship the whole package.`,
                })
        }
        return { uses, diagnostics }
    }

    /** A name the index does not list widens to the whole package; each name adds its imports of configured packages. */
    #fixpoint(names: Map<string, Names>): void {
        const processed = new Set<string>()
        for (let changed = true; changed;) {
            changed = false
            for (const [packageName, selected] of names) {
                const linked = this.#byName.get(packageName)!
                for (const name of selected === '*' ? ['*'] : [...selected]) {
                    const key = `${packageName}\0${name}`
                    if (processed.has(key)) continue
                    processed.add(key)
                    changed = true
                    const imports =
                        name === '*'
                            ? linked.index.imports
                            : linked.index.exports[name]?.imports
                    if (imports === undefined) {
                        add(names, packageName, '*')
                        continue
                    }
                    for (const [other, imported] of Object.entries(imports))
                        if (this.#byName.has(other))
                            add(
                                names,
                                other,
                                imported === '*' ? '*' : new Set(imported)
                            )
                }
            }
        }
    }
}

/** The names one import takes from its package. */
function namesOf(
    record: ImportRecord,
    index: number,
    analysis: ModuleAnalysis
): Names {
    if (record.form === 'side-effect')
        return STYLESHEET.has(path.extname(record.specifier).toLowerCase())
            ? new Set()
            : '*'
    if (record.form !== 'static' || record.namespace !== null) return '*'
    if (record.names.length > 0)
        return new Set(record.names.map((name) => name.imported))
    // A re-export source: the names are those its re-exports read.
    const names = new Set<string>()
    for (const reexport of analysis.exports)
        if (reexport.kind === 'reexport' && reexport.import === index) {
            if (reexport.imported === '*') return '*'
            names.add(reexport.imported)
        }
    return names
}

function add(
    into: Map<string, Names>,
    packageName: string,
    names: Names
): void {
    const known = into.get(packageName)
    if (known === '*') return
    if (names === '*') {
        into.set(packageName, '*')
        return
    }
    if (names.size === 0 && known === undefined) return
    into.set(packageName, new Set([...(known ?? []), ...names]))
}

/** `roots` and every module their dependency lists reach (a cycle is fine: a set walk). */
function closure(linked: LinkedPackage, roots: readonly string[]): Set<string> {
    const seen = new Set<string>()
    const pending = [...roots]
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
        if (seen.has(id) || linked.index.modules[id] === undefined) continue
        seen.add(id)
        pending.push(...linked.index.modules[id]!.dependencies)
    }
    return new Set([...seen].sort(compareUtf8))
}

/** The contract a package exports under `exportName`, from the modules its index lists for the name. */
function contractOf(
    linked: LinkedPackage | undefined,
    exportName: string
): PackageStyleContract | undefined {
    if (linked === undefined) return undefined
    const serving = new Set(linked.index.exports[exportName]?.modules ?? [])
    const named = linked.contracts.filter(
        (contract) => contract.exportName === exportName
    )
    return named.find((contract) => serving.has(contract.module)) ?? named[0]
}
