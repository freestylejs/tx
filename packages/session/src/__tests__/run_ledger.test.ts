/**
 * Core tier: when the run ledger keeps an entry's last revision (architecture §8). An event that only another entry's
 * revision depends on keeps it; one its own revision depends on does not, under any name of the file: a file its run
 * read through a symbolic link is its own when the event names the link's target, and the other way around, the link
 * followed where it points when the entry is judged. A run whose reads are unknown, or one of whose recorded reads
 * changed since (a file's bytes, a variable's value), is never kept.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import type { EntryRevision } from '../pipeline/entry_revision.ts'
import { RunLedger, type RunReadFiles } from '../pipeline/run_ledger.ts'

/** A revision with these inputs; the ledger reads nothing else of it. */
const revisionOf = (...inputs: string[]) =>
    ({ inputs: new Set(inputs) }) as unknown as EntryRevision

/** Each revision's read files and whether its variables hold, as a test sets them. */
class Reads implements RunReadFiles {
    readonly read = new Map<EntryRevision, ReadonlySet<string> | null>()
    readonly drifted = new Set<EntryRevision>()
    checks = 0

    files(revision: EntryRevision) {
        return this.read.get(revision) ?? null
    }

    readsHold(revision: EntryRevision) {
        this.checks++
        return !this.drifted.has(revision)
    }
}

/** A project with `palette.json` and `palette-link.json`, a symbolic link to it, and one ledger of two entries. */
function twoEntries(alphaRead: string, betaRead: string) {
    const root = tempProject({
        'palette.json': '{}\n',
        'alpha.css': '',
        'beta.css': '',
    })
    fs.symlinkSync('palette.json', path.join(root, 'palette-link.json'))
    const file = (name: string) => path.join(root, name)
    const reads = new Reads()
    const alpha = revisionOf(file('alpha.css'))
    const beta = revisionOf(file('beta.css'))
    reads.read.set(alpha, new Set([file(alphaRead)]))
    reads.read.set(beta, new Set([file(betaRead)]))
    const ledger = new RunLedger(reads)
    ledger.ran('alpha', alpha)
    ledger.ran('beta', beta)
    return { file, reads, alpha, beta, ledger }
}

describe('RunLedger', () => {
    test('read validation is needed only when a revision could be kept', () => {
        const { file, ledger, reads, beta } = twoEntries(
            'palette.json',
            'beta.css'
        )
        assert.equal(
            ledger.keptWith('beta', [{ file: file('new.ts'), kind: 'add' }]),
            null
        )
        assert.equal(
            ledger.keptWith('beta', [
                { file: file('beta.css'), kind: 'change' },
            ]),
            null
        )
        assert.equal(reads.checks, 0)
        assert.equal(
            ledger.keptWith('beta', [
                { file: file('palette.json'), kind: 'change' },
            ]),
            beta
        )
        assert.equal(reads.checks, 1)
    })

    test("an event of another entry's file keeps the entry; one of its own does not", () => {
        const { file, ledger, beta } = twoEntries('palette.json', 'beta.css')
        const change = { file: file('palette.json'), kind: 'change' } as const
        assert.equal(ledger.keptWith('beta', [change]), beta)
        assert.equal(ledger.keptWith('alpha', [change]), null)
    })

    test('a file read through a symbolic link is the same file as its target, under either name in the event', () => {
        const { file, ledger } = twoEntries('palette.json', 'palette-link.json')
        for (const name of ['palette.json', 'palette-link.json'])
            for (const entry of ['alpha', 'beta'])
                assert.equal(
                    ledger.keptWith(entry, [
                        { file: file(name), kind: 'change' },
                    ]),
                    null,
                    `${entry} after an event of ${name}`
                )
    })

    test('an input reached through a symbolic link is the same file as its target', () => {
        const root = tempProject({ 'palette.json': '{}\n', 'alpha.css': '' })
        fs.symlinkSync('palette.json', path.join(root, 'palette-link.json'))
        const reads = new Reads()
        const alpha = revisionOf(path.join(root, 'palette.json'))
        const beta = revisionOf(path.join(root, 'palette-link.json'))
        reads.read.set(alpha, new Set())
        reads.read.set(beta, new Set())
        const ledger = new RunLedger(reads)
        ledger.ran('alpha', alpha)
        ledger.ran('beta', beta)
        const change = {
            file: path.join(root, 'palette.json'),
            kind: 'change',
        } as const
        assert.equal(ledger.keptWith('beta', [change]), null)
    })

    test('a run whose reads are unknown, or one of whose reads changed since, is never kept', () => {
        const { file, reads, ledger, beta } = twoEntries(
            'palette.json',
            'beta.css'
        )
        const change = { file: file('palette.json'), kind: 'change' } as const
        reads.drifted.add(beta)
        assert.equal(ledger.keptWith('beta', [change]), null, 'a read changed')
        reads.drifted.delete(beta)
        reads.read.set(beta, null)
        assert.equal(ledger.keptWith('beta', [change]), null, 'reads unknown')
    })

    test('an entry kept once is judged by where its link points when it is judged again', () => {
        const { file, ledger, beta } = twoEntries(
            'palette-b.json',
            'palette-link.json'
        )
        fs.writeFileSync(file('palette-b.json'), '{}\n')
        const change = { file: file('palette-b.json'), kind: 'change' } as const
        assert.equal(
            ledger.keptWith('beta', [change]),
            beta,
            'the link points at palette.json'
        )
        fs.symlinkSync('palette-b.json', file('next.json'))
        fs.renameSync(file('next.json'), file('palette-link.json'))
        assert.equal(
            ledger.keptWith('beta', [change]),
            null,
            'the link points at palette-b.json now'
        )
    })
})
