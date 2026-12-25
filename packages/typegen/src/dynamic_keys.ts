/**
 * The keys `tx.css.variable` accepts (keys-and-merging §5, I8): a key qualifies when its utility roots that take a
 * variable of the key have a widest one, the root the compiler's `VariableRoots` materializes on. Typegen does not
 * decide the root rule: `keyRoots` lists every key's roots, `rootTemplate` writes each root's probe
 * `<root>-(--tx-probe)`, the session answers each probe with its fact when the key model's `probeQualifies` holds
 * (`probeAnswers`), and model's `widestRoot` picks among the qualifying roots, as the compiler does. A key whose
 * qualifying roots have no widest one is TX1204 at build, so it is not offered.
 */
import {
    authoringKeyName,
    type CatalogueSummary,
    type ClassFact,
    compareUtf8,
    keyRoots,
    PROBE_VARIABLE,
    rootTemplate,
    widestRoot,
} from '@tailwind-x/model'

/** A variable probe's fact when it qualifies its root for a variable of its own key (`probeQualifies`), else `null`. */
export type VariableAnswers = (candidate: string) => ClassFact | null

/** One root's variable probe, under the key whose roots list it. */
interface VariableProbe {
    readonly key: string
    readonly root: string
    readonly candidate: string
}

export class DynamicKeyTable {
    readonly #probes: readonly VariableProbe[]

    constructor(
        summary: Pick<CatalogueSummary, 'classes' | 'namespaces' | 'prefix'>,
        rootsByKey = keyRoots(summary)
    ) {
        const probes: VariableProbe[] = []
        for (const [key, roots] of rootsByKey)
            for (const root of roots)
                probes.push({
                    key,
                    root,
                    candidate: rootTemplate(
                        summary.prefix,
                        root,
                        PROBE_VARIABLE
                    ),
                })
        this.#probes = probes
    }

    /** The variable probes, one per root, in a stable order. */
    probes(): readonly string[] {
        return [...new Set(this.#probes.map((probe) => probe.candidate))]
    }

    /**
     * The keys whose qualifying roots have a widest one (`widestRoot`), in UTF-8 order. `qualified` gives, per probe,
     * its fact when it qualifies its root for a variable of its own key, or `null`.
     */
    answer(qualified: VariableAnswers): readonly string[] {
        const roots = new Map<string, { root: string; fact: ClassFact }[]>()
        for (const probe of this.#probes) {
            const fact = qualified(probe.candidate)
            if (fact === null || authoringKeyName(fact.key) !== probe.key)
                continue
            const list = roots.get(probe.key) ?? []
            list.push({ root: probe.root, fact })
            roots.set(probe.key, list)
        }
        return [...roots]
            .filter(([, qualifying]) => widestRoot(qualifying) !== null)
            .map(([key]) => key)
            .sort(compareUtf8)
    }
}
