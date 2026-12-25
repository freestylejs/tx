import { mergeAssignments } from './cells.ts'
import {
    type IdentityNode,
    lookupIdentity,
    storeIdentity,
} from './identity_cache.ts'
import type {
    ResidualStyleBundle,
    ResidualStyleHandle,
} from './residual_types.ts'
import { compareUtf8Bytes } from './utf8.ts'

export {
    type MergeAssignment,
    type MergeClass,
    mergeAssignments,
} from './cells.ts'
export type {
    ResidualStyleBundle,
    ResidualStyleHandle,
} from './residual_types.ts'

export interface ResidualVariableBinding {
    readonly __txVariable: 1
    readonly name: `--${string}`
    readonly value: string | number
}

export type ResidualStyleInput =
    | ResidualStyleHandle
    | ResidualVariableBinding
    | false
    | null
    | undefined
    | readonly ResidualStyleInput[]

export interface ResidualResolvedProps {
    readonly className: string
    readonly style?: Readonly<Record<`--${string}`, string | number>>
}

// The runtime trusts its types. The compiler generated every handle and
// variable binding, and the public types admit only those, of one entry,
// with variable bindings only in `props`. So nothing here re-checks them.

interface ResidualTag {
    readonly __txStyle?: number
    readonly __txVariable?: number
}

const isGenerated = (
    value: unknown
): value is ResidualStyleHandle | ResidualVariableBinding =>
    (value as ResidualTag | null)?.__txStyle === 1 ||
    (value as ResidualTag | null)?.__txVariable === 1

/**
 * The generated values of a call, in order. Nested arrays are walked; any
 * other value (`false`, `null`, `undefined`, a recipe's `{}` choice) adds
 * nothing.
 */
function flatten(
    inputs: readonly ResidualStyleInput[]
): ReadonlyArray<ResidualStyleHandle | ResidualVariableBinding> {
    // The common generated call is one handle: no second array for it.
    if (inputs.length === 1 && (inputs[0] as ResidualTag)?.__txStyle === 1)
        return inputs as readonly ResidualStyleHandle[]
    return (
        inputs.some(Array.isArray)
            ? (inputs as readonly unknown[]).flat(Infinity)
            : (inputs as readonly unknown[])
    ).filter(isGenerated)
}

export function residualVariable(
    name: `--${string}`,
    value: string | number
): ResidualVariableBinding {
    return { __txVariable: 1, name, value }
}

const mergedBundles = (
    styles: readonly ResidualStyleHandle[]
): ResidualStyleBundle[] =>
    mergeAssignments(styles.flatMap((style) => style.bundles))

/** The surviving candidates of merged bundles, in order, deduplicated. */
function candidatesOf(bundles: readonly ResidualStyleBundle[]): string {
    return [
        ...new Set(
            bundles.flatMap((bundle) => bundle[1].map((value) => value[0]))
        ),
    ].join(' ')
}

// The identity caches. A merge entry point is a pure function of its
// flattened style sequence, so the sequence's identity is its cache key; the
// modes keep a root each because they store different values. Values with
// variable bindings are never cached: a variable carries a value, not an
// identity.
const classNameIdentity = new WeakMap<object, IdentityNode<string>>()
const composeIdentity = new WeakMap<object, IdentityNode<ResidualStyleHandle>>()

const EMPTY: ResidualStyleHandle = { __txStyle: 1, bundles: [] }

/**
 * Compose the inputs into one handle. The bundle merge runs once per
 * sequence identity: the same handles in the same order always merge to the
 * same handle. Nothing composed is the empty handle.
 */
export function compose(
    ...inputs: readonly ResidualStyleInput[]
): ResidualStyleHandle {
    const styles = flatten(inputs) as readonly ResidualStyleHandle[]
    if (styles.length === 0) return EMPTY
    let composed = lookupIdentity(composeIdentity, styles)
    if (composed === undefined) {
        composed = { __txStyle: 1, bundles: mergedBundles(styles) }
        storeIdentity(composeIdentity, styles, composed)
    }
    return composed
}

function resolve(inputs: readonly ResidualStyleInput[]): ResidualResolvedProps {
    const styles: ResidualStyleHandle[] = []
    const variables = new Map<`--${string}`, string | number>()
    for (const input of flatten(inputs)) {
        if ((input as ResidualTag).__txVariable === 1) {
            const variable = input as ResidualVariableBinding
            variables.set(variable.name, variable.value)
        } else {
            styles.push(input as ResidualStyleHandle)
        }
    }

    if (variables.size === 0) {
        if (styles.length === 0) return { className: '' }
        // A fresh object per call, exactly as the uncached path: a caller's
        // mutation cannot poison the next result.
        let names = lookupIdentity(classNameIdentity, styles)
        if (names === undefined) {
            names = candidatesOf(mergedBundles(styles))
            storeIdentity(classNameIdentity, styles, names)
        }
        return { className: names }
    }

    // A variable carries a value, not an identity: this call caches nothing,
    // not even the style sub-composition.
    const style: Record<`--${string}`, string | number> = {}
    for (const [name, value] of [...variables].sort(([left], [right]) =>
        compareUtf8Bytes(left, right)
    )) {
        style[name] = value
    }
    return { className: candidatesOf(mergedBundles(styles)), style }
}

export function props(
    ...inputs: readonly ResidualStyleInput[]
): ResidualResolvedProps {
    return resolve(inputs)
}

export function className(...inputs: readonly ResidualStyleInput[]): string {
    return resolve(inputs).className
}
