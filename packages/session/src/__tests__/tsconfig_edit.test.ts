/**
 * `tx init`'s tsconfig edit (getting-started, "Prepare authoring types"): the owner tsconfig gets `.tx/env.d.ts`
 * appended to its own `include` (else `files`) with comments kept; an inherited key gives advice naming the declaring
 * config; an `exclude` that removes the path gives TX0009's `files` advice; no key gives `["**\/*", ".tx/env.d.ts"]`;
 * no tsconfig gives advice. After every edit, TX0009's own check
 * (`TsconfigInclusion`) has nothing to say.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { TsconfigEditor } from '../types/tsconfig_edit.ts'
import { TsconfigInclusion } from '../types/tsconfig_inclusion.ts'

async function edit(files: Record<string, string>) {
    const root = tempProject(files)
    const env = path.join(root, '.tx', 'env.d.ts')
    const result = await new TsconfigEditor(root).include(env)
    const read = (name: string) =>
        fs.readFileSync(path.join(root, name), 'utf8')
    return {
        root,
        result,
        read,
        tx0009: () => new TsconfigInclusion(root).check(env),
    }
}

describe('tx init edits the owner tsconfig to include .tx/env.d.ts', () => {
    test('an own include gets the path after its last element; comments and a trailing comma stay', async () => {
        const text = `{
    // the app
    "compilerOptions": { "strict": true, /* yes */ },
    "include": [
        "src", // sources
        "types",
    ],
}
`
        const { result, read, tx0009 } = await edit({ 'tsconfig.json': text })
        assert.deepEqual(result, { kind: 'updated', tsconfig: 'tsconfig.json' })
        assert.equal(
            read('tsconfig.json'),
            text.replace('"types",', '"types", ".tx/env.d.ts",')
        )
        assert.equal(await tx0009(), null)
    })

    test('an empty include, and files without include, take the path in place', async () => {
        const empty = await edit({
            'tsconfig.json': '{ "include": [] }\n',
        })
        assert.equal(
            empty.read('tsconfig.json'),
            '{ "include": [".tx/env.d.ts"] }\n'
        )
        assert.equal(await empty.tx0009(), null)
        const files = await edit({
            'tsconfig.json': '{ "files": ["src/main.ts"] }\n',
        })
        assert.equal(
            files.read('tsconfig.json'),
            '{ "files": ["src/main.ts", ".tx/env.d.ts"] }\n'
        )
        assert.equal(await files.tx0009(), null)
    })

    test('no include and no files: "include": ["**/*", ".tx/env.d.ts"] last, in the file\'s indentation', async () => {
        const nested = await edit({
            'tsconfig.json':
                '{\n  "compilerOptions": {\n    "strict": true\n  }\n}\n',
        })
        assert.equal(
            nested.read('tsconfig.json'),
            '{\n  "compilerOptions": {\n    "strict": true\n  },\n  "include": ["**/*", ".tx/env.d.ts"]\n}\n'
        )
        assert.equal(await nested.tx0009(), null)
        const empty = await edit({ 'tsconfig.json': '{}\n' })
        assert.equal(
            empty.read('tsconfig.json'),
            '{\n    "include": ["**/*", ".tx/env.d.ts"]\n}\n'
        )
        assert.equal(await empty.tx0009(), null)
    })

    test('an inherited include is advice naming the declaring config; nothing is written', async () => {
        const base = '{ "include": ["src"] }\n'
        const own = '{ "extends": "./config/base.json" }\n'
        const { result, read } = await edit({
            'config/base.json': base,
            'tsconfig.json': own,
        })
        assert.deepEqual(result, {
            kind: 'inherited',
            advice: 'tsconfig.json takes its "include" from config/base.json through extends, so tx init left it unchanged: add "../.tx/env.d.ts" to the "include" of config/base.json.',
        })
        assert.equal(read('tsconfig.json'), own)
        assert.equal(read('config/base.json'), base)
    })

    test("an exclude that removes the path is TX0009's files advice; no include line is written", async () => {
        const own = '{ "include": ["src"], "exclude": [".tx"] }\n'
        const { result, read, tx0009 } = await edit({ 'tsconfig.json': own })
        assert.deepEqual(result, {
            kind: 'excluded',
            advice: 'tsconfig.json excludes .tx/env.d.ts (".tx" in the "exclude" of tsconfig.json), and "exclude" filters "include" but not "files", so tx init left it unchanged: add "files": [".tx/env.d.ts"] to tsconfig.json.',
        })
        assert.equal(read('tsconfig.json'), own)
        assert.match(
            (await tx0009())?.suggestedResolution ?? '',
            /: add "files": \["\.tx\/env\.d\.ts"\] to tsconfig\.json\.$/u
        )
    })

    test('no tsconfig is advice and writes none; an included path and a non-array include are left as they are', async () => {
        const none = await edit({ 'a.ts': '' })
        assert.equal(none.result.kind, 'absent')
        assert.match(
            (none.result as { advice: string }).advice,
            /add "\.tx\/env\.d\.ts" to its "include"/u
        )
        assert.equal(
            fs.existsSync(path.join(none.root, 'tsconfig.json')),
            false
        )
        for (const text of [
            '{ "include": ["src", ".tx/env.d.ts"] }\n',
            '{ "include": ["src", ".tx/**/*"] }\n',
            '{ "include": "src" }\n',
        ]) {
            const kept = await edit({ 'tsconfig.json': text })
            assert.deepEqual(kept.result, { kind: 'unchanged' }, text)
            assert.equal(kept.read('tsconfig.json'), text)
        }
    })

    test('tsconfig.app.json owns the sources before tsconfig.json; a solution config edits the config it references', async () => {
        const solution =
            '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }] }\n'
        const vite = await edit({
            'tsconfig.json': solution,
            'tsconfig.app.json': '{ "include": ["src"] }\n',
            'tsconfig.node.json': '{ "include": ["vite.config.ts"] }\n',
        })
        assert.deepEqual(vite.result, {
            kind: 'updated',
            tsconfig: 'tsconfig.app.json',
        })
        assert.equal(vite.read('tsconfig.json'), solution)
        assert.equal(
            vite.read('tsconfig.app.json'),
            '{ "include": ["src", ".tx/env.d.ts"] }\n'
        )
        assert.equal(await vite.tx0009(), null)
        const web = await edit({
            'tsconfig.json':
                '{ "files": [], "references": [{ "path": "./tsconfig.web.json" }] }\n',
            'tsconfig.web.json': '{ "include": ["src"] }\n',
        })
        assert.deepEqual(web.result, {
            kind: 'updated',
            tsconfig: 'tsconfig.web.json',
        })
        assert.equal(await web.tx0009(), null)
    })
})
