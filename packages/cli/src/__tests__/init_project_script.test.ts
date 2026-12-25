/**
 * The project script `tx init` writes: exactly `tx prepare || echo ...`, only for a
 * `"private": true` package with no `scripts.postinstall`, in the manifest's own layout; every other case is left
 * byte for byte with the line as advice; no `package.json` is created; a symlink is not written through.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { ProjectFiles } from '../commands/init/project_files.ts'
import {
    PostinstallScript,
    PREPARE_POSTINSTALL,
} from '../commands/init/project_script.ts'

const script = () => new PostinstallScript(new ProjectFiles())

const manifestOf = (root: string) =>
    fs.readFileSync(path.join(root, 'package.json'), 'utf8')

describe('the project script tx init writes', () => {
    test('is cmd.exe-safe text that recovers and never fails the install', () => {
        assert.equal(
            PREPARE_POSTINSTALL,
            'tx prepare || echo tailwind-x types not prepared, run tx prepare'
        )
        assert.doesNotMatch(
            PREPARE_POSTINSTALL.split('|| echo ')[1]!,
            /[()&|<>^%]/u
        )
    })

    test('a private package with no postinstall gets exactly the script, in its own layout', async () => {
        const four = tempProject({
            'package.json':
                '{\n    "name": "app",\n    "private": true,\n    "files": ["dist"]\n}\n',
        })
        assert.deepEqual(await script().add(four), { kind: 'written' })
        const written = manifestOf(four)
        assert.deepEqual(JSON.parse(written), {
            name: 'app',
            private: true,
            files: ['dist'],
            scripts: { postinstall: PREPARE_POSTINSTALL },
        })
        assert.match(written, /^\{\n {4}"name": "app",\n/u)
        assert.ok(written.endsWith('}\n'))
        const tabbed = tempProject({
            'package.json':
                '{\n\t"private": true,\n\t"scripts": {\n\t\t"build": "vite build"\n\t}\n}',
        })
        await script().add(tabbed)
        assert.equal(
            manifestOf(tabbed),
            `{\n\t"private": true,\n\t"scripts": {\n\t\t"build": "vite build",\n\t\t"postinstall": "${PREPARE_POSTINSTALL}"\n\t}\n}`
        )
        const crlf = tempProject({
            'package.json': '{\r\n  "private": true\r\n}\r\n',
        })
        await script().add(crlf)
        assert.equal(
            manifestOf(crlf),
            `{\r\n  "private": true,\r\n  "scripts": {\r\n    "postinstall": "${PREPARE_POSTINSTALL}"\r\n  }\r\n}\r\n`
        )
        const oneLine = tempProject({ 'package.json': '{"private":true}\n' })
        await script().add(oneLine)
        assert.equal(
            manifestOf(oneLine),
            `{"private":true,"scripts":{"postinstall":"${PREPARE_POSTINSTALL}"}}\n`
        )
    })

    test('anything but a private package with no postinstall is left byte for byte, with the line as advice', async () => {
        const cases = {
            'an existing postinstall':
                '{ "private": true, "scripts": { "postinstall": "husky && patch-package" } }\n',
            'no private field': '{ "name": "lib" }\n',
            'a string private': '{ "private": "true" }\n',
            'private false': '{ "private": false }\n',
            'invalid JSON': '{ "private": true,\n',
            'not an object': '[]\n',
            'scripts that are not an object':
                '{ "private": true, "scripts": [] }\n',
        }
        for (const [name, source] of Object.entries(cases)) {
            const root = tempProject({ 'package.json': source })
            const file = path.join(root, 'package.json')
            const before = fs.statSync(file)
            const result = await script().add(root)
            assert.equal(result.kind, 'advice', name)
            assert.ok(
                result.kind === 'advice' &&
                    result.advice.includes(PREPARE_POSTINSTALL),
                name
            )
            assert.equal(manifestOf(root), source, name)
            assert.equal(fs.statSync(file).mtimeMs, before.mtimeMs, name)
        }
    })

    test('the exact script already present is not rewritten; no package.json is created; a symlink is not written through', async () => {
        const root = tempProject({
            'package.json': JSON.stringify(
                {
                    private: true,
                    scripts: { postinstall: PREPARE_POSTINSTALL },
                },
                null,
                2
            ),
        })
        const file = path.join(root, 'package.json')
        const before = fs.statSync(file)
        assert.deepEqual(await script().add(root), { kind: 'present' })
        assert.equal(fs.statSync(file).mtimeMs, before.mtimeMs)
        assert.equal(fs.statSync(file).ino, before.ino)
        const empty = tempProject({})
        const none = await script().add(empty)
        assert.equal(none.kind, 'advice')
        assert.match(
            (none as { advice: string }).advice,
            /^There is no package\.json, so tx init added no postinstall/u
        )
        assert.equal(fs.existsSync(path.join(empty, 'package.json')), false)
        const target = tempProject({ 'package.json': '{ "private": true }\n' })
        const linked = tempProject({})
        fs.symlinkSync(
            path.join(target, 'package.json'),
            path.join(linked, 'package.json')
        )
        assert.equal((await script().add(linked)).kind, 'advice')
        assert.equal(manifestOf(target), '{ "private": true }\n')
    })
})
