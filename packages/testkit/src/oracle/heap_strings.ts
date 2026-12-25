/** The texts on this process's heap, read from V8's own snapshot, however V8 holds them. */
import { HeapSnapshot } from './heap_snapshot.ts'
import { heldTexts } from './held_texts.ts'

/**
 * A longer text is read by its parts alone: V8 grows a stylesheet as one chain of concatenations, whose every step
 * would be read again whole.
 */
const LONGEST = 4096

const FLAT = 'string'
const JOINED = 'concatenated string'
const CUT = 'sliced string'

/** One snapshot's texts. A joined text (`'a-' + b`) has none of its own: its two parts have. */
class SnapshotTexts {
    readonly #snapshot: HeapSnapshot
    /** A joined node's text, or `null` when a part has none, or it is too long. */
    readonly #joined = new Map<number, string | null>()

    constructor(snapshot: HeapSnapshot) {
        this.#snapshot = snapshot
    }

    *all(): Iterable<string> {
        for (const node of this.#snapshot.nodes()) {
            const text = this.#textOf(node)
            if (text !== null) yield text
        }
    }

    /** A string node's text; `null` for any other node. */
    #textOf(root: number): string | null {
        // A chain of concatenations is as deep as it has parts, so no recursion: parts first, then what joins them.
        const open = [root]
        for (let node = open.at(-1); node !== undefined; node = open.at(-1)) {
            const parts = this.#partsOf(node)
            const missing = parts.filter(
                (part) =>
                    this.#snapshot.kindOf(part) === JOINED &&
                    !this.#joined.has(part)
            )
            if (missing.length > 0) {
                open.push(...missing)
                continue
            }
            open.pop()
            if (parts.length > 0) this.#joined.set(node, this.#join(parts))
        }
        return this.#known(root)
    }

    #join(parts: readonly number[]): string | null {
        let text = ''
        for (const part of parts) {
            const known = this.#known(part)
            if (known === null) return null
            text += known
            if (text.length > LONGEST) return null
        }
        return text
    }

    #known(node: number): string | null {
        switch (this.#snapshot.kindOf(node)) {
            case FLAT:
                return this.#snapshot.nameOf(node) ?? null
            case JOINED:
                return this.#joined.get(node) ?? null
            default:
                return null
        }
    }

    /** A joined node's two parts, in order; none of any other node. */
    #partsOf(node: number): number[] {
        if (this.#snapshot.kindOf(node) !== JOINED) return []
        const parts = new Map<string | null, number>()
        for (const { name, to } of this.#snapshot.edgesOf(node))
            parts.set(name, to)
        const first = parts.get('first')
        const second = parts.get('second')
        if (first === undefined || second === undefined)
            throw new Error('a V8 heap snapshot without the parts of a string')
        return [first, second]
    }
}

/**
 * Every text on this process's heap. V8 keeps a cut of 13 characters or more (`text.slice(…)`, a capture) as a place in
 * the text it came from, and no snapshot tells that place, so cuts are read where they are held.
 */
export async function heapTexts(): Promise<Set<string>> {
    const snapshot = await HeapSnapshot.take()
    const texts = new Set(new SnapshotTexts(snapshot).all())
    const cuts = [...snapshot.nodes()].filter(
        (node) => snapshot.kindOf(node) === CUT
    )
    for (const text of await heldTexts(snapshot, cuts)) texts.add(text)
    return texts
}
