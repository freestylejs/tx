import path from 'node:path'
import { type Range, SourceText } from '@tailwind-x/frontend'
import { compareUtf8, sha256, TxError } from '@tailwind-x/model'
import type { EntryRevision } from '../pipeline/entry_pipeline.ts'
import type {
    TxDigest,
    TxFileEvidence,
    TxProjectSnapshot,
    TxSourceRange,
    TxSourceRef,
    TxStyleEvidenceRow,
} from './contracts.ts'
import { fileId } from './snapshot.ts'

/** The entry revisions behind each snapshot this package built: what `fileEvidence` reads. */
const REVISIONS = new WeakMap<
    TxProjectSnapshot,
    ReadonlyMap<string, EntryRevision>
>()

/** Records the entry revisions a snapshot was built from. */
export function registerSnapshot(
    snapshot: TxProjectSnapshot,
    entries: ReadonlyMap<string, EntryRevision>
): void {
    REVISIONS.set(snapshot, entries)
}

/** Embedded frontends analyze virtual scripts: their ranges are not the file's coordinates (session reference B2). */
const EMBEDDED = new Set(['.vue', '.svelte', '.astro', '.mdx'])

/**
 * Where the styles of `file` were written in a snapshot's revision (session reference B): the one implementation behind
 * `session.evidence`, a proposal's `evidence` and `tx check --explain`. It reads no file: every digest is that of the
 * bytes the revision analyzed. `null` when no entry compiles the file, or an embedded frontend owns it.
 */
export function fileEvidence(
    snapshot: TxProjectSnapshot,
    rootDirectory: string,
    file: string
): TxFileEvidence | null {
    const entries = REVISIONS.get(snapshot)
    if (entries === undefined)
        throw new TxError(
            'TX0001',
            'fileEvidence takes a snapshot of a tailwind-x session'
        )
    const id = path.resolve(rootDirectory, file)
    if (EMBEDDED.has(path.extname(id))) return null
    const owners = [...entries.values()]
        .filter((entry) => entry.program.files.has(id) && entry.texts.has(id))
        .sort((left, right) => compareUtf8(left.spec.id, right.spec.id))
    const first = owners[0]
    if (first === undefined) return null
    const texts = new Texts(owners)
    const rows: TxStyleEvidenceRow[] = []
    const dependencies = new Set<string>()
    for (const entry of owners) {
        for (const row of entry.program.files.get(id)!.evidence)
            rows.push({
                entryId: entry.spec.id,
                declarationName: row.declaration,
                styleName: row.style,
                path: row.path,
                key: row.key,
                mode: row.mode,
                candidate: row.candidate,
                cells: row.cells,
                source: texts.ref(row.source.module, row.source.range),
                value:
                    row.value === null
                        ? null
                        : texts.ref(row.value.module, row.value.range),
            })
        for (const target of entry.links.get(id)?.values() ?? [])
            if (target !== null && entry.texts.has(target))
                dependencies.add(target)
    }
    return {
        file: fileId(id),
        sourceDigest: texts.digest(id),
        entries: owners.map((entry) => entry.spec.id),
        rows,
        ownedSpans: (first.modules.get(id)?.owned ?? []).map((range) =>
            texts.range(id, range)
        ),
        dependencies: [...dependencies].sort(compareUtf8).map(fileId),
    }
}

/** The analyzed bytes of the owners' modules, each read once into its coordinates. */
class Texts {
    readonly #owners: readonly EntryRevision[]
    readonly #texts = new Map<string, { text: SourceText; digest: TxDigest }>()

    constructor(owners: readonly EntryRevision[]) {
        this.#owners = owners
    }

    digest(module: string): TxDigest {
        return this.#of(module).digest
    }

    range(module: string, range: Range): TxSourceRange {
        return this.#of(module).text.range(range[0], range[1])
    }

    ref(module: string, range: Range): TxSourceRef {
        return {
            file: fileId(module),
            sourceDigest: this.digest(module),
            range: this.range(module, range),
        }
    }

    #of(module: string) {
        let known = this.#texts.get(module)
        if (known === undefined) {
            const text = this.#owners
                .map((entry) => entry.texts.get(module))
                .find((value) => value !== undefined)
            if (text === undefined)
                throw new TxError(
                    'TX0001',
                    `the revision did not analyze ${module}`
                )
            known = {
                text: new SourceText(text),
                digest: sha256(text) as TxDigest,
            }
            this.#texts.set(module, known)
        }
        return known
    }
}
