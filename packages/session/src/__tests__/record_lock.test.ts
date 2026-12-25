/** One publication of a config at a time: builds of one config at once keep each other's claims. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import {
    type OutputConfig,
    OutputOwnership,
} from '../commit/output_ownership.ts'
import { OutputTransaction } from '../commit/output_transaction.ts'
import { OutputRecords } from '../commit/output_record.ts'
import { PublicationLock } from '../commit/record_lock.ts'

/** One config text that computes its output from the environment (`BRAND`). */
const configOf = (root: string, brand: string): OutputConfig => ({
    file: path.join(root, 'tx.config.ts'),
    digest: 'one config text',
    entries: () => [
        { id: 'site', output: path.join(root, `public/site-${brand}.css`) },
    ],
})

/** A build of `brand`: its publication read, a pause, then its commit, as a slow build has between them. */
function build(root: string, brand: string): Promise<unknown> {
    const config = configOf(root, brand)
    const ownership = new OutputOwnership(root, path.join(root, '.tx'), config)
    const loads = [
        path.join(root, `src/brand-${brand}.css`),
        path.join(root, `public/tokens-${brand}.css`),
    ]
    return ownership.exclusively(loads, async (hold) => {
        const publication = await ownership.publication(
            config.entries().map(({ id, output }) => ({
                entry: id,
                css: { file: output, bytes: `/* ${brand} */\n` },
                inputs: [path.join(root, `src/brand-${brand}.css`)],
                loads,
            })),
            hold.removes ? 'remove' : 'keep'
        )
        await delay(100)
        const transaction = new OutputTransaction(root)
        publication.stage(transaction)
        return transaction.commit()
    })
}

function recordOf(root: string): string {
    const directory = path.join(root, '.tx/.internal')
    const [file] = fs
        .readdirSync(directory)
        .filter((name) => /^outputs\..+\.json$/u.test(name))
    assert.ok(file, 'no record')
    return fs.readFileSync(path.join(directory, file), 'utf8')
}

describe('a record is read, merged and written by one publication at a time', () => {
    test('two builds of one config at once both keep what they load', async () => {
        const root = tempProject({
            '.git/HEAD': 'ref: refs/heads/main\n',
            'tx.config.ts': 'export default {}\n',
            'src/brand-a.css': '@import "../public/tokens-a.css";\n',
            'src/brand-b.css': '@import "../public/tokens-b.css";\n',
            'public/tokens-a.css': ':root { --a: 1 }\n',
            'public/tokens-b.css': ':root { --b: 1 }\n',
        })
        await Promise.all([build(root, 'a'), build(root, 'b')])
        const record = recordOf(root)
        for (const brand of ['a', 'b']) {
            assert.match(record, new RegExp(`public/site-${brand}\\.css`, 'u'))
            assert.match(
                record,
                new RegExp(`public/tokens-${brand}\\.css`, 'u')
            )
        }
        assert.deepEqual(
            fs
                .readdirSync(path.join(root, '.tx/.internal'))
                .filter((name) => name.endsWith('.lock')),
            []
        )
    })

    test('the works of one lock never overlap, and each runs', async () => {
        const root = tempProject({})
        const file = path.join(root, 'record.json.lock')
        const lock = () => new PublicationLock([file], [], file)
        const order: string[] = []
        const work = (name: string) => async () => {
            order.push(`${name} in`)
            await delay(30)
            order.push(`${name} out`)
            return name
        }
        const done = await Promise.all(
            ['one', 'two', 'three'].map((name) => lock().holding(work(name)))
        )
        assert.deepEqual(done, ['one', 'two', 'three'])
        for (let at = 0; at < order.length; at += 2)
            assert.equal(
                order[at + 1],
                order[at]?.replace(' in', ' out'),
                order.join(', ')
            )
    })

    test('a lock its holder left when it ended is broken; a failed work leaves none', async () => {
        const root = tempProject({})
        const record = path.join(root, 'record.json')
        const ended = spawnSync(
            process.execPath,
            ['-e', 'process.stdout.write(String(process.pid))'],
            {
                encoding: 'utf8',
            }
        )
        fs.writeFileSync(`${record}.lock`, `${ended.stdout}\n`)
        const lock = new PublicationLock(
            [`${record}.lock`],
            [],
            `${record}.lock`
        )
        assert.equal(await lock.holding(async () => 'ran'), 'ran')
        await assert.rejects(
            lock.holding(async () => {
                throw new Error('the build failed')
            }),
            /the build failed/u
        )
        assert.equal(fs.existsSync(`${record}.lock`), false)
    })

    test('a lock leaves no directory it made for itself, and keeps one the work wrote in', async () => {
        const root = tempProject({})
        const record = path.join(root, '.tx/.internal/record.json')
        const lock = new PublicationLock(
            [`${record}.lock`],
            [],
            `${record}.lock`
        )
        await lock.holding(async () => 'nothing written')
        assert.equal(fs.existsSync(path.join(root, '.tx')), false)
        await lock.holding(async () => fs.promises.writeFile(record, '{}\n'))
        assert.deepEqual(fs.readdirSync(path.dirname(record)), ['record.json'])
    })

    test('a removal that comes first fails the build of another config that loaded the file', async () => {
        const root = repository()
        await publish(root, PRODUCER('v1', 'public/tokens.css'))
        let held = (): void => undefined
        const holding = new Promise<void>((resolve) => {
            held = resolve
        })
        const producer = publish(root, PRODUCER('v2', 'public/new.css'), {
            held,
            pause: delay(150),
        })
        await holding
        const consumer = publish(root, CONSUMER)
        await producer
        assert.equal(fs.existsSync(path.join(root, 'public/tokens.css')), false)
        await assert.rejects(consumer, /TX1402[\s\S]*public\/tokens\.css/u)
    })

    test('every build of a repository or workspace takes one lock file, whatever its temporary directory', async () => {
        const placesOf = async (root: string, config: string, temp: string) => {
            const before = process.env['TMPDIR']
            process.env['TMPDIR'] = temp
            try {
                return await new OutputRecords(
                    root,
                    path.join(root, '.tx'),
                    path.join(root, config)
                ).lockPlaces()
            } finally {
                if (before === undefined) delete process.env['TMPDIR']
                else process.env['TMPDIR'] = before
            }
        }
        const [first, second] = [tempProject({}), tempProject({})]
        for (const [files, places] of [
            [{ '.git/HEAD': 'ref: refs/heads/main\n' }, ['.git', '']],
            [
                {
                    'pnpm-workspace.yaml': 'packages: []\n',
                    'node_modules/.keep': '',
                },
                ['node_modules/.cache/tailwind-x', ''],
            ],
            [{ 'pnpm-workspace.yaml': 'packages: []\n' }, ['']],
        ] as const) {
            const root = tempProject(files)
            const [one, other] = [
                await placesOf(root, 'tx.config.ts', first),
                await placesOf(root, 'tx.admin.config.ts', second),
            ]
            assert.deepEqual(one, other)
            assert.deepEqual(
                one.map((file) => path.dirname(file)),
                places.map((place) => path.join(root, place))
            )
        }
    })

    test('a lock is held in each place a build can make one, and only the first lets it remove: a read-only `.git` or cache fails no build', async () => {
        const root = repository()
        fs.mkdirSync(path.join(root, 'node_modules/.cache/tailwind-x'), {
            recursive: true,
        })
        const cache = path.join(root, 'node_modules/.cache/tailwind-x')
        try {
            fs.chmodSync(path.join(root, '.git'), 0o555)
            await publish(root, PRODUCER('v1', 'public/tokens.css'))
            await publish(root, PRODUCER('v2', 'public/new.css'))
            assert.ok(
                fs.existsSync(path.join(root, 'public/tokens.css')),
                'without the lock in `.git`, a claim could come in a place this build passed'
            )
            fs.chmodSync(path.join(root, '.git'), 0o755)
            fs.chmodSync(cache, 0o555)
            await publish(root, PRODUCER('v3', 'public/third.css'))
            assert.equal(
                fs.existsSync(path.join(root, 'public/new.css')),
                false,
                'the first place is held: what no config needs goes'
            )
            // A checkout mounted read-only, with directories for the outputs and records writable.
            fs.mkdirSync(path.join(root, '.tx'), { recursive: true })
            fs.chmodSync(path.join(root, '.git'), 0o555)
            fs.chmodSync(path.join(root, 'node_modules'), 0o555)
            fs.chmodSync(root, 0o555)
            await publish(root, PRODUCER('v4', 'public/fourth.css'))
            assert.ok(fs.existsSync(path.join(root, 'public/third.css')))
            assert.ok(fs.existsSync(path.join(root, 'public/fourth.css')))
        } finally {
            fs.chmodSync(root, 0o755)
            fs.chmodSync(path.join(root, 'node_modules'), 0o755)
            fs.chmodSync(cache, 0o755)
            fs.chmodSync(path.join(root, '.git'), 0o755)
        }
    })

    test('a permission that changes during a publication splits no lock: the next build waits, and no claim is lost', async () => {
        for (const gitFirst of [0o555, 0o755] as const) {
            const root = repository()
            const git = path.join(root, '.git')
            try {
                await publish(root, PRODUCER('v1', 'public/tokens.css'))
                fs.chmodSync(git, gitFirst)
                const order: string[] = []
                let held = (): void => undefined
                const holding = new Promise<void>((resolve) => {
                    held = resolve
                })
                const producer = publish(
                    root,
                    PRODUCER('v2', 'public/new.css'),
                    {
                        held,
                        pause: delay(150),
                    }
                ).then(() => order.push('producer'))
                await holding
                fs.chmodSync(git, gitFirst === 0o555 ? 0o755 : 0o555)
                const consumer = publish(root, CONSUMER).then(
                    () => order.push('consumer'),
                    (error: unknown) => {
                        order.push('consumer failed')
                        return error
                    }
                )
                await Promise.all([producer, consumer])
                assert.deepEqual(
                    order[0],
                    'producer',
                    'the consumer waited for the producer'
                )
                const tokens = fs.existsSync(
                    path.join(root, 'public/tokens.css')
                )
                // Removed first, then the consumer's build fails (TX1402); kept, it succeeds. Never removed after its claim.
                assert.equal(
                    order[1],
                    tokens ? 'consumer' : 'consumer failed',
                    `.git ${gitFirst.toString(8)} first`
                )
                assert.equal(tokens, gitFirst === 0o555)
            } finally {
                fs.chmodSync(git, 0o755)
            }
        }
    })

    test('a claim on a file of another workspace takes that workspace’s lock: a project above waits for a removal below', async () => {
        const root = tempProject({
            'tx.consumer.config.ts': 'export default {}\n',
            'component/pnpm-workspace.yaml': 'packages: []\n',
            'component/tx.config.ts': 'export default {}\n',
            'component/src/tokens.css': ':root { --brand: red }\n',
        })
        const component = path.join(root, 'component')
        const consumer: Party = {
            ...CONSUMER,
            loads: ['tx.consumer.config.ts', 'component/public/tokens.css'],
        }
        await publish(component, PRODUCER('v1', 'public/tokens.css'))
        // Its first build loads no file of the component: its claim comes with the next.
        await publish(root, { ...consumer, loads: ['tx.consumer.config.ts'] })
        const order: string[] = []
        let held = (): void => undefined
        const holding = new Promise<void>((resolve) => {
            held = resolve
        })
        const producer = publish(component, PRODUCER('v2', 'public/new.css'), {
            held,
            pause: delay(150),
        }).then(() => order.push('producer'))
        await holding
        const claim = publish(root, consumer).then(
            () => order.push('consumer'),
            () => order.push('consumer failed')
        )
        await Promise.all([producer, claim])
        // The claim waits for the removal, which came first, and fails (TX1402): never a claim made while it removes.
        assert.deepEqual(order, ['producer', 'consumer failed'])
        assert.equal(
            fs.existsSync(path.join(component, 'public/tokens.css')),
            false
        )
    })

    test('builds of one config in no repository or workspace meet at its record, also when one claims a file of another workspace', async () => {
        const root = tempProject({
            'tx.config.ts': 'export default {}\n',
            'src/local.css': '',
            'src/external.css': '',
            'component/pnpm-workspace.yaml': 'packages: []\n',
            'component/public/tokens.css': ':root { --brand: red }\n',
        })
        const brand = (name: string, loads: readonly string[]): Party => ({
            ...PRODUCER('one config text', `public/site-${name}.css`),
            loads: [`src/${name}.css`, ...loads],
        })
        let held = (): void => undefined
        const holding = new Promise<void>((resolve) => {
            held = resolve
        })
        const local = publish(root, brand('local', []), {
            held,
            pause: delay(150),
        })
        await holding
        await Promise.all([
            local,
            publish(root, brand('external', ['component/public/tokens.css'])),
        ])
        const record = recordOf(root)
        assert.match(record, /site-local\.css/u)
        assert.match(record, /component\/public\/tokens\.css/u)
    })

    test('a claim that comes first keeps the file another config no longer writes', async () => {
        const root = repository()
        await publish(root, PRODUCER('v1', 'public/tokens.css'))
        await publish(root, CONSUMER)
        await publish(root, PRODUCER('v2', 'public/new.css'))
        assert.ok(fs.existsSync(path.join(root, 'public/tokens.css')))
    })
})

interface Party {
    readonly file: string
    readonly digest: string
    readonly output: string
    readonly loads: readonly string[]
}

const PRODUCER = (digest: string, output: string): Party => ({
    file: 'tx.config.ts',
    digest,
    output,
    loads: ['src/tokens.css'],
})

const CONSUMER: Party = {
    file: 'tx.consumer.config.ts',
    digest: 'consumer',
    output: 'public/consumer.css',
    loads: ['src/consumer.css', 'public/tokens.css'],
}

function repository(): string {
    return tempProject({
        '.git/HEAD': 'ref: refs/heads/main\n',
        'tx.config.ts': 'export default {}\n',
        'tx.consumer.config.ts': 'export default {}\n',
        'src/tokens.css': ':root { --brand: red }\n',
        'src/consumer.css': '@import "../public/tokens.css";\n',
    })
}

/** A publication of `party`'s one entry, from its read of the records to its commit; `pause` comes between them. */
function publish(
    root: string,
    party: Party,
    timing: {
        readonly held?: () => void
        readonly pause?: Promise<unknown>
    } = {}
): Promise<unknown> {
    const output = path.join(root, party.output)
    const ownership = new OutputOwnership(root, path.join(root, '.tx'), {
        file: path.join(root, party.file),
        digest: party.digest,
        entries: () => [{ id: 'site', output }],
    })
    const loads = party.loads.map((file) => path.join(root, file))
    return ownership.exclusively(loads, async (hold) => {
        timing.held?.()
        const publication = await ownership.publication(
            [
                {
                    entry: 'site',
                    css: { file: output, bytes: `/* ${party.digest} */\n` },
                    inputs: loads,
                    loads,
                },
            ],
            hold.removes ? 'remove' : 'keep'
        )
        await timing.pause
        const transaction = new OutputTransaction(root)
        publication.stage(transaction)
        return transaction.commit()
    })
}
