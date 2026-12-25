// Live tier: Level 1 through a store record the host reads and writes by path, on the oldest and newest
// edges. A stored hit answers exactly what a derivation under the same key answers (I2): the Level 1 and Level 2
// summaries, facts for a fixed candidate list, and CSS. A truncated, flipped or foreign record is invalid, never an
// error, and Level 1 is derived. Level 1's evidence digest is its store key's digest (architecture §4.3).
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
    LevelOneRecord,
    type StoredLevelOne,
    storeFilePayload,
} from '@tailwind-x/model'
import type { ChildTailwindHost } from '../host/child_host.ts'
import type { Edge } from './edges.ts'
import type { FixtureProject } from './fixture_project.ts'
import { OpenHosts } from './open_hosts.ts'

const hosts = new OpenHosts()
afterEach(() => hosts.dispose())

const CANDIDATES = [
    'p-4',
    'md:hover:bg-red-50',
    'p-[13px]',
    'bg-red-500/50',
    'text-lg',
    'shadow-sm',
    'card',
    '[--card-gap:12px]',
    'nope-1',
]
const FILES = {
    'entry.css':
        '@import "tailwindcss";\n@utility card {\n    gap: var(--card-gap);\n    padding: 1rem;\n}\n',
}
const KEY = 'sha256:level-one-test-key'

/** Everything a state's knowledge answers, as JSON text: byte equality is I2's. */
async function answers(
    host: ChildTailwindHost,
    project: FixtureProject,
    stored: StoredLevelOne | null
) {
    await host.loadState(project.root, project.entry())
    const levelOne = await host.level1(project.root, {
        stored,
        summary: true,
    })
    const levelOneFacts = (await host.facts(CANDIDATES)).result
    const levelTwo = (await host.level2()).result
    const facts = (await host.facts(CANDIDATES)).result
    const css = (await host.build(CANDIDATES)).result.css
    return {
        stored: levelOne.result.stored,
        computeMs: levelOne.computeMs,
        text: JSON.stringify({
            summary: levelOne.result.summary,
            levelOneFacts,
            levelTwo,
            facts,
            css,
        }),
    }
}

describe.each(['4.0.0', '4.3.5'] as const)(
    'Level 1 store record on %s',
    { timeout: 180_000 },
    (edge: Edge) => {
        test('write, then a stored hit in a fresh child, answers byte-identically to a derivation', async () => {
            const { project, host } = hosts.open(edge, FILES)
            const record = project.path('level-one.record')
            // --no-cache: the session sends the key with nothing to read or write.
            const derived = await answers(host, project, {
                key: KEY,
                read: null,
                write: null,
            })
            expect(derived.stored).toEqual({ read: 'none', written: false })

            const writer = hosts.open(edge, {}).host
            const written = await answers(writer, project, {
                key: KEY,
                read: null,
                write: record,
            })
            expect(written.stored).toEqual({ read: 'none', written: true })
            expect(written.text).toBe(derived.text)
            expect(
                readFileSync(record, 'utf8').startsWith(
                    `tx-store 1 ${KEY} sha256:`
                )
            ).toBe(true)
            // The host writes with encodeTrusted: its record is already canonical, so the text equals encode's.
            const payload = storeFilePayload(readFileSync(record, 'utf8'), KEY)!
            expect(
                LevelOneRecord.encode(LevelOneRecord.decode(payload)) ===
                    payload
            ).toBe(true)

            const reader = hosts.open(edge, {}).host
            const hit = await answers(reader, project, {
                key: KEY,
                read: record,
                write: null,
            })
            expect(hit.stored).toEqual({ read: 'hit', written: false })
            expect(hit.text).toBe(derived.text)
            expect(hit.computeMs).toBeLessThan(derived.computeMs)
        })

        test('a truncated, flipped or foreign record is invalid; Level 1 is derived and written anew', async () => {
            const { project } = hosts.open(edge, FILES)
            const record = project.path('level-one.record')
            const baseline = await answers(hosts.open(edge, {}).host, project, {
                key: KEY,
                read: null,
                write: record,
            })
            const good = readFileSync(record, 'utf8')
            const flipAt = good.length - 1000
            const cases = {
                truncated: good.slice(0, good.length / 2),
                flipped: `${good.slice(0, flipAt)}${good[flipAt] === 'a' ? 'b' : 'a'}${good.slice(flipAt + 1)}`,
                // A record of another key: its header names that key.
                foreign: good.replace(KEY, 'sha256:another-key'),
            }
            for (const [name, text] of Object.entries(cases)) {
                writeFileSync(record, text)
                const rewritten = path.join(project.root, `${name}.record`)
                const result = await answers(
                    hosts.open(edge, {}).host,
                    project,
                    {
                        key: KEY,
                        read: record,
                        write: rewritten,
                    }
                )
                expect({ name, ...result.stored }).toEqual({
                    name,
                    read: 'invalid',
                    written: true,
                })
                expect({ name, text: result.text }).toEqual({
                    name,
                    text: baseline.text,
                })
            }
        })
        test('the Level 1 digest is the key digest; the Level 2 digest follows the key and the project', async () => {
            const { project, host } = hosts.open(edge, FILES)
            const digests = async (key: string) => {
                await host.loadState(project.root, project.entry())
                const levelOne = await host.level1(project.root, {
                    stored: { key, read: null, write: null },
                    summary: true,
                })
                const levelTwo = await host.level2()
                return {
                    levelOne: levelOne.result.summary!.digest,
                    levelTwo: levelTwo.result.summary.digest,
                }
            }
            const first = await digests(KEY)
            expect(first.levelOne).toBe(KEY)
            // The same package in a fresh child under the same key: the same knowledge, named the same.
            const again = hosts.open(edge, {}).host
            await again.loadState(project.root, project.entry())
            const repeated = await again.level1(project.root, {
                stored: { key: KEY, read: null, write: null },
                summary: true,
            })
            expect(repeated.result.summary!.digest).toBe(KEY)
            expect((await again.level2()).result.summary.digest).toBe(
                first.levelTwo
            )
            // Another key (a changed package file or code version) names other knowledge, at both levels.
            const other = hosts.open(edge, FILES)
            await other.host.loadState(
                other.project.root,
                other.project.entry()
            )
            const otherKey = await other.host.level1(other.project.root, {
                stored: { key: 'sha256:another-key', read: null, write: null },
                summary: true,
            })
            expect(otherKey.result.summary!.digest).toBe('sha256:another-key')
            expect((await other.host.level2()).result.summary.digest).not.toBe(
                first.levelTwo
            )
            // A project edit under the same key changes the Level 2 digest only.
            project.write(
                'entry.css',
                `${FILES['entry.css']}@utility frame {\n    border-width: 3px;\n}\n`
            )
            const edited = await digests(KEY)
            expect(edited.levelOne).toBe(KEY)
            expect(edited.levelTwo).not.toBe(first.levelTwo)
        })
    }
)
