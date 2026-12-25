import type { Range, ThemeValue, ThemeValues } from '@tailwind-x/frontend'
import { nearestName } from '@tailwind-x/model'
import type { ContractLeaf, TokenContract } from './contracts.ts'
import { reportCycles } from './graph.ts'
import { themeVariable } from './names.ts'
import {
    type ResolvedValue,
    resolveStaticReads,
    ScalarResolver,
    type ScalarContext,
    tokenPath,
    type ValueProblem,
} from './scalars.ts'

/** A token's value in a family or an override: one shared value, or a `[light, dark]` pair. */
export interface Assignment {
    readonly leaf: ContractLeaf
    /** The value as written, in the declaring module. */
    readonly range: Range
    readonly values:
        | readonly [shared: ResolvedValue]
        | readonly [light: ResolvedValue, dark: ResolvedValue]
}

/** The assignments of a values object, by theme variable (`--color-brand`), and the problems found. */
export interface ResolvedValues {
    readonly assignments: ReadonlyMap<string, Assignment>
    readonly problems: readonly ValueProblem[]
}

/**
 * Reads a theme values object against its Token Contract (tokens-and-themes guide "Complete Theme Families"): every
 * written key is a token or group of the contract (TX1253, with the nearest name), a complete family gives every leaf
 * a value (TX1252), a group is an object (TX1261), and a `[light, dark]` pair is only for runtime tokens (TX1254).
 * A value the frontend already reported (`invalid`) counts as given and is not checked again.
 */
export function resolveValues(
    context: ScalarContext,
    contract: TokenContract,
    values: ThemeValues,
    complete: boolean
): ResolvedValues {
    const problems: ValueProblem[] = []
    const resolver = new ScalarResolver(context, contract, problems)
    const assignments = new Map<string, Assignment>()
    const given = new Set<string>()

    const visit = (node: ThemeValues, path: readonly string[]): void => {
        const names = contract.children(path) ?? []
        for (const entry of node.entries) {
            const segment = entry.name.value
            const next = [...path, segment]
            const leaf = contract.leaf(next)
            if (leaf === undefined && !names.includes(segment)) {
                const nearest = nearestName(segment, names)
                const written = next.join('.')
                problems.push({
                    code: 'TX1253',
                    message: `${written} is not a token of ${contract.id}.${nearest === undefined ? '' : ` Did you mean ${[...path, nearest].join('.')}?`}`,
                    range: entry.name.range,
                    fields: {
                        tokenPath: next,
                        ...(nearest === undefined
                            ? {}
                            : {
                                  suggestedResolution: `Did you mean ${[...path, nearest].join('.')}?`,
                              }),
                    },
                })
                continue
            }
            if (leaf !== undefined) {
                given.add(themeVariable(leaf.namespace, leaf.name))
                const assignment = assign(leaf, entry.value)
                if (assignment !== null)
                    assignments.set(
                        themeVariable(leaf.namespace, leaf.name),
                        assignment
                    )
                continue
            }
            if (entry.value.kind === 'invalid') {
                for (const below of contract.leaves)
                    if (startsWith([below.group, ...below.path], next))
                        given.add(themeVariable(below.namespace, below.name))
                continue
            }
            if (entry.value.kind !== 'values') {
                problems.push({
                    code: 'TX1261',
                    message: `${next.join('.')} is a group of ${contract.id}: give it an object of its tokens.`,
                    range: entry.value.range,
                    fields: { tokenPath: next },
                })
                continue
            }
            visit(entry.value, next)
        }
    }

    const assign = (
        leaf: ContractLeaf,
        value: ThemeValue
    ): Assignment | null => {
        if (value.kind === 'invalid') return null
        if (value.kind === 'pair') {
            if (leaf.exposure !== 'runtime') {
                problems.push({
                    code: 'TX1254',
                    message: `${tokenPath(leaf)} is a ${leaf.exposure} token (${leaf.namespace}): it takes one value for every mode, not [light, dark].`,
                    range: value.range,
                    fields: { namespace: leaf.namespace, tokenPath: leaf.path },
                })
                return null
            }
            const light = resolver.resolve(leaf, value.light)
            const dark = resolver.resolve(leaf, value.dark)
            return light === null || dark === null
                ? null
                : { leaf, range: value.range, values: [light, dark] }
        }
        const shared = resolver.resolve(leaf, value)
        return shared === null
            ? null
            : { leaf, range: value.range, values: [shared] }
    }

    visit(values, [])
    if (complete) reportMissing(contract, given, values.range, problems)
    // Cycles first: a cyclic build-static token has no static value and is dropped by `settleReads`.
    reportCycles(assignments, problems)
    return {
        assignments: settleReads(assignments, context.surface.prefix, problems),
        problems,
    }
}

const startsWith = (path: readonly string[], prefix: readonly string[]) =>
    prefix.every((segment, index) => path[index] === segment)

/** TX1252: the leaves a complete family leaves without a value, in one diagnostic at the values object. */
function reportMissing(
    contract: TokenContract,
    given: ReadonlySet<string>,
    range: Range,
    problems: ValueProblem[]
): void {
    const missing = contract.leaves.filter(
        (leaf) => !given.has(themeVariable(leaf.namespace, leaf.name))
    )
    if (missing.length === 0) return
    const paths = missing.map(tokenPath)
    problems.push({
        code: 'TX1252',
        message: `Incomplete theme: ${paths.slice(0, 5).join(', ')}${paths.length > 5 ? `, and ${paths.length - 5} more` : ''} ${paths.length === 1 ? 'has' : 'have'} no value.`,
        range,
        fields: {
            tokenPath: missing[0]!.path,
            namespace: missing[0]!.namespace,
            details: { missing: paths },
            suggestedResolution: `Add ${paths[0]} to the theme, or use tx.createThemeOverride() for a partial theme.`,
        },
    })
}

/**
 * Settles the reads of build-static and resource tokens. A runtime token reads one as `var()` of its prefixed
 * theme variable. A build-static or resource token takes the read token's value itself, because `@theme` values reach
 * media and container queries, which cannot read `var()`. Reading a runtime token there is TX1254: its value would
 * depend on the mode.
 */
function settleReads(
    assignments: ReadonlyMap<string, Assignment>,
    prefix: string | null,
    problems: ValueProblem[]
): Map<string, Assignment> {
    const prefixed = (variable: string) =>
        prefix === null ? variable : `--${prefix}-${variable.slice(2)}`
    const settled = new Map<string, string | null>()
    const visiting = new Set<string>()
    /** The static value of a build-static token, its own reads substituted; `null` when it cannot have one. */
    const staticValue = (variable: string): string | null => {
        if (settled.has(variable)) return settled.get(variable)!
        const assignment = assignments.get(variable)
        // A cycle is TX1258's, a missing token TX1259's: neither is reported here again.
        if (assignment === undefined || visiting.has(variable)) return null
        visiting.add(variable)
        let failed = false
        const css = resolveStaticReads(assignment.values[0].css, (read) => {
            const value = staticValue(read)
            if (value === null) failed = true
            return value ?? ''
        })
        visiting.delete(variable)
        const result = failed ? null : css
        settled.set(variable, result)
        return result
    }
    const out = new Map<string, Assignment>()
    for (const [variable, assignment] of assignments) {
        const leaf = assignment.leaf
        if (leaf.exposure === 'runtime') {
            const read = (value: ResolvedValue): ResolvedValue => ({
                ...value,
                css: resolveStaticReads(
                    value.css,
                    (name) => `var(${prefixed(name)})`
                ),
            })
            const [first, second] = assignment.values
            out.set(variable, {
                ...assignment,
                values:
                    second === undefined
                        ? [read(first)]
                        : [read(first), read(second)],
            })
            continue
        }
        const runtime = assignment.values[0].reads.find(
            (read) => assignments.get(read)?.leaf.exposure === 'runtime'
        )
        if (runtime !== undefined) {
            problems.push({
                code: 'TX1254',
                message: `${tokenPath(leaf)} is a ${leaf.exposure} token: it cannot read ${runtime}, a runtime token whose value can change with the mode. Write its value, or read a build-static token.`,
                range: assignment.range,
                fields: { namespace: leaf.namespace, tokenPath: leaf.path },
            })
            continue
        }
        const css = staticValue(variable)
        if (css === null) continue
        out.set(variable, {
            ...assignment,
            values: [{ ...assignment.values[0], css }],
        })
    }
    return out
}
