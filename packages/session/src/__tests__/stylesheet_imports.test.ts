/** What a bundler reads through the stylesheets a module imports and the pages an entry scans. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { StylesheetImports } from '../api/stylesheet_imports.ts'

describe('the stylesheets a bundler reads', () => {
    test('follow every import that names its file: by its path, bare beside it, a Sass partial, Less’s options, a registry package, a component’s style source and the root’s page', () => {
        const root = fs.realpathSync(
            tempProject({
                'src/global.css':
                    '@import "./tokens.css" layer(base);\n@import url(https://fonts.example/a.css);\n@import "tailwindcss";\n',
                'src/tokens.css': "@import url('../out/app.css');\n",
                'src/theme.scss': "@use 'sass:math';\n@use 'parts';\n",
                'src/_parts.scss': '@import "beside.css";\n',
                'src/beside.css': '',
                'src/kit.less': '@import (reference) "./less-part.css";\n',
                'src/less-part.css': '',
                'src/Card.vue':
                    '<template><div /></template>\n<style scoped src="./card.css"></style>\n',
                'src/card.css': '',
                'index.html': '<link rel="stylesheet" href="./src/page.css">\n',
                'src/page.css': '',
                'out/app.css': '',
                'node_modules/tailwindcss/package.json': JSON.stringify({
                    name: 'tailwindcss',
                    exports: { '.': { style: './index.css' } },
                }),
                'node_modules/tailwindcss/index.css':
                    '@import "./preflight.css";\n',
            })
        )
        const at = (file: string) => path.join(root, file)
        const followed = new StylesheetImports(root).follow(
            [at('src/global.css'), at('src/theme.scss'), at('src/kit.less')],
            [at('src/Card.vue')]
        )
        assert.deepEqual(
            followed.files.toSorted(),
            [
                'node_modules/tailwindcss/index.css',
                'out/app.css',
                'src/_parts.scss',
                'src/beside.css',
                'src/card.css',
                'src/less-part.css',
                'src/page.css',
                'src/tokens.css',
            ].map(at)
        )
        assert.deepEqual(followed.unresolved, [])
    })

    test('leave to the bundler an alias, the project root and a name found nowhere, also in a page’s link', () => {
        const root = fs.realpathSync(
            tempProject({
                'src/global.css':
                    '@import "@styles/app.css";\n@import "/assets/tokens.css";\n@import "./missing";\n',
                'src/app/index.html':
                    '<link rel="stylesheet" href="/assets/tokens.css">\n<link href="local.css" rel="stylesheet">\n<link rel="icon" href="/icon.svg">\n',
                'src/app/local.css': '',
                'src/app/a.ts': 'export {}\n',
                'assets/tokens.css': '',
            })
        )
        const at = (file: string) => path.join(root, file)
        const followed = new StylesheetImports(root).follow(
            [at('src/global.css')],
            [at('src/app/index.html'), at('src/app/a.ts')]
        )
        assert.deepEqual(
            followed.files.toSorted(),
            ['assets/tokens.css', 'src/app/local.css'].map(at)
        )
        assert.deepEqual(
            followed.unresolved.map(
                ({ from, specifier }) =>
                    `${path.relative(root, from)} ${specifier}`
            ),
            [
                'src/global.css @styles/app.css',
                'src/global.css /assets/tokens.css',
                'src/global.css ./missing',
                'src/app/index.html /assets/tokens.css',
            ]
        )
    })
})
