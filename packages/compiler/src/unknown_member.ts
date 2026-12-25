import type { ImportRecord, Range, ValueNode } from '@tailwind-x/frontend'
import { nearestName, type TxDiagnosticFields } from '@tailwind-x/model'

/** A read of a member that a `tx.create()` result does not have: its place, and the nearest member as the author would read it. */
export interface UnknownMember {
    readonly module: string
    /** The name read. */
    readonly range: Range
    /** `styles.title`; `null` when no member is near. */
    readonly nearest: string | null
}

/** The unknown member `node` reads in `module`, whose receiver has the members `names`. */
export function unknownMember(
    module: string,
    imports: readonly ImportRecord[],
    node: ValueNode & { readonly kind: 'member' },
    names: readonly string[]
): UnknownMember {
    const nearest = nearestName(node.name, names)
    const receiver = reference(node.object, imports)
    return {
        module,
        range: node.nameRange,
        nearest:
            nearest === undefined
                ? null
                : receiver === null
                  ? nearest
                  : memberOf(receiver, nearest),
    }
}

/**
 * Where a value refused in `module` is reported, and its fix: an unknown member at the name read, when it is read in
 * this module; any other value, or a member another module reads, at the value itself.
 */
export function refusedAt(
    module: string,
    member: UnknownMember | undefined,
    range: Range
): { readonly range: Range; readonly fields: TxDiagnosticFields } {
    if (member === undefined || member.module !== module)
        return { range, fields: {} }
    return {
        range: member.range,
        fields:
            member.nearest === null
                ? {}
                : { suggestedResolution: `Did you mean ${member.nearest}?` },
    }
}

/** A static reference as its module writes it, or `null` for a value that has no name. */
function reference(
    node: ValueNode,
    imports: readonly ImportRecord[]
): string | null {
    switch (node.kind) {
        case 'local':
            return node.name
        case 'import': {
            const record = imports[node.import]
            if (node.name === '*') return record?.namespace ?? null
            return (
                record?.names.find(({ imported }) => imported === node.name)
                    ?.local ?? null
            )
        }
        case 'member': {
            const object = reference(node.object, imports)
            return object === null ? null : memberOf(object, node.name)
        }
        default:
            return null
    }
}

const memberOf = (receiver: string, name: string): string =>
    /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(name)
        ? `${receiver}.${name}`
        : `${receiver}[${JSON.stringify(name)}]`
