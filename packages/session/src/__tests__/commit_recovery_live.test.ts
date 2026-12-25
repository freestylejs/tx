/** I9: a cleanup fault after one backup deletion preserves the session and its output set. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

/** A whole second: Node.js 22 writes a file's times back only to the microsecond. */
const OLD = new Date('2021-06-01T00:00:00Z')

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const FILES = {
    'tx.config.ts': `export default { entries: {
        app: { css: './app.css', include: ['./app.ts'], output: './dist/app.css' },
        admin: { css: './admin.css', include: ['./admin.ts'], output: './dist/admin.css' },
    } }\n`,
    'app.css': '@import "tailwindcss";\n',
    'admin.css': '@import "tailwindcss";\n',
    'app.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ padding: 'p-4' })\n`,
    'admin.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ margin: 'm-2' })\n`,
}

function outputs(root: string): Map<string, string> {
    return new Map(
        fs
            .readdirSync(path.join(root, 'dist'))
            .sort()
            .map((name) => {
                const file = path.join(root, 'dist', name)
                return [
                    name,
                    `${fs.statSync(file).mtimeMs}:${fs.readFileSync(file, 'utf8')}`,
                ]
            })
    )
}

for (const edge of EDGES)
    describe(
        `commit cleanup recovery on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('a failed apply restores outputs, keeps the committed revision and recovers on retry', async () => {
                const root = fs.realpathSync(edgeProject(edge, FILES))
                let armed = false
                let seen = 0
                const session = await Session.start({
                    root,
                    commitFaults: (phase) => {
                        if (armed && phase === 'cleanup' && seen++ === 1) {
                            armed = false
                            throw new Error('injected late cleanup')
                        }
                    },
                })
                try {
                    const before = await session.apply([])
                    for (const name of ['app.css', 'admin.css'])
                        fs.utimesSync(path.join(root, 'dist', name), OLD, OLD)
                    const disk = outputs(root)
                    const app = path.join(root, 'app.ts')
                    const admin = path.join(root, 'admin.ts')
                    fs.writeFileSync(app, FILES['app.ts'].replace('p-4', 'p-7'))
                    fs.writeFileSync(
                        admin,
                        FILES['admin.ts'].replace('m-2', 'm-9')
                    )
                    const changes = [app, admin].map((file) => ({
                        file,
                        kind: 'change' as const,
                    }))
                    armed = true
                    await assert.rejects(
                        session.apply(changes),
                        (error: unknown) =>
                            error instanceof TxError &&
                            error.diagnostics.some((row) =>
                                /injected late cleanup/u.test(row.message)
                            )
                    )
                    assert.equal(session.current, before)
                    assert.equal(
                        session.css('app'),
                        before.entries.get('app')!.css
                    )
                    assert.deepEqual(outputs(root), disk)
                    await session.apply(changes)
                    assert.match(session.css('app'), /\.p-7/u)
                    assert.match(session.css('admin'), /\.m-9/u)
                    assert.deepEqual(
                        [...outputs(root).keys()],
                        ['admin.css', 'app.css']
                    )
                } finally {
                    await session.dispose()
                }
            })
        }
    )
