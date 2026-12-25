/**
 * Which file a relative or absolute import chose, as facts the session can check without resolving again (architecture §6
 * reload): each name Node tries before the one it took, absent (or no file) then, and the name it took with where that
 * leads. A link pointed elsewhere, also at a file of the same bytes whose own relative imports lead elsewhere, an
 * earlier name created since (`./palette` finding `palette.js` before `palette.json`), or a name that became a link,
 * changes one of these facts although every module keeps its bytes.
 */
import Module from 'node:module'
import path from 'node:path'
import type { FileFacts } from '../host/file_facts.ts'

/** A read-set entry of a binding: `[kind, absolute path, digest]`. */
export type BindingFact = readonly [
    kind: 'exists' | 'link' | 'manifest',
    file: string,
    digest: string | null,
]

/** The extensions `require` tries, in its order, the registered ones included; `import` tries none. */
function extensions(): readonly string[] {
    const registry = Module as unknown as {
        readonly _extensions: Readonly<Record<string, unknown>>
    }
    // oxlint-disable-next-line no-underscore-dangle -- Node's own registry of require extensions
    return Object.keys(registry._extensions)
}

/**
 * The binding of `named` (the path an import's specifier names) to `real` (the real path of the module it resolved
 * to), walking Node's candidates in its order, each one tried before the chosen one recorded by its presence: the name,
 * the name with each extension; for a directory, its `package.json` (recorded by its bytes) and the file its `main`
 * names (itself, with each extension, its `index`), then the directory's own `index`.
 */
export function bindingOf(
    named: string,
    real: string,
    facts: FileFacts
): readonly BindingFact[] {
    return new BindingWalk(facts, facts.realOf(real) ?? real).of(named)
}

class BindingWalk {
    readonly #facts: FileFacts
    readonly #target: string
    readonly #suffixes = extensions()
    readonly #tried: BindingFact[] = []

    constructor(facts: FileFacts, target: string) {
        this.#facts = facts
        this.#target = target
    }

    of(named: string): readonly BindingFact[] {
        const chosen =
            this.#first(this.#withSuffixes(named)) ?? this.#directory(named)
        return chosen === null ? this.#tried : [...this.#tried, chosen]
    }

    /** A directory's choice: its manifest's `main` first, then its own `index`. */
    #directory(dir: string): BindingFact | null {
        if (this.#facts.presence(dir) !== 'directory') return null
        const manifest = path.join(dir, 'package.json')
        this.#tried.push(['manifest', manifest, this.#facts.content(manifest)])
        const main = mainOf(this.#facts.text(manifest))
        const fromMain =
            main === null
                ? null
                : this.#first([
                      ...this.#withSuffixes(path.resolve(dir, main)),
                      ...this.#indexes(path.resolve(dir, main)),
                  ])
        return fromMain ?? this.#first(this.#indexes(dir))
    }

    /** The first of `candidates` that is the target, as its `link` fact; every one before it is recorded tried. */
    #first(candidates: readonly string[]): BindingFact | null {
        for (const candidate of candidates) {
            const presence = this.#facts.presence(candidate)
            if (
                presence === 'file' &&
                this.#facts.realOf(candidate) === this.#target
            )
                return ['link', candidate, this.#facts.link(candidate)]
            this.#tried.push(['exists', candidate, presence])
        }
        return null
    }

    #withSuffixes(file: string): readonly string[] {
        return [file, ...this.#suffixes.map((suffix) => file + suffix)]
    }

    #indexes(dir: string): readonly string[] {
        return this.#suffixes.map((suffix) => path.join(dir, `index${suffix}`))
    }
}

/** A manifest's `main`, when it names one; a leading byte-order mark is no part of it, as Node reads it. */
function mainOf(text: string | null): string | null {
    if (text === null) return null
    try {
        const main = (JSON.parse(text.replace(/^﻿/u, '')) as { main?: unknown })
            .main
        return typeof main === 'string' && main !== '' ? main : null
    } catch {
        return null
    }
}
