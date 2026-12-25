/**
 * Modifier lists interned by content, in first-use order: what a catalogue class's and a summary class's `modifiers`
 * index into. Tailwind's `getClassList` hands every class of one completion group the same list, so a list is looked
 * up by itself first and its JSON text is computed once per distinct list object; the indexes are those of interning
 * by content alone. A list must not change after it is interned: `getClassList`'s answer and the evidence's lists are
 * read, never changed.
 */
export class ModifierLists {
    readonly lists: string[][] = []
    readonly #index = new Map<string, number>()
    readonly #byList = new Map<readonly string[], number>()

    /** The index of `list` (`null` for no list), adding a copy of it on first use. */
    intern(list: readonly string[] | undefined): number | null {
        if (list === undefined) return null
        const known = this.#byList.get(list)
        if (known !== undefined) return known
        const key = modifierListKey(list)
        let index = this.#index.get(key)
        if (index === undefined) {
            index = this.lists.length
            this.lists.push([...list])
            this.#index.set(key, index)
        }
        this.#byList.set(list, index)
        return index
    }
}

function modifierListKey(list: readonly string[]): string {
    const length = list.length
    if (length === 0) return 's:0:'
    let joined = ''
    for (let i = 0; i < length; i += 1) {
        const item = list[i]!
        if (item.includes('\0')) return `j:${JSON.stringify(list)}`
        joined += i === 0 ? item : `\0${item}`
    }
    return `s:${length}:${joined}`
}
