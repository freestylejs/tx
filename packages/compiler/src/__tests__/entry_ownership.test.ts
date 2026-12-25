import assert from 'node:assert/strict'
import { ModuleAnalyzer } from '@tailwind-x/frontend'
import { test } from 'vitest'
import { EntryOwnership } from '../entry_ownership.ts'

function ownership(
    entry: string,
    files: Record<string, string>,
    links: Record<string, Record<string, string>>,
    configured: Record<string, string[]> = {}
) {
    const analyzer = new ModuleAnalyzer()
    return new EntryOwnership(
        entry,
        new Map(
            Object.entries(files).map(([file, text]) => [
                file,
                analyzer.analyze(file, text),
            ])
        ),
        new Map(
            Object.entries(links).map(([file, edges]) => [
                file,
                new Map(Object.entries(edges)),
            ])
        ),
        new Map(
            Object.entries(configured).map(([id, paths]) => [
                id,
                new Set(paths),
            ])
        )
    )
}

const FILES = {
    'app.ts':
        "import { tx } from '@tailwind-x/core/entries/app'\nimport { button, label } from './admin.js'\nexport const app = tx.className(button)\n",
    'admin.ts':
        "import { tx } from '@tailwind-x/core/entries/admin'\nexport const button = tx.style({ padding: 'p-4' })\nexport const label = 'Ready'\n",
    'a.ts': "export { button } from './b.js'\n",
    'b.ts': "import './a.js'\nexport { button } from './admin.js'\n",
    'root.ts':
        "import { tx } from '@tailwind-x/core'\nexport const root = tx.style({ padding: 'p-2' })\n",
}
const LINKS = {
    'app.ts': { './admin.js': 'admin.ts' },
    'a.ts': { './b.js': 'b.ts' },
    'b.ts': { './a.js': 'a.ts', './admin.js': 'admin.ts' },
}

test('explicit owners override configured membership; root imports are neutral', () => {
    const rules = ownership('app', FILES, LINKS, {
        app: ['admin.ts', 'root.ts'],
        admin: ['root.ts'],
    })
    assert.equal(rules.allows('app.ts'), true)
    assert.equal(rules.allows('admin.ts'), false)
    assert.equal(rules.allows('root.ts'), true)
})

test('configured-elsewhere fallback applies only when the current entry does not select the file', () => {
    const rules = ownership('app', FILES, LINKS, {
        app: [],
        admin: ['root.ts'],
    })
    assert.equal(rules.allows('root.ts'), false)
    assert.equal(
        ownership('admin', FILES, LINKS, { admin: ['root.ts'] }).allows(
            'root.ts'
        ),
        true
    )
})

test('facade-free import propagation terminates through cycles and observes every branch', () => {
    const rules = ownership('app', FILES, LINKS)
    assert.equal(rules.allows('a.ts'), false)
    assert.equal(rules.allows('b.ts'), false)
    assert.equal(ownership('admin', FILES, LINKS).allows('a.ts'), true)
})

test('foreign TX values are refused; ordinary JavaScript exports stay ordinary', () => {
    const rules = ownership('app', FILES, LINKS)
    assert.equal(
        rules.resolve('app.ts', './admin.js', ['button'])?.code,
        'TX1006'
    )
    assert.equal(rules.resolve('app.ts', './admin.js', ['label']), null)
})

test('foreign namespace re-export paths are resolved without rejecting ordinary JavaScript members', () => {
    const rules = ownership(
        'app',
        {
            ...FILES,
            'barrel.ts': "export * as admin from './admin.js'\n",
        },
        {
            ...LINKS,
            'app.ts': { './barrel.js': 'barrel.ts' },
            'barrel.ts': { './admin.js': 'admin.ts' },
        }
    )
    assert.equal(
        rules.resolve('app.ts', './barrel.js', ['admin', 'button'])?.code,
        'TX1006'
    )
    assert.equal(
        rules.resolve('app.ts', './barrel.js', ['admin', 'label']),
        null
    )
})

test('an owned intermediary does not hide a foreign TX producer', () => {
    const rules = ownership(
        'app',
        {
            ...FILES,
            'barrel.ts':
                "import { tx } from '@tailwind-x/core/entries/app'\nexport const local = tx.style({ padding: 'p-2' })\nexport { button } from './admin.js'\n",
        },
        {
            ...LINKS,
            'app.ts': { './barrel.js': 'barrel.ts' },
            'barrel.ts': { './admin.js': 'admin.ts' },
        }
    )
    assert.equal(rules.allows('barrel.ts'), true)
    assert.equal(
        rules.resolve('app.ts', './barrel.js', ['button'])?.code,
        'TX1006'
    )
    assert.equal(rules.resolve('app.ts', './barrel.js', ['local']), null)
})
