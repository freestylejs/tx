import { readFileSync, realpathSync } from 'node:fs'
import { findPackageJSON } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { StylesheetResolver } from '@tailwind-x/session'
import { parse, type Root } from 'postcss'

/** A conservative proof over the stylesheet imports: complete, partial/uncertain, or absent. */
export class TailwindImportGraph {
    readonly #resolver = new StylesheetResolver({
        readRecorded: (_kind, file) => readFileSync(file, 'utf8'),
    })
    readonly #active = new Set<string>()
    readonly #visited = new Set<string>()
    #full = false
    #theme = false
    #utilities = false
    #uncertain = false

    inspect(root: Root, file: string): boolean | null {
        this.#visit(root, file, realpathSync(file))
        return this.#complete
            ? true
            : this.#theme || this.#utilities || this.#uncertain
              ? null
              : false
    }

    get #complete(): boolean {
        return this.#full || (this.#theme && this.#utilities)
    }

    #visit(root: Root, file: string, real: string): void {
        this.#active.add(real)
        root.walkAtRules((node) => {
            const name = node.name.toLowerCase()
            if (name === 'tailwind' || name === 'reference') {
                this.#uncertain = true
                return
            }
            if (name !== 'import') return
            const quoted = /^(["'])([^"']+)\1(?:\s|$|\/\*)/u.exec(node.params)
            const specifier = quoted?.[2]
            if (
                specifier === undefined ||
                node.name !== 'import' ||
                node.parent !== root
            ) {
                this.#uncertain = true
                return
            }
            if (
                specifier === 'tailwindcss' ||
                specifier.startsWith('tailwindcss/')
            )
                this.#providerEntry(specifier)
            else this.#follow(specifier, file)
            if (this.#complete) return false
        })
        this.#active.delete(real)
        this.#visited.add(file)
    }

    #providerEntry(specifier: string): void {
        switch (specifier.replace(/\.css$/u, '')) {
            case 'tailwindcss':
            case 'tailwindcss/index':
                this.#full = true
                break
            case 'tailwindcss/theme':
                this.#theme = true
                break
            case 'tailwindcss/utilities':
                this.#utilities = true
                break
            default:
                this.#uncertain = true
        }
    }

    #follow(specifier: string, importer: string): void {
        try {
            const file = this.#resolver.resolve(
                specifier,
                path.dirname(importer)
            )
            const real = realpathSync(file)
            if (this.#active.has(real)) {
                this.#uncertain = true
                return
            }
            if (this.#visited.has(file)) return
            // A path or package export may name a Tailwind entry without using the package's name.
            // Use its resolved package identity, not the spelling of the import or a basename alone.
            const manifest = findPackageJSON(pathToFileURL(real))
            if (manifest !== undefined) {
                const value: unknown = JSON.parse(
                    readFileSync(manifest, 'utf8')
                )
                if (
                    typeof value === 'object' &&
                    value !== null &&
                    'name' in value &&
                    value.name === 'tailwindcss'
                ) {
                    const entry = path
                        .relative(path.dirname(manifest), real)
                        .split(path.sep)
                        .join('/')
                    this.#providerEntry(`tailwindcss/${entry}`)
                    this.#visited.add(file)
                    return
                }
            }
            this.#visit(parse(readFileSync(file, 'utf8')), file, real)
        } catch {
            // Missing, unreadable, unparseable and otherwise unresolved imports do not prove absence.
            this.#uncertain = true
        }
    }
}
