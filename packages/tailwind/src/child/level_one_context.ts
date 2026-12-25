import type {
    CatalogueSummary,
    LevelOneKnowledge,
    LevelOneRecord,
    TailwindEvidence,
    ThemeSurface,
} from '@tailwind-x/model'
import { LevelTwoExtractor } from '../evidence/level_two.ts'
import type { FactResolver } from './facts.ts'
import { type KnownClass, knownClasses } from './summary.ts'

/**
 * Level 1 (`@import "tailwindcss";` alone): what Level 2 of every project state builds on. From a store record it has
 * no Tailwind state until a `facts` under Level 1 needs one to compile a class outside the catalogue.
 */
export interface LevelOneContext {
    readonly root: string
    readonly packageDir: string
    readonly version: string
    /** The theme prefix Level 1 is built under (that of the state it serves). */
    readonly prefix: string | null
    readonly evidence: TailwindEvidence
    readonly knowledge: LevelOneKnowledge
    readonly extractor: LevelTwoExtractor
    readonly summary: CatalogueSummary
    readonly surface: ThemeSurface
    /** Every class's key and properties, from the summary: Level 2 keeps a Level 1 class's (the stable-key rule). */
    readonly classes: ReadonlyMap<string, KnownClass>
    facts: FactResolver | null
}

/** Level 1 in this child: one knowledge serves the summary, facts and Level 2, so no fact is derived twice. */
export function levelOneContext(
    at: Pick<LevelOneContext, 'root' | 'packageDir' | 'version' | 'prefix'>,
    record: Pick<LevelOneRecord, 'evidence' | 'summary' | 'surface'>,
    knowledge: LevelOneKnowledge
): LevelOneContext {
    return {
        ...at,
        evidence: record.evidence,
        knowledge,
        extractor: new LevelTwoExtractor(record.evidence),
        summary: record.summary,
        surface: record.surface,
        classes: knownClasses(record.summary),
        facts: null,
    }
}
