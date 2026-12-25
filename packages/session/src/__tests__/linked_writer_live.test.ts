/**
 * Live tier: the linked target of a committed library on both Tailwind edges. The same library
 * packaged from two absolute roots gives identical bytes (I11); every file reads back through the authenticating
 * reader; the export map follows the library's own imports; a signed index verifies.
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { describe, test } from 'vitest'
import {
    PackageMetadataSchema,
    PackageReader,
    PackageSigner,
    packageIndexBody,
    verifyPackageSignature,
} from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { LinkedWriter } from '../packages/linked_writer.ts'
import { Session } from '../session.ts'

const FILES = {
    'tx.config.ts': `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
}
`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/button.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })
export const buttonClass = tx.className(styles.base)
`,
    'src/card.ts': `import { buttonClass } from './button'

export const card = \`rounded-lg \${buttonClass}\`
export const lazy = () => import('./lazy')
`,
    'src/lazy.ts': `export const lazyClass = 'underline'
`,
    'src/index.ts': `export { buttonClass } from './button'
export { card } from './card'
`,
}

async function packaged(edge: Edge, signer: PackageSigner | null) {
    const root = edgeProject(edge, FILES)
    const session = await Session.start({ root, css: 'served' })
    try {
        await session.commit(await session.build())
        const [entryId] = [...session.current!.entries.keys()]
        const source = await session.packageSource(entryId!, {
            name: '@acme/ui',
            version: '1.0.0',
        })
        return { root, linked: new LinkedWriter(signer).write(source) }
    } finally {
        await session.dispose()
    }
}

for (const edge of ['4.0.0', '4.3.5'] as const satisfies readonly Edge[])
    describe(`linked target on Tailwind ${edge}`, () => {
        test('two roots give the same bytes; every file authenticates; the export map follows imports', async () => {
            const first = await packaged(edge, null)
            const second = await packaged(edge, null)
            assert.notEqual(first.root, second.root)
            assert.deepEqual([...second.linked.files], [...first.linked.files])
            for (const text of first.linked.files.values()) {
                assert.ok(
                    !text.includes(first.root),
                    'no file names the producer root'
                )
                assert.ok(
                    !text.includes('"entryId"'),
                    'no file names the producer entry'
                )
            }

            const reader = new PackageReader()
            const files = first.linked.files
            const index = reader.index(
                files.get(first.linked.index)!,
                first.linked.index
            )
            assert.equal(index.manifestDigest, first.linked.manifestDigest)
            assert.deepEqual(Object.keys(index.modules), [
                'src/button.ts',
                'src/card.ts',
                'src/lazy.ts',
            ])
            for (const [id, reference] of Object.entries(index.modules))
                reader.moduleShard(
                    files.get(reference.file)!,
                    reference.file,
                    index,
                    id,
                    reference
                )
            const metadata = reader.sidecar(
                files.get(index.sidecars.metadata!.file)!,
                index.sidecars.metadata!.file,
                index,
                index.sidecars.metadata!,
                PackageMetadataSchema
            )
            assert.deepEqual(metadata.tailwindVersion, edge)
            assert.deepEqual(index.exports.buttonClass, {
                modules: ['src/button.ts'],
                imports: {},
            })
            assert.deepEqual(index.exports.card, {
                modules: ['src/button.ts', 'src/card.ts', 'src/lazy.ts'],
                imports: {},
            })
            assert.deepEqual(index.modules['src/card.ts']!.dependencies, [
                'src/button.ts',
                'src/lazy.ts',
            ])
        }, 240_000)

        test('a signed index verifies under its public key', async () => {
            const { publicKey, privateKey } = generateKeyPairSync('ed25519')
            const signer = new PackageSigner(
                'release',
                privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
            )
            const { linked } = await packaged(edge, signer)
            const index = new PackageReader().index(
                linked.files.get(linked.index)!,
                linked.index
            )
            assert.ok(index.signature)
            assert.ok(
                verifyPackageSignature(
                    packageIndexBody(index),
                    index.manifestDigest,
                    index.signature,
                    publicKey.export({ type: 'spki', format: 'pem' }).toString()
                )
            )
        }, 180_000)
    })
