/**
 * Unit tier: which file a relative or absolute import chose is recorded as facts a check reads again without resolving
 * (`bindingOf`, `FileFacts.link`; architecture §6 reload): the names tried before the chosen one by their presence, and where
 * the chosen one leads, relative to its own directory.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { onTestFinished, test } from 'vitest'
import { bindingOf } from '../child/binding.ts'
import { FileFacts } from '../host/file_facts.ts'

function tempDir(): string {
    const dir = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'tx-binding-'))
    )
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

/** Whether every fact of `binding` still holds (what a read-set check sees). */
const holds = (facts: FileFacts, binding: ReturnType<typeof bindingOf>) =>
    binding.every(([kind, file, digest]) => facts.of(kind, file) === digest)

const facts = new FileFacts()

test('an extensionless name records each name tried before the file it chose; a name tried earlier, created since, moves it', () => {
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, 'palette.json'), '{}')
    const named = path.join(dir, 'palette')
    const binding = bindingOf(named, path.join(dir, 'palette.json'), facts)
    assert.deepEqual(binding[0], ['exists', named, null])
    assert.deepEqual(binding.at(-1)?.slice(0, 2), [
        'link',
        path.join(dir, 'palette.json'),
    ])
    assert.ok(
        binding
            .slice(0, -1)
            .every(([kind, , digest]) => kind === 'exists' && digest === null)
    )
    assert.ok(holds(facts, binding))
    fs.writeFileSync(path.join(dir, 'palette.js'), 'module.exports = {}\n')
    assert.ok(!holds(facts, binding))
})

test('a name an import chose, a link: pointed at a file of the same bytes elsewhere, it moves; moved as a whole, it holds', () => {
    const dir = tempDir()
    for (const theme of ['red', 'blue']) {
        fs.mkdirSync(path.join(dir, 'project', 'themes', theme), {
            recursive: true,
        })
        fs.writeFileSync(
            path.join(dir, 'project', 'themes', theme, 'plugin.mjs'),
            'export default {}\n'
        )
    }
    const named = path.join(dir, 'project', 'active.mjs')
    fs.symlinkSync('themes/red/plugin.mjs', named)
    const binding = bindingOf(
        named,
        path.join(dir, 'project', 'themes', 'red', 'plugin.mjs'),
        facts
    )
    assert.deepEqual(
        binding.map(([kind]) => kind),
        ['link']
    )
    // The project moved as a whole (its links relative): the same facts there.
    fs.cpSync(path.join(dir, 'project'), path.join(dir, 'moved'), {
        recursive: true,
        verbatimSymlinks: true,
    })
    assert.equal(
        facts.link(path.join(dir, 'moved', 'active.mjs')),
        binding[0]![2]
    )
    fs.rmSync(named)
    fs.symlinkSync('themes/blue/plugin.mjs', named)
    assert.ok(!holds(facts, binding))
})

test('a regular file an import chose that becomes a link to a file of the same bytes elsewhere moves it', () => {
    const dir = tempDir()
    fs.mkdirSync(path.join(dir, 'other'))
    fs.writeFileSync(path.join(dir, 'plugin.mjs'), 'export default {}\n')
    fs.writeFileSync(
        path.join(dir, 'other', 'plugin.mjs'),
        'export default {}\n'
    )
    const named = path.join(dir, 'plugin.mjs')
    const binding = bindingOf(named, named, facts)
    assert.deepEqual(
        binding.map(([kind]) => kind),
        ['link']
    )
    assert.ok(holds(facts, binding))
    fs.rmSync(named)
    fs.symlinkSync('other/plugin.mjs', named)
    assert.ok(!holds(facts, binding))
})

test("a directory's main, a link: pointed elsewhere, it moves; an extensionless main's earlier name created since moves it", () => {
    const dir = tempDir()
    const theme = path.join(dir, 'theme')
    fs.mkdirSync(theme)
    for (const color of ['red', 'blue'])
        fs.writeFileSync(path.join(theme, `${color}.json`), '{}')
    fs.writeFileSync(
        path.join(theme, 'package.json'),
        JSON.stringify({ main: './current.json' })
    )
    fs.symlinkSync('red.json', path.join(theme, 'current.json'))
    const linked = bindingOf(theme, path.join(theme, 'red.json'), facts)
    assert.deepEqual(linked[0], ['exists', theme, 'directory'])
    assert.deepEqual(linked.at(-1)?.slice(0, 2), [
        'link',
        path.join(theme, 'current.json'),
    ])
    assert.ok(linked.some(([kind]) => kind === 'manifest'))
    assert.ok(holds(facts, linked))
    fs.rmSync(path.join(theme, 'current.json'))
    fs.symlinkSync('blue.json', path.join(theme, 'current.json'))
    assert.ok(!holds(facts, linked))

    fs.writeFileSync(
        path.join(theme, 'package.json'),
        JSON.stringify({ main: './red' })
    )
    const extensionless = bindingOf(theme, path.join(theme, 'red.json'), facts)
    assert.deepEqual(extensionless.at(-1)?.slice(0, 2), [
        'link',
        path.join(theme, 'red.json'),
    ])
    assert.ok(holds(facts, extensionless))
    fs.writeFileSync(path.join(theme, 'red.js'), 'module.exports = {}\n')
    assert.ok(!holds(facts, extensionless))
})

test('a candidate Node cannot use (a link cycle) is recorded absent, and the chosen file binds; a file there moves it', () => {
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, 'palette.json'), '{}')
    fs.symlinkSync('palette.cycle', path.join(dir, 'palette.js'))
    fs.symlinkSync('palette.js', path.join(dir, 'palette.cycle'))
    const named = path.join(dir, 'palette')
    const binding = bindingOf(named, path.join(dir, 'palette.json'), facts)
    assert.ok(
        binding.some(
            ([kind, file, digest]) =>
                kind === 'exists' &&
                file === path.join(dir, 'palette.js') &&
                digest === null
        )
    )
    assert.deepEqual(binding.at(-1)?.slice(0, 2), [
        'link',
        path.join(dir, 'palette.json'),
    ])
    assert.ok(holds(facts, binding))
    fs.rmSync(path.join(dir, 'palette.js'))
    fs.writeFileSync(path.join(dir, 'palette.js'), 'module.exports = {}\n')
    assert.ok(!holds(facts, binding))
})

test("a directory's manifest that starts with a byte-order mark still names its main, as Node reads it", () => {
    const dir = tempDir()
    const theme = path.join(dir, 'theme')
    fs.mkdirSync(theme)
    fs.writeFileSync(path.join(theme, 'lib.json'), '{}')
    fs.writeFileSync(path.join(theme, 'index.json'), '{}')
    fs.writeFileSync(
        path.join(theme, 'package.json'),
        '﻿{ "main": "./lib.json" }'
    )
    const binding = bindingOf(theme, path.join(theme, 'lib.json'), facts)
    assert.deepEqual(binding.at(-1)?.slice(0, 2), [
        'link',
        path.join(theme, 'lib.json'),
    ])
    assert.ok(!binding.some(([, file]) => file.endsWith('index.json')))
})

test('a dangling symlink records its own target so retargeting or creating it moves the fact', () => {
    const dir = tempDir()
    const link = path.join(dir, 'tag')
    assert.equal(facts.link(link), null)
    fs.symlinkSync('v1', link)
    const first = facts.link(link)
    assert.notEqual(first, null)
    fs.rmSync(link)
    fs.symlinkSync('v2', link)
    const second = facts.link(link)
    assert.notEqual(second, null)
    assert.notEqual(first, second)
})
