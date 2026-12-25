// What a read selected, without where the project and its install sit (architecture §7: the summary covers the project's
// reads by content, without paths).
import {
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    symlinkSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { SelectedFiles } from './selected_file.ts'

const made: string[] = []
afterEach(() => {
    for (const dir of made.splice(0))
        rmSync(dir, { recursive: true, force: true })
})

/** A real temporary directory and a link to it: a project root reached through a symlink. */
function linkedRoot(): { readonly real: string; readonly link: string } {
    const dir = realpathSync(
        mkdtempSync(path.join(os.tmpdir(), 'tx-selected-'))
    )
    made.push(dir)
    const real = path.join(dir, 'real')
    mkdirSync(real)
    const link = path.join(dir, 'link')
    symlinkSync(real, link, 'dir')
    return { real, link }
}

describe('a selected file’s name', () => {
    test('a package file is named from its last node_modules, however the store nests it', () => {
        const names = new SelectedFiles('/work/app')
        const store = path.join(
            '/work/node_modules/.pnpm/@tailwindcss+oxide@4.3.3/node_modules/@tailwindcss/oxide/package.json'
        )
        expect(names.of(store)).toBe(
            'node_modules/@tailwindcss/oxide/package.json'
        )
        expect(
            names.of(
                path.join(
                    '/elsewhere/node_modules/@tailwindcss/oxide/package.json'
                )
            )
        ).toBe('node_modules/@tailwindcss/oxide/package.json')
    })

    test('a project file is named from the root, real or as given', () => {
        const { real, link } = linkedRoot()
        const names = new SelectedFiles(link)
        expect(names.of(path.join(real, 'lib', 'plugin.js'))).toBe(
            'lib/plugin.js'
        )
        // A file that does not exist keeps the path it was looked up by, under the root as given.
        expect(names.of(path.join(link, 'lib', 'package.json'))).toBe(
            'lib/package.json'
        )
    })

    test('a file outside the project is named relative to the real root', () => {
        const { real } = linkedRoot()
        const names = new SelectedFiles(real)
        expect(
            names.of(path.join(path.dirname(real), 'shared', 'plugin.js'))
        ).toBe('../shared/plugin.js')
    })
})
