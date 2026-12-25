/**
 * Every link of the docs resolves: each relative link of `docs/**` and the repository's top-level documents
 * names an existing file, and an anchor names a heading of its page. `docs/reference/diagnostics.md` is the rendered
 * catalogue, so every diagnostic's guide link and anchor is checked here too.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { headingAnchors, relativeLinks } from '../markdown.ts'

const REPO = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../..'
)
const TOP_LEVEL = [
    'README.md',
    'README.ko.md',
    'CODE_OF_CONDUCT.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'app/playground/README.md',
    'examples/dashboard/README.md',
    'examples/design-system/README.md',
    'examples/react/README.md',
]

function markdownUnder(directory: string): string[] {
    return readdirSync(path.join(REPO, directory), {
        recursive: true,
        encoding: 'utf8',
    })
        .filter((file) => file.endsWith('.md'))
        .map((file) => path.join(directory, file))
}

const pages = [...TOP_LEVEL, ...markdownUnder('docs')].sort()

describe('the docs links', () => {
    test('every relative link names an existing file, and every anchor a heading of its page', () => {
        const anchors = new Map<string, Set<string>>()
        const anchorsOf = (file: string) => {
            let found = anchors.get(file)
            if (!found) {
                found = headingAnchors(readFileSync(file, 'utf8'))
                anchors.set(file, found)
            }
            return found
        }
        const broken: string[] = []
        for (const page of pages) {
            const file = path.join(REPO, page)
            for (const link of relativeLinks(readFileSync(file, 'utf8'))) {
                const target =
                    link.target === ''
                        ? file
                        : path.resolve(
                              path.dirname(file),
                              decodeURI(link.target)
                          )
                const where = `${page}:${link.line}: ${link.target}${link.anchor === null ? '' : `#${link.anchor}`}`
                if (!existsSync(target)) {
                    broken.push(`${where} (no such file)`)
                    continue
                }
                if (
                    link.anchor !== null &&
                    statSync(target).isFile() &&
                    target.endsWith('.md') &&
                    !anchorsOf(target).has(link.anchor)
                )
                    broken.push(`${where} (no such heading)`)
            }
        }
        expect(broken).toEqual([])
    })

    test('the pages and their links are found', () => {
        expect(pages).toContain('docs/reference/diagnostics.md')
        expect(pages).toContain('docs/contributing/architecture.md')
        const anchored = pages.flatMap((page) =>
            relativeLinks(readFileSync(path.join(REPO, page), 'utf8')).filter(
                (link) => link.anchor !== null
            )
        )
        // The diagnostics page alone links a guide anchor for most codes.
        expect(anchored.length).toBeGreaterThan(100)
    })
})
