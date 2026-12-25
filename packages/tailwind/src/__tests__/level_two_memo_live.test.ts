// Live tier: Level 2 once per state in the child (architecture §6). One child serves two entries in turn: a state loaded again
// with the same bytes and reads answers `level2`, its facts and every later request on its design system exactly as a
// fresh child does, though nothing compiled in that design system before them; an overlay or a changed file is another
// state; and `level2` with `summary: false` replies with the identity of the same summary. A plugin that reads a file
// while a class compiles, inside the derivation and not at load, keeps that derivation out of the memo: the state's
// next load reads the file again, so its answers and reads are a fresh child's even after the file changes.
import { afterAll, describe, expect, test } from 'vitest'
import type { HostResults } from '@tailwind-x/model'
import { ChildTailwindHost } from '../host/child_host.ts'
import { NodeHostSpawner } from '../host/process.ts'
import { defaultChildEntry } from '../child_entry.ts'
import { FixtureProject, freshAnswer, hostFor } from './fixture_project.ts'

const cleanup: (() => unknown)[] = []
afterAll(async () => {
    for (const step of cleanup.splice(0)) await step()
})

const APP =
    '@import "tailwindcss";\n@utility card {\n    gap: var(--card-gap);\n    padding: 1rem;\n}\n@theme {\n    --color-brand: #123456;\n}\n'
const ADMIN = '@import "tailwindcss";\n@utility panel {\n    margin: 2px;\n}\n'
const ASKED = ['card', 'panel', '[--card-gap:12px]', 'bg-brand', 'p-4', 'nope']

/** The facts the host answers under the knowledge it holds (with nearest classes, orders, rules and forms), as JSON. */
async function factsOf(host: ChildTailwindHost): Promise<string> {
    const { result } = await host.facts(ASKED, {
        suggest: true,
        answers: true,
        rules: true,
        forms: true,
        bundles: [['p-4', 'card', 'nope']],
    })
    return JSON.stringify(result)
}

/**
 * The state's Level 2 reply and, as JSON, what the host answers after it: facts under it, candidate forms, the state's
 * evidence and CSS.
 */
async function levelTwoOf(
    host: ChildTailwindHost,
    project: FixtureProject,
    entry: ReturnType<FixtureProject['entry']> & { readonly text?: string }
) {
    await host.loadState(project.root, entry)
    await host.level1(project.root)
    const reply = (await host.level2()).result
    const facts = await factsOf(host)
    const after = {
        forms: (await host.candidateForms(ASKED)).result,
        evidence: (await host.evidence()).result,
        css: (await host.build(ASKED)).result,
    }
    return {
        reply: JSON.stringify(reply),
        facts,
        after: JSON.stringify(after),
        summary: reply.summary,
    }
}

const identityOf = (summary: HostResults['level2']['summary']) => ({
    digest: summary.digest,
    ...(summary.base === undefined ? {} : { base: summary.base }),
    ...(summary.reads === undefined ? {} : { reads: summary.reads }),
})

describe.each(['4.0.0', '4.3.5'] as const)(
    'Level 2 once per state on %s',
    { timeout: 180_000 },
    (edge) => {
        const project = FixtureProject.create(edge, {
            'app.css': APP,
            'admin.css': ADMIN,
        })
        const host = hostFor(project)
        cleanup.push(
            () => host.dispose(),
            () => project.dispose()
        )
        const app = project.entry('app.css')
        const admin = project.entry('admin.css')

        test('a state loaded again after another answers level2 and facts as a fresh child does', async () => {
            const first = await levelTwoOf(host, project, app)
            const other = await levelTwoOf(host, project, admin)
            const again = await levelTwoOf(host, project, app)
            expect(again.reply).toBe(first.reply)
            expect(again.facts).toBe(first.facts)
            expect(again.after).toBe(first.after)
            expect(other.summary.digest).not.toBe(first.summary.digest)
            const fresh = await freshAnswer(project, (child) =>
                levelTwoOf(child, project, app)
            )
            expect(fresh).toEqual(first)
            const freshAdmin = await freshAnswer(project, (child) =>
                levelTwoOf(child, project, admin)
            )
            expect(freshAdmin).toEqual(other)
        })

        test('an overlay of the stylesheet is another state; the file is its own again after it', async () => {
            const file = await levelTwoOf(host, project, app)
            const overlay = await levelTwoOf(host, project, {
                ...app,
                text: APP.replace('padding: 1rem', 'padding: 2rem'),
            })
            expect(overlay.summary.digest).not.toBe(file.summary.digest)
            expect(overlay.facts).not.toBe(file.facts)
            expect((await levelTwoOf(host, project, app)).reply).toBe(
                file.reply
            )
        })

        test('a changed file is another state', async () => {
            const before = await levelTwoOf(host, project, admin)
            project.write('admin.css', ADMIN.replace('2px', '3px'))
            try {
                const after = await levelTwoOf(host, project, admin)
                expect(after.summary.digest).not.toBe(before.summary.digest)
                const fresh = await freshAnswer(project, (child) =>
                    levelTwoOf(child, project, admin)
                )
                expect(after).toEqual(fresh)
            } finally {
                project.write('admin.css', ADMIN)
            }
        })

        test('level2 without the summary replies with the identity of the same summary, derived or kept', async () => {
            const full = await levelTwoOf(host, project, app)
            // Kept: the state loaded again.
            await host.loadState(project.root, app)
            await host.level1(project.root)
            const kept = await host.level2({ summary: false })
            expect(kept.result).toEqual(identityOf(full.summary))
            expect(await factsOf(host)).toBe(full.facts)
            // Derived: a child that has not seen the state; its later full reply is a fresh child's.
            await freshAnswer(project, async (child) => {
                await child.loadState(project.root, app)
                await child.level1(project.root)
                const derived = await child.level2({ summary: false })
                expect(derived.result).toEqual(identityOf(full.summary))
                expect(await factsOf(child)).toBe(full.facts)
                await child.loadState(project.root, app)
                await child.level1(project.root)
                expect(JSON.stringify((await child.level2()).result)).toBe(
                    full.reply
                )
            })
        })
    }
)

/**
 * A plugin whose `lazy-one` reads `lazy.txt` when it compiles: in the Level 2 derivation, never at load. `attributed`:
 * the reading function is the module's own code, so the host attributes the read to the module and the module's next
 * load touches it. Otherwise the function is compiled from a string and has no file: no module is credited with the
 * read, and only the derivation's own reads show it.
 */
function lazyPlugin(attributed: boolean): string {
    const reader = attributed
        ? "() => ({ 'tab-size': fs.readFileSync(file, 'utf8').trim() })"
        : "new Function('fs', 'file', \"return () => ({ 'tab-size': fs.readFileSync(file, 'utf8').trim() })\")(fs, file)"
    return `const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, 'lazy.txt')
module.exports = function ({ matchUtilities }) {
    matchUtilities({ lazy: ${reader} }, { values: { one: '1' } })
}
`
}

/**
 * The state's Level 2 and its reads right after it (what the store's rule reads: a facts request that compiles
 * `lazy-one` reads the file again), then `lazy-one`'s fact and rule, as JSON.
 */
async function lazyOf(host: ChildTailwindHost, project: FixtureProject) {
    await host.loadState(project.root, project.entry())
    await host.level1(project.root)
    const reply = JSON.stringify((await host.level2()).result)
    const reads = JSON.stringify((await host.stateReads()).result)
    const facts = JSON.stringify(
        (await host.facts(['lazy-one'], { answers: true, rules: true })).result
    )
    return { reply, reads, facts }
}

describe.each(['4.0.0', '4.3.5'] as const)(
    'a plugin that reads while a class compiles, on %s',
    { timeout: 180_000 },
    (edge) => {
        const open = (attributed: boolean, check?: 'off') => {
            const project = FixtureProject.create(edge, {
                'entry.css': '@import "tailwindcss";\n@plugin "./lazy.cjs";\n',
                'lazy.cjs': lazyPlugin(attributed),
                'lazy.txt': '4\n',
            })
            const host =
                check === undefined
                    ? hostFor(project)
                    : new ChildTailwindHost({
                          spawner: new NodeHostSpawner(
                              defaultChildEntry(),
                              project.root
                          ),
                          readSetCheck: { firstChanged: () => null },
                      })
            cleanup.push(
                () => host.dispose(),
                () => project.dispose()
            )
            return { project, host }
        }

        test('the data file changed: the state loaded again answers the new data, as a fresh child does', async () => {
            const { project, host } = open(true)
            const before = await lazyOf(host, project)
            expect(before.facts).toContain('tab-size: 4')
            project.write('lazy.txt', '8\n')
            const after = await lazyOf(host, project)
            expect(after.facts).toContain('tab-size: 8')
            expect(after).toEqual(
                await freshAnswer(project, (child) => lazyOf(child, project))
            )
        })

        test('a read no module is credited with: the state loaded again reads it again, as a fresh child does', async () => {
            const { project, host } = open(false)
            const first = await lazyOf(host, project)
            expect(first.reads).toContain('lazy.txt')
            const again = await lazyOf(host, project)
            expect(again).toEqual(first)
            expect(again).toEqual(
                await freshAnswer(project, (child) => lazyOf(child, project))
            )
        })

        test('the same, the file changed under a host that does not respawn for it: no stale derivation is kept', async () => {
            // The host's own check would respawn the child for the changed file (architecture §6); with it off, only the
            // child's rule (a derivation that read past the load is not kept) keeps the old answer out. The facts are
            // compared, not the reads: a child records a file's first read for its lifetime, which only a respawn renews.
            const { project, host } = open(false, 'off')
            expect((await lazyOf(host, project)).facts).toContain('tab-size: 4')
            project.write('lazy.txt', '8\n')
            const after = await lazyOf(host, project)
            expect(after.facts).toContain('tab-size: 8')
            expect(after.facts).toBe(
                (await freshAnswer(project, (child) => lazyOf(child, project)))
                    .facts
            )
        })
    }
)
