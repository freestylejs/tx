/**
 * Published setup advice must name paths and APIs the product actually ships.
 * The behavioral examples run in the CLI guides tier; this guard also covers prose.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TX_DIAGNOSTIC_CATALOG } from '@tailwind-x/model'
import { expect, test } from 'vitest'

const REPO = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../..'
)
const pages = [
    'README.md',
    'README.ko.md',
    ...readdirSync(path.join(REPO, 'docs'), {
        recursive: true,
        encoding: 'utf8',
    })
        .filter((file) => file.endsWith('.md'))
        .map((file) => path.join('docs', file)),
]

test('current manuals do not send users to removed packages, generated paths or contract options', () => {
    const removed =
        /@tailwind-x\/build-session\b|compiler\/internal\b|\.tx\/\.internal\/|\bchannels\.d\.ts\b|defineStyleContract\([^\n)]*\{\s*families\b/gu
    const found = pages.flatMap((page) => {
        const source = readFileSync(path.join(REPO, page), 'utf8')
        return [...source.matchAll(removed)].map(
            (match) => `${page}: ${match[0]}`
        )
    })
    expect(found).toEqual([])
})

/** The quickstarts a reader may follow alone: the repository's and the one the registry page shows. */
test.each(['README.md', 'packages/core/README.md'])(
    '%s takes its first style through the host: the stylesheet import and the Vite commands, not the CSS-only build',
    (page) => {
        const source = readFileSync(path.join(REPO, page), 'utf8')
        expect(source).toContain('import "./styles.css";')
        expect(source).toContain('`npx vite build`')
        expect(source).not.toMatch(/then run `npx tx build`/u)
    }
)

test('package diagnostics describe consumer validation and mark non-emitting codes reserved', () => {
    expect(TX_DIAGNOSTIC_CATALOG.TX1605.title).toMatch(/key/iu)
    expect(TX_DIAGNOSTIC_CATALOG.TX1605.fix).not.toContain('extend.utilities')
    expect(TX_DIAGNOSTIC_CATALOG.TX1904.reserved).toBeTruthy()
    expect(TX_DIAGNOSTIC_CATALOG.TX1702.reserved).toBeTruthy()
    expect(TX_DIAGNOSTIC_CATALOG.TX1704.reserved).toBeTruthy()
})
