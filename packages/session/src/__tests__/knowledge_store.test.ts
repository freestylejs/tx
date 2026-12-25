import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
    defineRecord,
    field,
    LevelOneRecord,
    storeFileText,
    TxError,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import {
    FileKnowledgeStore,
    STORE_DIRECTORY,
    type StoreMode,
} from '../store/knowledge_store.ts'
import { tempProject as project } from '@tailwind-x/testkit'

const Sample = defineRecord('tx-test-sample', {
    classes: field.array(field.string()),
})
const VALUE = { classes: ['p-4', 'flex'] }
const KEY = { tailwind: 'sha256:aa', reads: ['sha256:bb'] }

const storeAt = (root: string, mode: StoreMode = 'read-write', code = 'v1') =>
    new FileKnowledgeStore(root, mode, code)

function recordFile(store: FileKnowledgeStore): string {
    const digest = store.digestOf(Sample, KEY).slice('sha256:'.length)
    return path.join(store.directory, `${Sample.name}.${digest}.json`)
}

/** A TX0004 that names the store directory. */
function storeFailure(error: unknown): boolean {
    assert.ok(error instanceof TxError, String(error))
    assert.equal(error.diagnostic.code, 'TX0004')
    assert.match(error.message, /node_modules[\\/].cache[\\/]tailwind-x/u)
    return true
}

describe('knowledge store (architecture §7, I2, I3)', () => {
    test('lives in node_modules/.cache/tailwind-x, created on the first write', async () => {
        const root = project({})
        const store = storeAt(root)
        assert.equal(store.directory, path.join(root, STORE_DIRECTORY))
        assert.equal(await store.read(Sample, KEY), undefined)
        assert.equal(fs.existsSync(store.directory), false)
        await store.write(Sample, KEY, VALUE)
        assert.deepEqual(await store.read(Sample, KEY), VALUE)
    })

    test('a one-byte change of the key, the record type or the code version misses', async () => {
        const root = project({})
        await storeAt(root).write(Sample, KEY, VALUE)
        assert.equal(
            await storeAt(root).read(Sample, { ...KEY, tailwind: 'sha256:ab' }),
            undefined
        )
        const Other = defineRecord('tx-test-other', {
            classes: field.array(field.string()),
        })
        assert.equal(await storeAt(root).read(Other, KEY), undefined)
        assert.equal(
            await storeAt(root, 'read-write', 'v2').read(Sample, KEY),
            undefined
        )
        assert.deepEqual(await storeAt(root).read(Sample, KEY), VALUE)
    })

    test('a corrupt, truncated or mismatched record is deleted and misses', async () => {
        const corruptions: [string, (text: string) => string][] = [
            ['truncated', (text) => text.slice(0, -3)],
            ['flipped byte', (text) => text.replace('p-4', 'p-5')],
            ['no header', (text) => text.slice(text.indexOf('\n') + 1)],
            [
                'other key digest',
                (text) => text.replace(/ sha256:[0-9a-f]{4}/u, ' sha256:0000'),
            ],
            ['empty', () => ''],
        ]
        for (const [name, corrupt] of corruptions) {
            const root = project({})
            const store = storeAt(root)
            await store.write(Sample, KEY, VALUE)
            const file = recordFile(store)
            fs.writeFileSync(file, corrupt(fs.readFileSync(file, 'utf8')))
            assert.equal(await storeAt(root).read(Sample, KEY), undefined, name)
            assert.equal(fs.existsSync(file), false, `${name}: deleted`)
            await storeAt(root).write(Sample, KEY, VALUE)
            assert.deepEqual(await storeAt(root).read(Sample, KEY), VALUE, name)
        }
    })

    test('a schema change is a code change: the record of the older code misses, it is never read unchecked', async () => {
        const root = project({})
        await storeAt(root, 'read-write', 'v1').write(Sample, KEY, VALUE)
        const Wider = defineRecord('tx-test-sample', {
            classes: field.array(field.integer()),
        })
        assert.equal(
            await storeAt(root, 'read-write', 'v2').read(Wider, KEY),
            undefined
        )
    })

    test('a record whose bytes match their digest is read without running the schema again', async () => {
        const root = project({})
        const store = storeAt(root)
        await store.write(Sample, KEY, VALUE)
        // Only this code's own encode output can carry its key and payload digests: the schema is not re-run.
        const file = recordFile(store)
        const payload = JSON.stringify({
            format: 1,
            record: Sample.name,
            value: { classes: ['p-4'], extra: true },
        })
        fs.writeFileSync(
            file,
            storeFileText(store.digestOf(Sample, KEY), payload)
        )
        assert.deepEqual(await storeAt(root).read(Sample, KEY), {
            classes: ['p-4'],
            extra: true,
        })
        // The envelope is still checked: another record's text misses and is deleted.
        fs.writeFileSync(
            file,
            storeFileText(
                store.digestOf(Sample, KEY),
                JSON.stringify({ format: 1, record: 'tx-other', value: VALUE })
            )
        )
        assert.equal(await storeAt(root).read(Sample, KEY), undefined)
        assert.equal(fs.existsSync(file), false)
    })

    test('read-only (tx check): reads hits, and creates, deletes or touches nothing', async () => {
        const root = project({})
        await storeAt(root).write(Sample, KEY, VALUE)
        const file = recordFile(storeAt(root))
        const old = new Date('2020-01-01T00:00:00Z')
        fs.utimesSync(file, old, old)
        const readOnly = new FileKnowledgeStore(root, 'read-only', 'v1')
        assert.deepEqual(await readOnly.read(Sample, KEY), VALUE)
        assert.equal(fs.statSync(file).mtimeMs, old.getTime())
        await readOnly.write(Sample, { other: 1 }, VALUE)
        assert.equal(fs.readdirSync(readOnly.directory).length, 1)
        fs.writeFileSync(file, 'garbage')
        assert.equal(await readOnly.read(Sample, KEY), undefined)
        assert.equal(fs.existsSync(file), true)
        const fresh = project({})
        await new FileKnowledgeStore(fresh, 'read-only', 'v1').write(
            Sample,
            KEY,
            VALUE
        )
        assert.equal(fs.existsSync(path.join(fresh, 'node_modules')), false)
    })

    test('bypass (--no-cache) neither reads nor writes', async () => {
        const root = project({})
        await storeAt(root).write(Sample, KEY, VALUE)
        const bypass = new FileKnowledgeStore(root, 'bypass', 'v1')
        assert.equal(await bypass.read(Sample, KEY), undefined)
        const fresh = project({})
        await new FileKnowledgeStore(fresh, 'bypass', 'v1').write(
            Sample,
            KEY,
            VALUE
        )
        assert.equal(fs.existsSync(path.join(fresh, 'node_modules')), false)
    })

    test('a file where the directory belongs, a symlinked directory or record, and an unwritable directory are TX0004', async () => {
        const blocked = project({ 'node_modules/.cache/tailwind-x': 'a file' })
        await assert.rejects(
            storeAt(blocked).write(Sample, KEY, VALUE),
            storeFailure
        )
        await assert.rejects(storeAt(blocked).read(Sample, KEY), storeFailure)

        const linked = project({ 'elsewhere/.keep': '' })
        fs.mkdirSync(path.join(linked, 'node_modules/.cache'), {
            recursive: true,
        })
        fs.symlinkSync(
            path.join(linked, 'elsewhere'),
            path.join(linked, STORE_DIRECTORY)
        )
        await assert.rejects(storeAt(linked).read(Sample, KEY), storeFailure)

        const record = project({})
        const store = storeAt(record)
        await store.write(Sample, KEY, VALUE)
        const file = recordFile(store)
        fs.renameSync(file, `${file}.real`)
        fs.symlinkSync(`${file}.real`, file)
        await assert.rejects(storeAt(record).read(Sample, KEY), storeFailure)

        if (process.getuid?.() !== 0) {
            const locked = project({})
            fs.mkdirSync(path.join(locked, STORE_DIRECTORY), {
                recursive: true,
            })
            fs.chmodSync(path.join(locked, STORE_DIRECTORY), 0o500)
            await assert.rejects(
                storeAt(locked).write(Sample, KEY, VALUE),
                storeFailure
            )
            fs.chmodSync(path.join(locked, STORE_DIRECTORY), 0o700)
        }
    })

    test('a stalled store (I10): a FIFO where a record belongs is TX0004 at once, never opened', async () => {
        const root = project({})
        const store = storeAt(root)
        await store.write(Sample, KEY, VALUE)
        const file = recordFile(store)
        fs.rmSync(file)
        execFileSync('mkfifo', [file])
        const started = performance.now()
        await assert.rejects(storeAt(root).read(Sample, KEY), storeFailure)
        await assert.rejects(storeAt(root).locate(Sample, KEY), storeFailure)
        await assert.rejects(
            storeAt(root, 'read-only').read(Sample, KEY),
            storeFailure
        )
        // Opening the FIFO would block until a writer came; the refusal is a stat, so it is immediate.
        assert.ok(performance.now() - started < 2_000)
        assert.ok(
            fs.lstatSync(file).isFIFO(),
            'the store left the FIFO as it was'
        )
    })

    test('the store stays within its bound, evicting the least recently used records', async () => {
        const root = project({})
        const big = { classes: ['x'.repeat(4000)] }
        const store = new FileKnowledgeStore(root, 'read-write', 'v1', 10_000)
        await store.write(Sample, { n: 1 }, big)
        await store.write(Sample, { n: 2 }, big)
        const files = fs.readdirSync(store.directory)
        const first = path.join(
            store.directory,
            files.find((name) =>
                name.includes(store.digestOf(Sample, { n: 1 }).slice(7))
            )!
        )
        const second = path.join(
            store.directory,
            files.find((name) =>
                name.includes(store.digestOf(Sample, { n: 2 }).slice(7))
            )!
        )
        fs.utimesSync(first, new Date(2_000_000), new Date(2_000_000))
        fs.utimesSync(second, new Date(1_000_000), new Date(1_000_000))
        // A hit makes { n: 2 } the most recently used.
        assert.deepEqual(await store.read(Sample, { n: 2 }), big)
        await store.write(Sample, { n: 3 }, big)
        assert.equal(await store.read(Sample, { n: 1 }), undefined)
        assert.deepEqual(await store.read(Sample, { n: 2 }), big)
        assert.deepEqual(await store.read(Sample, { n: 3 }), big)
        const total = fs
            .readdirSync(store.directory)
            .reduce(
                (sum, name) =>
                    sum + fs.statSync(path.join(store.directory, name)).size,
                0
            )
        assert.ok(total <= 10_000, `${total} bytes`)
    })

    test('a write leaves no temporary file behind', async () => {
        const root = project({})
        const store = storeAt(root)
        await store.write(Sample, KEY, VALUE)
        await store.write(Sample, KEY, VALUE)
        assert.deepEqual(
            fs
                .readdirSync(store.directory)
                .filter((name) => name.endsWith('.tmp')),
            []
        )
    })

    test('locate and adopt: a record another process writes by path, in the store format', async () => {
        const root = project({})
        const store = storeAt(root)
        const location = await store.locate(Sample, KEY)
        assert.ok(location)
        assert.equal(location.exists, false)
        assert.equal(location.file, recordFile(store))
        assert.equal(location.digest, store.digestOf(Sample, KEY))
        const staged = location.staged
        assert.ok(staged !== null && staged.startsWith(`${location.file}.`))
        fs.writeFileSync(
            staged,
            storeFileText(location.digest, Sample.encode(VALUE))
        )
        await store.adopt(Sample, KEY, staged)
        assert.equal(fs.existsSync(staged), false)
        assert.deepEqual(await storeAt(root).read(Sample, KEY), VALUE)
        assert.equal((await store.locate(Sample, KEY))?.exists, true)
        await store.discard(Sample, KEY)
        assert.equal(fs.existsSync(location.file), false)
    })

    test('locate per mode: bypass gives only the key digest, read-only no staged path, neither a directory', async () => {
        const root = project({})
        const bypass = new FileKnowledgeStore(root, 'bypass', 'v1')
        // The digest names Level 1's evidence (architecture §4.3), so --no-cache and a stored hit name the same knowledge.
        assert.deepEqual(await bypass.locate(Sample, KEY), {
            file: recordFile(bypass),
            digest: storeAt(root).digestOf(Sample, KEY),
            exists: false,
            staged: null,
        })
        assert.equal(fs.existsSync(bypass.directory), false)
        const readOnly = new FileKnowledgeStore(root, 'read-only', 'v1')
        assert.deepEqual(await readOnly.locate(Sample, KEY), {
            file: recordFile(readOnly),
            digest: readOnly.digestOf(Sample, KEY),
            exists: false,
            staged: null,
        })
        assert.equal(fs.existsSync(readOnly.directory), false)
        await storeAt(root).write(Sample, KEY, VALUE)
        const file = recordFile(readOnly)
        const old = new Date('2020-01-01T00:00:00Z')
        fs.utimesSync(file, old, old)
        await readOnly.touch(Sample, KEY)
        await readOnly.discard(Sample, KEY)
        assert.equal(fs.statSync(file).mtimeMs, old.getTime())
        await storeAt(root).touch(Sample, KEY)
        assert.ok(fs.statSync(file).mtimeMs > old.getTime())
    })

    test('a Level 1 key digest is the same for the same package, and one changed file changes it', () => {
        const store = storeAt(project({}))
        const key = (files: readonly (readonly [string, string])[]) => ({
            tailwind: '4.3.3',
            prefix: null,
            files,
        })
        const files = [
            ['dist/lib.js', 'sha256:01'],
            ['index.css', 'sha256:02'],
            ['package.json', 'sha256:03'],
        ] as const
        assert.equal(
            store.digestOf(LevelOneRecord, key(files)),
            store.digestOf(
                LevelOneRecord,
                key(files.map(([p, d]) => [p, d] as const))
            )
        )
        assert.notEqual(
            store.digestOf(LevelOneRecord, key(files)),
            store.digestOf(
                Sample,
                key([files[0], ['index.css', 'sha256:ff'], files[2]])
            )
        )
        assert.notEqual(
            store.digestOf(LevelOneRecord, key(files)),
            storeAt(project({}), 'read-write', 'v2').digestOf(
                LevelOneRecord,
                key(files)
            ),
            'a code-version change gives another digest'
        )
    })
})
