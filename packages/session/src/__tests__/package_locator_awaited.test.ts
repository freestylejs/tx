/**
 * Unit tier: a configured package whose index is missing is TX1602, and the error names the files whose creation would
 * resolve it (`details.awaitedFiles`): the path specifier's file, the file `txManifest` names, or every fallback. A
 * package that is not installed names none (an install is no edit a session follows). A host watches those files.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { PackageLocator } from '../packages/package_locator.ts'

/** The TX1602 `locate` rejects with: its message and the files it awaits. */
async function refusal(root: string, specifier: string) {
    const error = await new PackageLocator(root).locate(specifier).then(
        () => null,
        (failure: unknown) => failure
    )
    assert.ok(error instanceof TxError, String(error))
    assert.equal(error.diagnostic.code, 'TX1602')
    return {
        message: error.diagnostic.message,
        details: error.diagnostic.details,
    }
}

describe('a missing package index is awaited', () => {
    test('txManifest names a file that does not exist: that file', async () => {
        const root = tempProject({
            'node_modules/@acme/kit/package.json': JSON.stringify({
                name: '@acme/kit',
                txManifest: 'dist/tx/app.txm',
            }),
        })
        const { message, details } = await refusal(root, '@acme/kit')
        assert.match(message, /names dist\/tx\/app\.txm, which does not exist/u)
        assert.deepEqual(details, {
            specifier: '@acme/kit',
            awaitedFiles: [
                path.join(root, 'node_modules/@acme/kit/dist/tx/app.txm'),
            ],
        })
    })

    test('no txManifest: every fallback', async () => {
        const root = tempProject({
            'node_modules/@acme/kit/package.json': JSON.stringify({
                name: '@acme/kit',
            }),
        })
        const directory = path.join(root, 'node_modules/@acme/kit')
        const { details } = await refusal(root, '@acme/kit')
        assert.deepEqual(details, {
            specifier: '@acme/kit',
            awaitedFiles: [
                'tx/package.txm',
                'dist/tx/package.txm',
                'package.txm',
                'dist/package.txm',
            ].map((file) => path.join(directory, file)),
        })
    })

    test('a path specifier: the file it names', async () => {
        const root = tempProject({ 'package.json': '{}' })
        const { details } = await refusal(root, './vendor/kit.txm')
        assert.deepEqual(details, {
            specifier: './vendor/kit.txm',
            awaitedFiles: [path.join(root, 'vendor/kit.txm')],
        })
    })

    test('a package that is not installed awaits nothing', async () => {
        const root = tempProject({ 'package.json': '{}' })
        const { message, details } = await refusal(root, '@acme/none')
        assert.match(message, /is not installed/u)
        assert.equal(details, undefined)
    })
})
