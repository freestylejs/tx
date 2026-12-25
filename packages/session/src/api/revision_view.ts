import path from 'node:path'
import { ModuleAnalyzer, SourceText } from '@tailwind-x/frontend'
import { compareUtf8, sha256, TxError } from '@tailwind-x/model'
import type { EntryRevision } from '../pipeline/entry_pipeline.ts'
import { isModuleFile } from '../project/source_files.ts'
import { residualOf } from '../transform/residual.ts'
import type {
    TxDigest,
    TxFileEvidence,
    TxTransformRequest,
    TxTransformResult,
} from './contracts.ts'
import { fileEvidence, registerSnapshot } from './evidence.ts'
import { fileId } from './snapshot.ts'
import type { Committed } from './transition.ts'

/** Reads a module no entry compiles, only to refuse live `tx` use in it. */
const ANALYZER = new ModuleAnalyzer()

/**
 * A revision as the session API answers over it (session reference B, C3): its CSS, its transforms and its evidence. The
 * committed revision and a proposed one answer through the same view, so a proposal's answers are the session's for
 * the revision `apply` would commit.
 */
export class RevisionView {
    readonly #root: string
    readonly #revision: Committed

    constructor(root: string, revision: Committed) {
        this.#root = root
        this.#revision = revision
        registerSnapshot(revision.snapshot, revision.entries)
    }

    css(entryId: string): string {
        const entry = this.#revision.entries.get(entryId)
        if (entry === undefined)
            throw new TxError('TX0001', `there is no entry ${entryId}`, {
                entryId,
            })
        return entry.css
    }

    /**
     * The residual of a module the revision compiles, or `null` when no entry compiles it. `input.source` must be the
     * bytes the revision recorded for the file (TX0001 otherwise). Live `tx` use in a project module no entry compiles is
     * refused with TX1003: it would run without its compile.
     */
    transform(input: TxTransformRequest): TxTransformResult | null {
        const file = path.resolve(this.#root, input.file)
        const owners = [...this.#revision.entries.values()].filter(
            (entry) => entry.texts.has(file) && entry.program.files.has(file)
        )
        const owner = owners[0]
        if (owner === undefined) {
            this.#refuseUncompiled(file, input.source)
            return null
        }
        const text = owner.texts.get(file)!
        if (input.source !== text)
            throw new TxError(
                'TX0001',
                `${path.relative(this.#root, file)} is not the bytes revision ${this.#revision.snapshot.revision} read`,
                {
                    location: { file, line: 1, column: 1 },
                    suggestedResolution:
                        'Transform the bytes the revision read, or wait for the next revision.',
                }
            )
        const residual = residualOf(file, text, owner.program.files.get(file)!)
        return {
            ...counts(owner, file),
            code: residual.code,
            map:
                input.sourceMap && residual.map !== null
                    ? JSON.stringify(residual.map)
                    : null,
            entryIds: owners.map((entry) => entry.spec.id).sort(compareUtf8),
            revision: this.#revision.snapshot.revision,
            inputDigest: sha256(input.source) as TxDigest,
            outputFile:
                input.outputFile === undefined
                    ? null
                    : fileId(path.resolve(this.#root, input.outputFile)),
        }
    }

    evidence(file: string): TxFileEvidence | null {
        return fileEvidence(this.#revision.snapshot, this.#root, file)
    }

    /** TX1003 for a project module with `tx` calls that no entry compiles; nothing for any other file. */
    #refuseUncompiled(file: string, source: string): void {
        const relative = path.relative(this.#root, file)
        if (
            !isModuleFile(file) ||
            relative.startsWith('..') ||
            path.isAbsolute(relative) ||
            relative.split(path.sep).includes('node_modules')
        )
            return
        const call = ANALYZER.analyze(file, source).calls[0]
        if (call === undefined) return
        const at = new SourceText(source).position(call.range[0])
        throw new TxError(
            'TX1003',
            `tx.${call.method}() runs in ${relative.split(path.sep).join('/')}, which no entry compiles`,
            {
                location: { file, line: at.line, column: at.column },
                suggestedResolution:
                    "Add the file to an entry's include, or move the TX declaration into a file an entry compiles.",
            }
        )
    }
}

/**
 * How a module's residual was made: a site folded to literal text (`foldedCalls`), or a site that keeps a slice of the
 * source for the runtime (`boundHandles`).
 */
function counts(entry: EntryRevision, file: string) {
    let foldedCalls = 0
    let boundHandles = 0
    for (const edit of entry.program.files.get(file)?.edits ?? [])
        if (edit.parts.every((part) => typeof part === 'string'))
            foldedCalls += 1
        else boundHandles += 1
    return { foldedCalls, boundHandles }
}
