import fs from 'node:fs'
import path from 'node:path'
import type { SourceEntry } from '@tailwind-x/model'
import type { TxWatchContext } from '../api/contracts.ts'
import { InputContext, providerPatterns } from './input_context.ts'

/**
 * CSS source directives in the provider's discovery coordinates. Oxide decides the actual files
 * (including its filesystem ignore rules); a watch context describes the paths a directive can add.
 * A literal is not a configured include glob: the provider scans a directory recursively.
 */
export class ProviderSources {
    readonly entries: readonly SourceEntry[]

    constructor(sources: readonly SourceEntry[]) {
        this.entries = sources.map((source) => {
            const base = path.resolve(source.base)
            const context = new InputContext(base, [source.pattern], [])
            const [pattern] = context.include
            return { ...source, base, pattern: pattern ?? source.pattern }
        })
    }

    contexts(): TxWatchContext[] {
        const negatives = this.entries.filter((source) => source.negated)
        return this.entries.flatMap((source) => {
            if (source.negated) return []
            const exclude = negatives.flatMap((other) =>
                providerPatterns(
                    path.relative(
                        source.base,
                        path.resolve(other.base, other.pattern)
                    )
                )
            )
            const context = new InputContext(
                source.base,
                [source.pattern],
                exclude
            )
            const [literal] = context.contexts()
            if (literal === undefined) return []
            const include = providerPatterns(source.pattern)
            if (include.length === 1) return [literal]
            // The literal's parent remains a watch point when the path is missing or is a file.
            // A directory can be watched directly; its descendants may not have existed at discovery.
            const target = path.resolve(source.base, source.pattern)
            const stat = statOf(target)
            return [
                {
                    ...literal,
                    directory: stat?.isDirectory()
                        ? (target as TxWatchContext['directory'])
                        : literal.directory,
                    include: stat?.isFile() ? literal.include : include,
                    ...(stat?.isFile()
                        ? {}
                        : { literalDirectory: source.pattern }),
                },
            ]
        })
    }
}

function statOf(file: string): fs.Stats | undefined {
    try {
        return fs.statSync(file, { throwIfNoEntry: false })
    } catch {
        // Planning only needs a possible watch point; the provider reports discovery failures.
        return undefined
    }
}
