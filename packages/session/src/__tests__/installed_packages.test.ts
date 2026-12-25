/** Which packages an import names, and every file a package's manifest can lead it to. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { InstalledPackages } from '../api/installed_packages.ts'

const manifest = (fields: Readonly<Record<string, unknown>>): string =>
    JSON.stringify({ name: 'pkg', ...fields })

describe('an installed package', () => {
    test('leads an import to every stylesheet its manifest names that is there, whichever condition a bundler sets', () => {
        const root = tempProject({
            'node_modules/@acme/ui/package.json': manifest({
                main: './index.js',
                style: './dist/missing.css',
                exports: {
                    '.': {
                        browser: './dist/browser.css',
                        style: ['./dist/style.css'],
                        default: './index.js',
                    },
                    './themes/*': { default: './dist/themes/*.css' },
                },
            }),
            'node_modules/@acme/ui/index.js': 'export {}\n',
            'node_modules/@acme/ui/dist/browser.css': '',
            'node_modules/@acme/ui/dist/style.css': '',
            'node_modules/@acme/ui/dist/themes/dark.css': '',
        })
        const from = path.join(root, 'src/a.ts')
        const packages = new InstalledPackages()
        const real = fs.realpathSync(path.join(root, 'node_modules/@acme/ui'))
        assert.deepEqual(
            packages.targets(from, '@acme/ui').toSorted(),
            ['dist/browser.css', 'dist/style.css', 'index.js'].map((file) =>
                path.join(real, file)
            )
        )
        assert.deepEqual(packages.targets(from, '@acme/ui/themes/dark'), [
            path.join(real, 'dist/themes/dark.css'),
        ])
        assert.deepEqual(packages.targets(from, '@acme/none'), [])
    })

    test('is one installed from a registry: a workspace package linked into a `node_modules` is not', () => {
        const root = tempProject({
            'node_modules/registry/package.json': manifest({}),
            'kit/package.json': manifest({}),
        })
        fs.symlinkSync(
            path.join(root, 'kit'),
            path.join(root, 'node_modules/kit')
        )
        const from = path.join(root, 'src/a.ts')
        const packages = new InstalledPackages()
        assert.equal(packages.installed(from, 'registry/a.css'), true)
        assert.equal(packages.installed(from, 'kit/a.css'), false)
        assert.equal(packages.installed(from, './a.css'), false)
    })
})
