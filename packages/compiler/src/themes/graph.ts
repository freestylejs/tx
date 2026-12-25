import { compareUtf8 } from '@tailwind-x/model'
import type { Assignment } from './families.ts'
import type { ValueProblem } from './scalars.ts'

/**
 * Derived tokens form two effective graphs, one per color mode (tokens-and-themes guide "Derived tokens"): a shared
 * value reads in both, a pair's light value in light and its dark value in dark. Each must be acyclic (TX1258); a cycle
 * that exists in one mode only is still one. Custom properties may read forward, so order is not constrained.
 */
export function reportCycles(
    assignments: ReadonlyMap<string, Assignment>,
    problems: ValueProblem[]
): void {
    const reported = new Set<string>()
    for (const mode of [0, 1] as const) {
        const edges = new Map<string, readonly string[]>()
        for (const [variable, assignment] of assignments) {
            const value = assignment.values[mode] ?? assignment.values[0]
            edges.set(
                variable,
                [...new Set(value.reads)]
                    .filter((read) => assignments.has(read))
                    .sort(compareUtf8)
            )
        }
        const state = new Map<string, 'open' | 'done'>()
        const stack: string[] = []
        const visit = (node: string): void => {
            const seen = state.get(node)
            if (seen === 'done') return
            if (seen === 'open') {
                const cycle = [...stack.slice(stack.indexOf(node)), node]
                const id = cycle.slice(0, -1).sort(compareUtf8).join(' ')
                if (reported.has(id)) return
                reported.add(id)
                const owner = assignments.get(node)!
                problems.push({
                    code: 'TX1258',
                    message: `Cyclic token dependency in ${mode === 0 ? 'light' : 'dark'} mode: ${cycle.join(' -> ')}.`,
                    range: owner.range,
                    fields: {
                        namespace: owner.leaf.namespace,
                        tokenPath: owner.leaf.path,
                        dependencyChain: cycle,
                        details: { mode: mode === 0 ? 'light' : 'dark' },
                    },
                })
                return
            }
            state.set(node, 'open')
            stack.push(node)
            for (const next of edges.get(node) ?? []) visit(next)
            stack.pop()
            state.set(node, 'done')
        }
        for (const node of [...edges.keys()].sort(compareUtf8)) visit(node)
    }
}
