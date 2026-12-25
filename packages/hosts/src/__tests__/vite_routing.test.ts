/**
 * Vite request routing (session reference §14): one implementation for the live serving and a Frame. Which requests name
 * an entry's CSS (a plain request, or a linked page's `?direct`), which carry a module's own bytes, and which ask for an
 * asset spelling.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import {
    assetSpellingOf,
    CssRoutes,
    cssFileOf,
    sourceFileOf,
} from '../vite/routing.ts'

const ROUTES = new CssRoutes([
    { entryId: 'app', cssEntry: '/project/src/app.css' },
    { entryId: 'admin', cssEntry: '/project/admin/admin.css' },
])

describe('Vite routing', () => {
    test("a plain request of an entry's CSS file names the entry; a query-bearing one is Vite's", () => {
        assert.equal(ROUTES.requestEntry('/project/src/app.css'), 'app')
        assert.equal(ROUTES.requestEntry('/project/admin/admin.css'), 'admin')
        assert.equal(ROUTES.requestEntry('/project/src/other.css'), null)
        assert.equal(ROUTES.requestEntry('/project/src/app.css?inline'), null)
        assert.equal(ROUTES.requestEntry('\0/project/src/app.css'), null)
        assert.equal(ROUTES.entryOf('/project/src/app.css'), 'app')
    })

    test("a page's <link> to an entry's CSS (Vite's ?direct request in dev) names the entry, as a plain request does", () => {
        assert.equal(ROUTES.requestEntry('/project/src/app.css?direct'), 'app')
        assert.equal(
            cssFileOf('/project/src/app.css?direct'),
            '/project/src/app.css'
        )
        assert.equal(
            cssFileOf('/project/lib/theme.css?direct'),
            '/project/lib/theme.css'
        )
        assert.equal(cssFileOf('/project/src/app.css'), '/project/src/app.css')
        // Any other query stays Vite's, `?direct` with another one included.
        assert.equal(cssFileOf('/project/src/app.css?direct&inline'), null)
        assert.equal(cssFileOf('/project/src/app.css?inline&direct'), null)
        assert.equal(cssFileOf('/project/src/a.ts?direct'), null)
        assert.equal(cssFileOf('\0/project/src/app.css?direct'), null)
    })

    test('configured PostCSS entry identity takes precedence over the extension', () => {
        const routes = new CssRoutes([
            { entryId: 'app', cssEntry: '/project/src/app.pcss' },
        ])
        assert.equal(routes.requestEntry('/project/src/app.pcss'), 'app')
        assert.equal(routes.requestEntry('/project/src/app.pcss?direct'), 'app')
        for (const query of ['?raw', '?url', '?inline', '?direct&inline'])
            assert.equal(
                routes.requestEntry('/project/src/app.pcss' + query),
                null
            )
        assert.equal(routes.requestEntry('/project/src/other.pcss'), null)
    })

    test('a source request is a module file with no query', () => {
        assert.equal(sourceFileOf('/project/src/a.ts'), '/project/src/a.ts')
        assert.equal(sourceFileOf('/project/src/a.ts?raw'), null)
        assert.equal(sourceFileOf('/project/src/a.css'), null)
        assert.equal(sourceFileOf('src/a.ts'), null)
    })

    test('the asset spellings are ?raw, ?url and ?inline', () => {
        assert.equal(assetSpellingOf('/project/src/a.ts?raw'), 'raw')
        assert.equal(assetSpellingOf('/project/src/app.css?url'), 'url')
        assert.equal(assetSpellingOf('/project/src/app.css?inline'), 'inline')
        assert.equal(assetSpellingOf('/project/src/a.ts?worker'), null)
        assert.equal(assetSpellingOf('/project/src/a.ts'), null)
        assert.equal(assetSpellingOf('\0virtual?raw'), null)
    })
})
