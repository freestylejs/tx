import type { TxCall } from '@tailwind-x/frontend'
import {
    compareUtf8,
    type ProjectedToken,
    type ThemeMode,
    type ThemeProjection,
} from '@tailwind-x/model'
import type { TokenContract } from './contracts.ts'
import type { Assignment } from './families.ts'
import { themeVariable } from './names.ts'
import { ProjectionWriter } from './projection_writer.ts'

/** A complete Theme Family of the entry: a local `tx.createTheme()`, or a linked package's rebound family. */
export interface Family {
    /** The declaring module; a rebound family's pseudo-module (`package:<id>`) is no project file. */
    readonly module: string
    readonly call: TxCall & { readonly method: 'createTheme' }
    readonly contract: TokenContract
    /** A local family's `root` option; a package family's `producerRoot`, an offer the election may take. */
    readonly root: boolean
    readonly mode: ThemeMode
    readonly assignments: ReadonlyMap<string, Assignment>
}

/** A Theme Override's id and the runtime assignments it sets. */
export interface OverrideProjection {
    readonly id: string
    readonly assignments: readonly Assignment[]
}

/**
 * The one projection of the entry's families, local and package alike: families in contract id order, each
 * variable once, under the root's `mode`.
 */
export function projectFamilies(
    scope: string,
    families: readonly Family[],
    overrides: readonly OverrideProjection[],
    mode: ThemeMode,
    defaults: readonly string[]
): ThemeProjection {
    const seen = new Set<string>()
    const ordered = [...families].sort((left, right) =>
        compareUtf8(left.contract.id, right.contract.id)
    )
    const projected = ordered.map((family) => ({
        family,
        assignments: family.contract.leaves.flatMap((leaf) => {
            const variable = themeVariable(leaf.namespace, leaf.name)
            const assignment = family.assignments.get(variable)
            if (assignment === undefined || seen.has(variable)) return []
            seen.add(variable)
            return [assignment]
        }),
    }))
    const text = new ProjectionWriter(scope, mode, defaults).write(
        projected,
        overrides
    )
    const tokens: ProjectedToken[] = projected
        .flatMap(({ family, assignments }) =>
            assignments.map(({ leaf }) => ({
                contract: family.contract.id,
                group: leaf.group,
                path: leaf.path.join('.'),
                namespace: leaf.namespace,
                name: leaf.name,
                exposure: leaf.exposure,
            }))
        )
        .sort(
            (left, right) =>
                compareUtf8(left.namespace, right.namespace) ||
                compareUtf8(left.name, right.name)
        )
    return {
        tailwind: text.tailwind,
        values: text.values,
        tokens,
        defaultMode: mode,
    }
}

/** How a message names what a reference designated. */
export function describe(kind: string): string {
    switch (kind) {
        case 'theme':
            return 'a Theme Family'
        case 'override':
            return 'a Theme Override'
        case 'tokens':
            return 'a Token Contract'
        case 'tokenGroup':
            return 'a token group'
        case 'token':
            return 'one token'
        case 'runtime':
            return 'a value TX cannot read statically'
        default:
            return `a ${kind} value`
    }
}
