/**
 * The Tailwind recordings the precompiled-CSS unit tests read (`fixtures/tailwind/<edge>/<case>.css`): each case's entry
 * and candidates, built by an edge's real `tailwindcss` (testkit `tailwindBuild`). `precompiled_css_record.test.ts`
 * proves every recording is what that Tailwind builds today.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Edge } from '@tailwind-x/testkit'

/** The edges the recordings cover: the oldest and the newest Tailwind 4 that TX supports. */
export const RECORDED_EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

/** A recorded build: an entry stylesheet and the candidates it is built with. */
export interface RecordedCase {
    readonly name: string
    readonly entry: string
    readonly candidates: readonly string[]
}

const TAILWIND = '@import "tailwindcss";\n'

/** Every case, by name. Each pair a test subtracts shares its entry. */
export const RECORDED_CASES: readonly RecordedCase[] = [
    { name: 'foundation', entry: TAILWIND, candidates: [] },
    {
        name: 'module',
        entry: TAILWIND,
        candidates: [
            'p-6',
            'bg-sky-100',
            'shadow-md',
            'hover:bg-red-500',
            'translate-x-2',
        ],
    },
    { name: 'module-small', entry: TAILWIND, candidates: ['p-6'] },
    {
        name: 'authored-foundation',
        entry: `${TAILWIND}@layer utilities {\n  .card-shell {\n    padding: 1rem;\n  }\n}\n`,
        candidates: [],
    },
    {
        name: 'authored-module',
        entry: `${TAILWIND}@layer utilities {\n  .card-shell {\n    padding: 1rem;\n  }\n}\n`,
        candidates: ['p-6'],
    },
    {
        name: 'theme-foundation',
        entry: `${TAILWIND}@theme {\n  --color-brand: #123456;\n}\n`,
        candidates: [],
    },
    {
        name: 'theme-module',
        entry: `${TAILWIND}@theme {\n  --color-brand: #123456;\n}\n`,
        candidates: ['bg-brand', 'text-brand'],
    },
]

const FIXTURES = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../fixtures/tailwind'
)

/** A recording's file. */
export const recordingFile = (edge: Edge, name: string): string =>
    path.join(FIXTURES, edge, `${name}.css`)

/** A recorded build's CSS. */
export const recorded = (edge: Edge, name: string): string =>
    readFileSync(recordingFile(edge, name), 'utf8')
