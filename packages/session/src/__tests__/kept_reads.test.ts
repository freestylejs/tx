/**
 * Core tier: the reads a text or class edit keeps between runs (architecture §8, the edit row). A run that follows file
 * events reads only what changed, checked by one stamp per kept text; a full run reads everything; each event drops
 * exactly what it can change; a kept text whose file is gone (a missed `unlink`) is reported, never served.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import {
    DISK_READER,
    KeptReads,
    type TextReader,
    VanishedFile,
} from '../pipeline/kept_reads.ts'

/** Files in memory, each with a stamp a test sets; every stamp and read is counted. */
class MemoryFiles implements TextReader {
    readonly files = new Map<string, { text: string; stamp: string }>()
    stamps = 0
    reads: string[] = []

    write(
        file: string,
        text: string,
        stamp = `${text.length}:${this.files.size}`
    ) {
        this.files.set(file, { text, stamp })
    }

    stamp(file: string): string | null {
        this.stamps += 1
        return this.files.get(file)?.stamp ?? null
    }

    read(file: string): Promise<string> {
        this.reads.push(file)
        const known = this.files.get(file)
        return known === undefined
            ? Promise.reject(
                  Object.assign(new Error(`ENOENT ${file}`), { code: 'ENOENT' })
              )
            : Promise.resolve(known.text)
    }
}

function setup() {
    const disk = new MemoryFiles()
    disk.write('/p/a.ts', 'a', 'sa')
    disk.write('/p/b.ts', 'b', 'sb')
    return { disk, kept: new KeptReads(disk) }
}

const texts = async (kept: KeptReads, files: readonly string[]) =>
    Object.fromEntries(await kept.read(files))

describe('kept reads', () => {
    test('a run after file events reads only the texts whose stamp moved; within a run each text is read once', async () => {
        const { disk, kept } = setup()
        kept.begin(false)
        assert.deepEqual(await texts(kept, ['/p/a.ts', '/p/b.ts']), {
            '/p/a.ts': 'a',
            '/p/b.ts': 'b',
        })
        assert.deepEqual(await texts(kept, ['/p/b.ts']), { '/p/b.ts': 'b' })
        assert.deepEqual(disk.reads, ['/p/a.ts', '/p/b.ts'])
        assert.equal(disk.stamps, 2, 'within the run nothing is stat-ed again')
        assert.equal(kept.diskReads, 2)

        // A host missed the event of b: its stamp moved, so the next edit run reads it again.
        disk.write('/p/b.ts', 'b2', 'sb2')
        disk.reads = []
        kept.begin(true)
        assert.deepEqual(await texts(kept, ['/p/a.ts', '/p/b.ts']), {
            '/p/a.ts': 'a',
            '/p/b.ts': 'b2',
        })
        assert.deepEqual(disk.reads, ['/p/b.ts'])
        assert.equal(kept.diskReads, 3)
    })

    test('a change event drops that text even when its stamp did not move; a full run reads everything', async () => {
        const { disk, kept } = setup()
        kept.begin(false)
        await kept.read(['/p/a.ts', '/p/b.ts'])
        // Same stamp, new bytes: only the event can tell (a coarse clock); the event is trusted to drop.
        disk.write('/p/a.ts', 'A', 'sa')
        kept.invalidate([{ file: '/p/a.ts', kind: 'change' }])
        disk.reads = []
        kept.begin(true)
        assert.deepEqual(await texts(kept, ['/p/a.ts', '/p/b.ts']), {
            '/p/a.ts': 'A',
            '/p/b.ts': 'b',
        })
        assert.deepEqual(disk.reads, ['/p/a.ts'])

        disk.reads = []
        kept.begin(false)
        await kept.read(['/p/a.ts', '/p/b.ts'])
        assert.deepEqual(
            disk.reads,
            ['/p/a.ts', '/p/b.ts'],
            'a full run keeps nothing'
        )
    })

    test('listings are shared within a run, refreshed next run, and dropped by file-set events', async () => {
        const { kept } = setup()
        let lists = 0
        const list = () => {
            lists += 1
            return Promise.resolve(['/p/a.ts', '/p/b.ts'])
        }
        kept.begin(false)
        assert.deepEqual(await kept.listing('own', list), [
            '/p/a.ts',
            '/p/b.ts',
        ])
        await kept.listing('own', list)
        assert.equal(lists, 1, 'one listing within the run')
        kept.begin(true)
        await kept.listing('own', list)
        kept.invalidate([{ file: '/p/a.ts', kind: 'change' }])
        await kept.listing('own', list)
        assert.equal(
            lists,
            2,
            'a new run lists again; a change within that run shares it'
        )
        const drops = [
            { file: '/p/c.ts', kind: 'add' },
            { file: '/p/a.ts', kind: 'unlink' },
            { file: '/p/.gitignore', kind: 'change' },
        ] as const
        for (const change of drops) {
            kept.invalidate([change])
            await kept.listing('own', list)
        }
        assert.equal(lists, 5)
        kept.clear()
        await kept.listing('own', list)
        assert.equal(lists, 6)
        kept.begin(false)
        await kept.listing('own', list)
        assert.equal(lists, 7, 'a full run lists again')
    })

    test('relisting retains texts and a late old listing cannot restore its admission metadata', async () => {
        const { disk, kept } = setup()
        kept.begin(false)
        await kept.read(['/p/a.ts'])
        let finish!: (files: readonly string[]) => void
        const old = kept.listing(
            'own',
            () =>
                new Promise((resolve) => {
                    finish = resolve
                })
        )
        kept.relist()
        let lists = 0
        const list = () => {
            lists += 1
            return Promise.resolve(['/p/a.ts'])
        }
        await kept.listing('own', list)
        finish(['/p/b.ts'])
        await old
        kept.invalidate([{ file: '/p/b.ts', kind: 'change' }])
        await kept.listing('own', list)
        assert.equal(
            lists,
            2,
            'an obsolete listing cannot mark b as currently listed'
        )
        kept.begin(true)
        await kept.read(['/p/a.ts'])
        assert.deepEqual(
            disk.reads,
            ['/p/a.ts'],
            'relisting keeps checked texts'
        )
    })

    test('a failed listing or read is not kept', async () => {
        const { disk, kept } = setup()
        kept.begin(false)
        await assert.rejects(
            kept.listing('own', () => Promise.reject(new Error('planted'))),
            /planted/u
        )
        assert.deepEqual(
            await kept.listing('own', () => Promise.resolve(['/p/a.ts'])),
            ['/p/a.ts']
        )
        await assert.rejects(kept.read(['/p/missing.ts']), /ENOENT/u)
        disk.write('/p/missing.ts', 'm')
        assert.deepEqual(await texts(kept, ['/p/missing.ts']), {
            '/p/missing.ts': 'm',
        })
    })

    test('a kept text whose file is gone is reported, and every listing goes', async () => {
        const { disk, kept } = setup()
        let lists = 0
        const list = () => {
            lists += 1
            return Promise.resolve(['/p/a.ts', '/p/b.ts'])
        }
        kept.begin(false)
        await kept.listing('own', list)
        await kept.read(['/p/a.ts', '/p/b.ts'])
        disk.files.delete('/p/b.ts')
        kept.begin(true)
        await assert.rejects(
            kept.read(['/p/a.ts', '/p/b.ts']),
            (error: unknown) =>
                error instanceof VanishedFile && error.file === '/p/b.ts'
        )
        await kept.listing('own', list)
        assert.equal(lists, 2)
        await assert.rejects(kept.read(['/p/b.ts']), /ENOENT/u)
    })

    test('the disk stamp moves with a later rewrite of the same size', async () => {
        const root = tempProject({ 'a.ts': 'one' })
        const file = path.join(root, 'a.ts')
        const before = DISK_READER.stamp(file)
        // File times come from a coarse clock (a few ms): a rewrite in the same tick may keep them.
        await delay(30)
        fs.writeFileSync(file, 'two')
        assert.notEqual(DISK_READER.stamp(file), before)
        assert.equal(await DISK_READER.read(file), 'two')
        assert.equal(DISK_READER.stamp(path.join(root, 'none.ts')), null)
    })
})
