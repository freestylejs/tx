/**
 * Live tier: a source proposal's settlement (session reference C4, last row) on both Tailwind edges, where only that
 * row can see the move. Reads the host cannot report make the proposal stale: a matcher that retargets the link it
 * reads while the proposal's CSS builds replaces the host before its reads are asked for. And every entry the proposal
 * built is settled, not the first alone: a component two entries include is proposed, and only the second entry's
 * matcher reads the link that moves meanwhile. In both, the next proposal builds what the disk now says.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import type { ProposalOutcome } from '../proposal/proposal_engine.ts'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const entry = (id: string, include: readonly string[]) =>
    `    ${id}: { css: './${id}.css', include: ${JSON.stringify(include)}, output: './dist/${id}.css' },\n`

const pluginCss = (plugin: string) =>
    `@import "tailwindcss";\n@plugin "./${plugin}";\n`

const COLORS = {
    'red.cjs': "module.exports = 'red'\n",
    'blue.cjs': "module.exports = 'blue'\n",
}

/**
 * `ink-x-[2]` is the linked `palette.cjs`; the first time it compiles while `arm.flag` exists, it removes the flag and
 * points the link at `blue.cjs` (the color it returns is the one it required before).
 */
const RETARGETING = `import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const here = (name) => new URL('./' + name, import.meta.url)
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': (value) => {
    if (value !== '2') return { 'text-decoration-color': 'red' }
    const color = require('./palette.cjs')
    if (fs.existsSync(here('arm.flag'))) {
        fs.unlinkSync(here('arm.flag'))
        fs.symlinkSync('blue.cjs', here('next.cjs'))
        fs.renameSync(here('next.cjs'), here('palette.cjs'))
    }
    return { 'text-decoration-color': color }
} }, { values: {} }) } }
`

/** `ink-x-[2]` alone requires the linked `tone.cjs`: a read first made while that class compiles. */
const LAZY = `import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': (value) => ({ 'text-decoration-color': value === '2' ? require('./tone.cjs') : 'red' }) }, { values: {} }) } }
`

const PLAIN = `export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': 'red' }) }, { values: {} }) } }
`

/** The `ink-x-[2]` color an entry's CSS has, `-` when it has none. */
function inkOf(outcome: ProposalOutcome, id: string): string {
    if (outcome.kind !== 'built') return '-'
    const css = outcome.entries.get(id)!.css
    return (
        /\.ink-x-\\\[2\\\]\s*\{\s*text-decoration-color:\s*(\w+)/u.exec(
            css
        )?.[1] ?? '-'
    )
}

/** Points the link `name` at `target`, replacing it in one rename. */
function retarget(root: string, name: string, target: string): void {
    const next = path.join(root, `${name}.next`)
    fs.symlinkSync(target, next)
    fs.renameSync(next, path.join(root, name))
}

for (const edge of EDGES)
    describe(`a source proposal's settlement on Tailwind ${edge}`, () => {
        test('reads the host cannot report, its child replaced after a matcher moved a link it read: stale, then built', async () => {
            const root = fs.realpathSync(
                edgeProject(edge, {
                    'tx.config.ts': `export default { entries: {\n${entry('beta', ['./beta.ts', './always.ts'])}} }\n`,
                    'beta.css': pluginCss('ink.mjs'),
                    'ink.mjs': RETARGETING,
                    'beta.ts': 'export const className = "ink-x-[1]"\n',
                    // Every build of beta compiles `ink-x-[2]`.
                    'always.ts': 'export const always = "ink-x-[2]"\n',
                    ...COLORS,
                })
            )
            fs.symlinkSync('red.cjs', path.join(root, 'palette.cjs'))
            const session = await Session.start({ root, css: 'served' })
            try {
                await session.apply([])
                const overlay = (padding: string) =>
                    new Map([
                        [
                            path.join(root, 'beta.ts'),
                            `export const className = "ink-x-[1] ${padding}"\n`,
                        ],
                    ])
                const control = (await session.propose(overlay('p-4'))).outcome
                assert.equal(control.kind, 'built')
                assert.equal(inkOf(control, 'beta'), 'red')
                fs.writeFileSync(path.join(root, 'arm.flag'), '')
                const raced = (await session.propose(overlay('p-3'))).outcome
                assert.equal(
                    fs.readlinkSync(path.join(root, 'palette.cjs')),
                    'blue.cjs'
                )
                assert.equal(
                    raced.kind,
                    'moved',
                    `preview ${inkOf(raced, 'beta')}`
                )
                const next = (await session.propose(overlay('p-2'))).outcome
                assert.equal(next.kind, 'built')
                assert.equal(inkOf(next, 'beta'), 'blue')
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test('a component two entries include, proposed: the second entry, whose link moved meanwhile, settles it stale', async () => {
            const root = fs.realpathSync(
                edgeProject(edge, {
                    'tx.config.ts': `export default { entries: {\n${entry('alpha', ['./alpha.ts', './shared.ts'])}${entry('beta', ['./beta.ts', './shared.ts'])}} }\n`,
                    'alpha.css': pluginCss('alpha.mjs'),
                    'beta.css': pluginCss('beta.mjs'),
                    'alpha.mjs': PLAIN,
                    'beta.mjs': LAZY,
                    'alpha.ts': 'export const a = "p-1"\n',
                    'beta.ts': 'export const b = "p-2"\n',
                    'shared.ts': 'export const shared = "ink-x-[1]"\n',
                    ...COLORS,
                })
            )
            fs.symlinkSync('red.cjs', path.join(root, 'tone.cjs'))
            let move: (() => void) | null = null
            const session = await Session.start({
                root,
                css: 'served',
                proposalFaults: {
                    afterBuild: async () => {
                        move?.()
                        move = null
                    },
                },
            })
            try {
                await session.apply([])
                const overlay = new Map([
                    [
                        path.join(root, 'shared.ts'),
                        'export const shared = "ink-x-[2]"\n',
                    ],
                ])
                move = () => retarget(root, 'tone.cjs', 'blue.cjs')
                const first = (await session.propose(overlay)).outcome
                assert.equal(
                    first.kind,
                    'moved',
                    `preview ${inkOf(first, 'beta')}`
                )
                const second = (await session.propose(overlay)).outcome
                assert.equal(second.kind, 'built')
                assert.equal(inkOf(second, 'alpha'), 'red')
                assert.equal(inkOf(second, 'beta'), 'blue')
            } finally {
                await session.dispose()
            }
        }, 240_000)
    })
