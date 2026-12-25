/**
 * The recorded typegen fixtures (see `record_fixtures.test.ts`), per edge (Tailwind 4.0.0 and 4.3.3 recordings): a
 * Level 1 summary, the key of every probe, and the fact of each variable probe that qualifies its root; and the token
 * entry's (`token_entry.ts`) projection, composed state and probe answers.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
    AdmissionSignature,
    CatalogueSummary,
    ClassFact,
    ThemeProjection,
    ThemeSurface,
} from '@tailwind-x/model'
import type { CatalogueAnswers, ThemeTypesInput } from '../../index.ts'

export const EDGES = ['4.0.0', '4.3.3'] as const
export type Edge = (typeof EDGES)[number]

/** Classes the compiler ⇔ types check (I8) asks the host about, beside the probes. */
export const SAMPLE_CLASSES = [
    'p-4',
    'px-2',
    'bg-red-500',
    'bg-red-500/50',
    'text-sm',
    'text-sm/6',
    'w-1/2',
    'w-13',
    '-m-2',
    'z-13',
    'shadow-md',
    'rounded-lg',
    'flex',
    'grid-cols-3',
    'opacity-50',
    'sr-only',
    'truncate',
    'p-[3px]',
] as const

const DIRECTORY = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'fixtures'
)

export const fixturePath = (name: string): string => path.join(DIRECTORY, name)

const summaries = new Map<Edge, CatalogueSummary>()

export function summaryOf(edge: Edge): CatalogueSummary {
    let summary = summaries.get(edge)
    if (!summary) {
        summary = JSON.parse(
            readFileSync(fixturePath(`summary-${edge}.json`), 'utf8')
        ) as CatalogueSummary
        summaries.set(edge, summary)
    }
    return summary
}

/** The recorded key of each probe; a candidate never recorded answers `null`. */
export function recordedKeys(
    edge: Edge
): Readonly<Record<string, string | null>> {
    return JSON.parse(
        readFileSync(fixturePath(`probes-${edge}.json`), 'utf8')
    ) as Record<string, string | null>
}

/** The recorded answer of each variable probe: its fact when it qualifies its root (`probeQualifies`), or `null`. */
export function recordedVariables(
    edge: Edge
): Readonly<Record<string, ClassFact | null>> {
    return JSON.parse(
        readFileSync(fixturePath(`variables-${edge}.json`), 'utf8')
    ) as Record<string, ClassFact | null>
}

export function recordedAnswers(edge: Edge): CatalogueAnswers {
    const keys = recordedKeys(edge)
    const variables = recordedVariables(edge)
    const admissions = JSON.parse(
        readFileSync(fixturePath(`admissions-${edge}.json`), 'utf8')
    ) as Record<string, AdmissionSignature | null>
    return {
        admission: (candidate) => admissions[candidate] ?? null,
        key: (candidate) => keys[candidate] ?? null,
        variable: (candidate) => variables[candidate] ?? null,
        token: () => null,
    }
}

/** The reference entry's theme input: Level 1's surface, no tokens. */
export function referenceTheme(edge: Edge): ThemeTypesInput {
    return {
        projection: { tokens: [] },
        surface: JSON.parse(
            readFileSync(fixturePath(`surface-${edge}.json`), 'utf8')
        ) as ThemeSurface,
    }
}

/** The token entry's recordings on one edge: what its probes answered under the composed state. */
export interface TokenRecording {
    /** The theme pass's projection over Level 1's surface. */
    readonly projection: ThemeProjection
    /** The composed state (entry CSS and projection): Level 2's summary and surface. */
    readonly summary: CatalogueSummary
    readonly surface: ThemeSurface
    /** The key of every form probe, as `probes-<edge>.json`. */
    readonly keys: Readonly<Record<string, string | null>>
    readonly admissions: Readonly<Record<string, AdmissionSignature | null>>
    /** Each variable probe's fact when it qualifies its root, as `variables-<edge>.json`. */
    readonly variables: Readonly<Record<string, ClassFact | null>>
    /** Each token class's fact when it qualifies for its own key (`tokenQualifies`), else `null`. */
    readonly tokens: Readonly<Record<string, ClassFact | null>>
}

const tokenRecordings = new Map<Edge, TokenRecording>()

export function tokenRecording(edge: Edge): TokenRecording {
    let recording = tokenRecordings.get(edge)
    if (!recording) {
        recording = JSON.parse(
            readFileSync(fixturePath(`tokens-${edge}.json`), 'utf8')
        ) as TokenRecording
        tokenRecordings.set(edge, recording)
    }
    return recording
}

/** The token entry's theme input for typegen. */
export function tokenTheme(edge: Edge): ThemeTypesInput {
    const { projection, surface } = tokenRecording(edge)
    return { projection, surface }
}

export function tokenAnswers(edge: Edge): CatalogueAnswers {
    const { keys, admissions, variables, tokens } = tokenRecording(edge)
    return {
        admission: (candidate) => admissions[candidate] ?? null,
        key: (candidate) => keys[candidate] ?? null,
        variable: (candidate) => variables[candidate] ?? null,
        token: (candidate) => tokens[candidate] ?? null,
    }
}
