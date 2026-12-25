/** The texts a process's objects hold, read from the objects themselves. */
import { type Runtime, Session } from 'node:inspector/promises'
import { types } from 'node:util'
import { isRecord } from './guards.ts'
import type { HeapSnapshot } from './heap_snapshot.ts'

/** How many of V8's own nodes can stand between a text and what holds it: a hash table, a joined text, a scope. */
const FURTHEST = 8

/** The global under which a list of objects reaches this module. */
const SINK = '__oracleObjects'

/**
 * Every text the objects of this process hold, with those that are in no property: a variable of a closure, a private
 * field, an entry of a weak map. The snapshot tells which of `cuts` are.
 */
export async function heldTexts(
    snapshot: HeapSnapshot,
    cuts: readonly number[]
): Promise<ReadonlySet<string>> {
    const texts = new Set<string>()
    if (cuts.length === 0) return texts
    const inspector = new Session()
    inspector.connect()
    try {
        const hidden = new HiddenTexts(inspector)
        for (const id of hiddenHolders(snapshot, cuts))
            for (const text of await hidden.of(id)) texts.add(text)
        for (const text of shownTexts(await objects(inspector))) texts.add(text)
    } finally {
        inspector.disconnect()
    }
    return texts
}

/** Every object of this process that has a prototype. */
async function objects(inspector: Session): Promise<readonly unknown[]> {
    const prototype = await inspector.post('Runtime.evaluate', {
        expression: 'Object.prototype',
    })
    const list = await inspector.post('Runtime.queryObjects', {
        prototypeObjectId: handleOf(prototype.result),
    })
    let found: readonly unknown[] = []
    Reflect.set(globalThis, SINK, (all: unknown) => {
        if (Array.isArray(all)) found = all
    })
    try {
        await inspector.post('Runtime.callFunctionOn', {
            objectId: handleOf(list.objects),
            functionDeclaration: `function () { globalThis.${SINK}(this) }`,
        })
    } finally {
        Reflect.deleteProperty(globalThis, SINK)
    }
    if (found.length === 0) throw new Error('V8 lists no object')
    return found
}

function handleOf({ objectId }: Runtime.RemoteObject): string {
    if (objectId === undefined) throw new Error('V8 gives no handle')
    return objectId
}

/** The texts of `roots` and of the objects without a prototype they hold: properties, elements, and entries. */
function shownTexts(roots: readonly unknown[]): Set<string> {
    const texts = new Set<string>()
    const bare: unknown[] = []
    const seen = new Set<unknown>()
    const take = (value: unknown) => {
        if (typeof value === 'string') texts.add(value)
        else if (isBare(value) && !seen.has(value)) {
            seen.add(value)
            bare.push(value)
        }
    }
    for (const root of roots) for (const value of valuesOf(root)) take(value)
    for (const object of bare) for (const value of valuesOf(object)) take(value)
    return texts
}

/** An object no list of objects by prototype has. */
const isBare = (value: unknown): boolean =>
    isRecord(value) &&
    !types.isProxy(value) &&
    Object.getPrototypeOf(value) === null

/** The values an object shows, calling nothing of it. */
function* valuesOf(object: unknown): Iterable<unknown> {
    if (
        types.isProxy(object) ||
        ArrayBuffer.isView(object) ||
        (typeof object !== 'function' && !isRecord(object))
    )
        return
    if (types.isMap(object)) {
        yield* Map.prototype.keys.call(object)
        yield* Map.prototype.values.call(object)
    }
    if (types.isSet(object)) yield* Set.prototype.values.call(object)
    for (const key of Reflect.ownKeys(object)) {
        const property = Reflect.getOwnPropertyDescriptor(object, key)
        if (property !== undefined && 'value' in property) yield property.value
    }
}

/** Per node, each node that keeps it, and what the reference is called. */
type Holders = Map<
    number,
    { readonly node: number; readonly name: string | null }[]
>

/** The ids of the objects that hold one of `cuts` where no program can list it. */
function hiddenHolders(
    snapshot: HeapSnapshot,
    cuts: readonly number[]
): ReadonlySet<number> {
    const holders: Holders = new Map()
    for (const node of snapshot.nodes())
        for (const { to, name, weak } of snapshot.edgesOf(node)) {
            if (weak) continue
            const held = holders.get(to)
            if (held === undefined) holders.set(to, [{ node, name }])
            else held.push({ node, name })
        }
    const hidden = new Set<number>()
    for (const cut of cuts) {
        const holder = hiddenHolder(snapshot, holders, cut)
        if (holder !== null) hidden.add(snapshot.idOf(holder))
    }
    return hidden
}

/** The nearest node that holds `cut` where no program can list it; `null` when none does. One of a scope's functions shows all its variables. */
function hiddenHolder(
    snapshot: HeapSnapshot,
    holders: Holders,
    cut: number
): number | null {
    const seen = new Set([cut])
    let open = [cut]
    for (let step = 0; step < FURTHEST && open.length > 0; step++) {
        const next: number[] = []
        for (const at of open)
            for (const { node, name } of holders.get(at) ?? []) {
                if (seen.has(node)) continue
                seen.add(node)
                const holding = holdingOf(snapshot, node, name)
                if (holding === 'hidden') return node
                if (holding === 'inner') next.push(node)
            }
        open = next
    }
    return null
}

/** How `node` holds what its edge `name` leads to: as a value it shows, where none can list it, or as a part of V8's own. */
function holdingOf(
    snapshot: HeapSnapshot,
    node: number,
    name: string | null
): 'shown' | 'hidden' | 'inner' {
    switch (snapshot.kindOf(node)) {
        case 'closure':
        case 'object': {
            const type = snapshot.nameOf(node) ?? ''
            if (type.startsWith('system / ')) return 'inner'
            return snapshot.kindOf(node) === 'closure' ||
                type === 'WeakMap' ||
                name?.startsWith('#') === true
                ? 'hidden'
                : 'shown'
        }
        case 'array':
        case 'hidden':
        case 'concatenated string':
        case 'sliced string':
            return 'inner'
        default:
            return 'shown'
    }
}

/** A value as V8's inspector tells it: a text, or the handle of an object. */
interface ShownValue {
    /** What it is the value of. */
    readonly name: string
    readonly text: string | null
    readonly handle: string | null
    readonly description: string
}

/** The values of one `list` of what the inspector answers for an object's properties. Node's types leave the private ones out. */
function shownValues(answer: unknown, list: string): ShownValue[] {
    const items = isRecord(answer) ? answer[list] : undefined
    if (items === undefined) return []
    if (!Array.isArray(items)) throw new Error(`V8 gives no ${list}`)
    return items.flatMap((item: unknown) => {
        if (!isRecord(item) || typeof item['name'] !== 'string')
            throw new Error(`V8 gives a nameless one of ${list}`)
        const { name, value } = item
        if (!isRecord(value)) return []
        const { value: text, objectId, description } = value
        return {
            name,
            text: typeof text === 'string' ? text : null,
            handle: typeof objectId === 'string' ? objectId : null,
            description: typeof description === 'string' ? description : '',
        }
    })
}

/** The texts of one object at a time, as V8's inspector shows it. */
class HiddenTexts {
    readonly #inspector: Session

    constructor(inspector: Session) {
        this.#inspector = inspector
    }

    /** What the object holds itself, and what V8 holds for it: entries, the variables its function sees. */
    async of(id: number): Promise<Set<string>> {
        const { own, internal } = await this.#valuesOf(await this.#handleOf(id))
        const found = [...own, ...internal]
        for (const list of internal) {
            if (list.handle === null) continue
            const { own: items } = await this.#valuesOf(list.handle)
            found.push(...items)
            for (const { handle, description } of items)
                if (handle !== null && description !== 'Global')
                    found.push(...(await this.#valuesOf(handle)).own)
        }
        return new Set(found.flatMap(({ text }) => text ?? []))
    }

    async #handleOf(id: number): Promise<string> {
        const { result } = await this.#inspector.post(
            'HeapProfiler.getObjectByHeapObjectId',
            { objectId: String(id) }
        )
        return handleOf(result)
    }

    async #valuesOf(objectId: string): Promise<{
        readonly own: readonly ShownValue[]
        readonly internal: readonly ShownValue[]
    }> {
        const answer: unknown = await this.#inspector.post(
            'Runtime.getProperties',
            { objectId, ownProperties: true }
        )
        return {
            own: [
                ...shownValues(answer, 'result'),
                ...shownValues(answer, 'privateProperties'),
            ],
            internal: shownValues(answer, 'internalProperties').filter(
                ({ name }) => name !== '[[Prototype]]'
            ),
        }
    }
}
