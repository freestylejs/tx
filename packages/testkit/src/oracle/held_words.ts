/**
 * The words a loaded Tailwind holds in memory, however it made them: the strings of V8's own heap snapshot after the load
 * that were not there before it. A key its code assembles (`['a', b].join('-')`) is no literal of the bundle, but it is a
 * string of the table Tailwind looks the value up in; one it makes only while it compiles is what it compares the value with.
 */
import { AskedWords } from './asked_words.ts'
import { heapTexts } from './heap_strings.ts'
import type { InstalledTailwind, OracleDesignSystem } from './installed.ts'
import { finiteWords } from './words.ts'

/** What a load gave stays reachable here, and with it everything it holds, while the heap is read. */
const loaded = new Set<OracleDesignSystem>()

/** The finite words `load` left in memory. Every root is asked once first, so a table built on first use is built. */
export async function heldWords(
    install: InstalledTailwind,
    load: () => Promise<OracleDesignSystem>
): Promise<string[]> {
    const asked = await AskedWords.watch(install)
    const before = await heapTexts()
    const system = await load()
    loaded.add(system)
    asked.ask(system)
    const held = [...(await heapTexts())].filter((text) => !before.has(text))
    const compared = asked.askShort(system)
    return [...finiteWords([...held, ...compared])]
}
