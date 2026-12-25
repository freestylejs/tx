import type { StageTiming } from '@tailwind-x/session'
import type { CliContext } from '../program.ts'

/** A repeatable option's accumulator (`--entry a --entry b`). */
export const collect = (value: string, previous: readonly string[]) => [
    ...previous,
    value,
]

/** `--verbose`: one stderr line per stage, then the wall time (I15: stages sum to at most it). */
export function printStages(
    run: { readonly stages: readonly StageTiming[]; readonly wallMs: number },
    context: CliContext
): void {
    for (const stage of run.stages) {
        const notes = Object.entries(stage.notes)
            .map(([name, value]) => `${name} ${value}`)
            .join(', ')
        context.io.stderr(
            `tx: stage ${stage.stage} ${stage.ms.toFixed(1)} ms${notes ? ` (${notes})` : ''}\n`
        )
    }
    context.io.stderr(`tx: total ${run.wallMs.toFixed(1)} ms\n`)
}
