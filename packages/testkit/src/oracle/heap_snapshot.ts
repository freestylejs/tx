/** V8's snapshot of this process's heap, as a graph of nodes. */
import { getHeapSnapshot } from 'node:v8'
import { arrayOf, type Guard, isCount, isString, recordOf } from './guards.ts'

/** Per field of a row: the names its value indexes, for an enumerated field, else its kind. */
type FieldTypes = readonly (string | readonly string[])[]

/** What the oracle reads of a snapshot: nodes and their edges as rows of fields, and the string table they name. */
interface SnapshotData {
    readonly snapshot: {
        readonly meta: {
            readonly node_fields: readonly string[]
            readonly node_types: FieldTypes
            readonly edge_fields: readonly string[]
            readonly edge_types: FieldTypes
        }
    }
    readonly nodes: readonly number[]
    readonly edges: readonly number[]
    readonly strings: readonly string[]
}

const isFieldTypes: Guard<FieldTypes> = arrayOf(
    (value): value is string | readonly string[] =>
        isString(value) || arrayOf(isString)(value)
)

const isSnapshotData = recordOf<SnapshotData>({
    snapshot: recordOf({
        meta: recordOf({
            node_fields: arrayOf(isString),
            node_types: isFieldTypes,
            edge_fields: arrayOf(isString),
            edge_types: isFieldTypes,
        }),
    }),
    nodes: arrayOf(isCount),
    edges: arrayOf(isCount),
    strings: arrayOf(isString),
})

/** A reference from one node to another. */
export interface HeapEdge {
    /** Its name; an element's, which has an index, has none. */
    readonly name: string | null
    /** Whether it does not keep the node it leads to. */
    readonly weak: boolean
    readonly to: number
}

/** The rows of a table, read by field. */
class Rows {
    readonly width: number
    readonly #values: readonly number[]
    readonly #fields: readonly string[]

    constructor(values: readonly number[], fields: readonly string[]) {
        this.#values = values
        this.#fields = fields
        this.width = fields.length
    }

    get size(): number {
        return this.#values.length
    }

    /** Where a row holds `field`. */
    at(field: string): number {
        const at = this.#fields.indexOf(field)
        if (at < 0) throw new Error(`a V8 heap snapshot without ${field}`)
        return at
    }

    read(row: number, at: number): number {
        return this.#values[row + at] ?? -1
    }
}

/** The names an enumerated field's values index, among which are `needed`. */
function namesOf(
    rows: Rows,
    types: FieldTypes,
    needed: readonly string[]
): readonly string[] {
    const names = types[rows.at('type')]
    if (names === undefined || isString(names))
        throw new Error('a V8 heap snapshot without its types')
    for (const name of needed)
        if (!names.includes(name))
            throw new Error(`a V8 heap snapshot without the type ${name}`)
    return names
}

/** One snapshot. A node is named by its place among the nodes; its `id` is V8's own, which its inspector takes. */
export class HeapSnapshot {
    readonly #nodes: Rows
    readonly #edges: Rows
    readonly #strings: readonly string[]
    readonly #kinds: readonly string[]
    readonly #edgeKinds: readonly string[]
    /** Each node's first edge, by its row. */
    readonly #firstEdges: number[] = []
    readonly #at: Readonly<
        Record<'type' | 'name' | 'id' | 'edge_count', number>
    >
    readonly #edgeAt: Readonly<
        Record<'type' | 'name_or_index' | 'to_node', number>
    >

    private constructor({ snapshot, nodes, edges, strings }: SnapshotData) {
        const { meta } = snapshot
        this.#nodes = new Rows(nodes, meta.node_fields)
        this.#edges = new Rows(edges, meta.edge_fields)
        this.#strings = strings
        this.#kinds = namesOf(this.#nodes, meta.node_types, [
            'string',
            'concatenated string',
            'sliced string',
        ])
        this.#edgeKinds = namesOf(this.#edges, meta.edge_types, [
            'element',
            'hidden',
            'weak',
        ])
        this.#at = {
            type: this.#nodes.at('type'),
            name: this.#nodes.at('name'),
            id: this.#nodes.at('id'),
            edge_count: this.#nodes.at('edge_count'),
        }
        this.#edgeAt = {
            type: this.#edges.at('type'),
            name_or_index: this.#edges.at('name_or_index'),
            to_node: this.#edges.at('to_node'),
        }
        let next = 0
        for (const node of this.nodes()) {
            this.#firstEdges.push(next)
            next += this.#nodes.read(node, this.#at.edge_count)
        }
    }

    static async take(): Promise<HeapSnapshot> {
        const chunks: Buffer[] = []
        for await (const chunk of getHeapSnapshot())
            chunks.push(Buffer.from(chunk))
        const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!isSnapshotData(data))
            throw new Error('V8 gave a heap snapshot the oracle does not know')
        return new HeapSnapshot(data)
    }

    *nodes(): Iterable<number> {
        for (let node = 0; node < this.#nodes.size; node += this.#nodes.width)
            yield node
    }

    kindOf(node: number): string | undefined {
        return this.#kinds[this.#nodes.read(node, this.#at.type)]
    }

    /** A flat string's text; what V8 calls any other node. */
    nameOf(node: number): string | undefined {
        return this.#strings[this.#nodes.read(node, this.#at.name)]
    }

    idOf(node: number): number {
        return this.#nodes.read(node, this.#at.id)
    }

    *edgesOf(node: number): Iterable<HeapEdge> {
        const { width } = this.#edges
        const first = this.#firstEdges[node / this.#nodes.width] ?? 0
        const count = this.#nodes.read(node, this.#at.edge_count)
        for (let edge = first; edge < first + count; edge++) {
            const row = edge * width
            const kind =
                this.#edgeKinds[this.#edges.read(row, this.#edgeAt.type)]
            const name = this.#edges.read(row, this.#edgeAt.name_or_index)
            yield {
                name:
                    kind === 'element' || kind === 'hidden'
                        ? null
                        : (this.#strings[name] ?? null),
                weak: kind === 'weak',
                to: this.#edges.read(row, this.#edgeAt.to_node),
            }
        }
    }
}
