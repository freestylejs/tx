import type { Range } from '@tailwind-x/frontend'
import type { UsedClass } from '@tailwind-x/model'

/**
 * Where an entry's styles were written (session reference B, the session's `evidence`): one row per lowered class, in
 * compiler order, as an observation with no identity and no edit authority. Recorded while styles build and read per
 * declaring module; an identical observation (a style built again for a reader in another module) is kept once.
 */

/** The declaration a build is for: its `const` name and, for a `tx.create` member, the member. */
export interface StyleOrigin {
    readonly declaration: string | null
    readonly style: string | null
}

export interface EvidenceRow {
    readonly declaration: string | null
    readonly style: string | null
    /** The canonical variant path. */
    readonly path: readonly string[]
    /** The authoring key; `null` under `utilities`. */
    readonly key: string | null
    /** `verbatim` under `utilities`; `marker` for a class with no cells (`group`); otherwise `replace`. */
    readonly mode: 'replace' | 'marker' | 'verbatim'
    readonly candidate: string
    /** The class's cells, each qualified by its target when that is not the element. */
    readonly cells: readonly string[]
    /** The property assignment, in the module that wrote it (a spread style's own module). */
    readonly source: { readonly module: string; readonly range: Range }
    /** The class's string literal when it is written in place, else `null`. */
    readonly value: { readonly module: string; readonly range: Range } | null
}

export class EvidenceSink {
    readonly #rows = new Map<string, Map<string, EvidenceRow>>()

    /** Records the classes of one write of a style declared in `module`. */
    write(
        module: string,
        origin: StyleOrigin,
        write: {
            readonly key: string
            readonly range: Range
            readonly module: string
            readonly path: readonly string[]
        },
        classes: readonly {
            readonly used: UsedClass
            readonly literal: Range | null
        }[]
    ): void {
        let rows = this.#rows.get(module)
        if (!rows) this.#rows.set(module, (rows = new Map()))
        const verbatim = write.key === 'utilities'
        for (const { used, literal } of classes) {
            const cellGroups = used.fact.cells
            const cells =
                cellGroups.length === 1 && cellGroups[0]!.target === ''
                    ? cellGroups[0]!.cells
                    : cellGroups.flatMap(({ target, cells: own }) =>
                          target === ''
                              ? own
                              : own.map((cell) => `${target} ${cell}`)
                      )
            const key = verbatim ? null : write.key
            const mode = verbatim
                ? ('verbatim' as const)
                : cells.length === 0
                  ? ('marker' as const)
                  : ('replace' as const)
            const id = evidenceKey(
                origin.declaration,
                origin.style,
                write.path,
                key,
                mode,
                used.candidate,
                cells,
                write.module,
                write.range,
                literal
            )
            if (rows.has(id)) continue
            const row: EvidenceRow = {
                declaration: origin.declaration,
                style: origin.style,
                path: write.path,
                key,
                mode,
                candidate: used.candidate,
                cells,
                source: { module: write.module, range: write.range },
                value:
                    literal === null
                        ? null
                        : { module: write.module, range: literal },
            }
            rows.set(id, row)
        }
    }

    /** The rows of the styles declared in `module`, in the order they were first recorded. */
    rows(module: string): readonly EvidenceRow[] {
        return [...(this.#rows.get(module)?.values() ?? [])]
    }
}

function evidenceKey(
    declaration: string | null,
    style: string | null,
    path: readonly string[],
    key: string | null,
    mode: string,
    candidate: string,
    cells: readonly string[],
    sourceModule: string,
    sourceRange: Range,
    literal: Range | null
): string {
    const parts: string[] = [
        declaration === null ? 'n' : `s${declaration.length}:${declaration}`,
        style === null ? 'n' : `s${style.length}:${style}`,
        `p${path.length}`,
    ]
    for (const step of path) parts.push(`${step.length}:${step}`)
    parts.push(
        key === null ? 'n' : `s${key.length}:${key}`,
        mode,
        `${candidate.length}:${candidate}`,
        `c${cells.length}`
    )
    for (const cell of cells) parts.push(`${cell.length}:${cell}`)
    parts.push(
        `${sourceModule.length}:${sourceModule}`,
        `${sourceRange[0]}:${sourceRange[1]}`,
        literal === null ? 'n' : `v${literal[0]}:${literal[1]}`
    )
    return parts.join('|')
}
