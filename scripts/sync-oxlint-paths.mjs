// Generates or verifies `tsconfig.oxlint.json` from every workspace package's `exports` map (`@tailwind-x/source`).
//
//   node scripts/sync-oxlint-paths.mjs --write   # regenerate tsconfig.oxlint.json
//   node scripts/sync-oxlint-paths.mjs --check   # exit 1 if tsconfig.oxlint.json is stale or missing
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SOURCE_CONDITION = '@tailwind-x/source'
const LINE_WIDTH = 80
const ROOT = resolve(import.meta.dirname, '..')
const PACKAGES_DIR = join(ROOT, 'packages')
const TARGET_PATH = join(ROOT, 'tsconfig.oxlint.json')

function collectSourcePaths() {
    const entries = []
    for (const dir of readdirSync(PACKAGES_DIR).sort()) {
        const manifestPath = join(PACKAGES_DIR, dir, 'package.json')
        if (!existsSync(manifestPath)) continue
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
        const exportsMap = manifest.exports
        if (!manifest.name || !exportsMap || typeof exportsMap !== 'object')
            continue
        for (const [subpath, target] of Object.entries(exportsMap)) {
            if (!target || typeof target !== 'object') continue
            const source = target[SOURCE_CONDITION]
            if (typeof source !== 'string') continue
            const specifier =
                subpath === '.'
                    ? manifest.name
                    : `${manifest.name}/${subpath.replace(/^\.\//u, '')}`
            const mapped = `./packages/${dir}/${source.replace(/^\.\//u, '')}`
            entries.push([specifier, mapped])
        }
    }
    entries.sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0
    )
    return entries
}

function formatTsconfig(entries) {
    const lines = entries.map(([specifier, mapped], index) => {
        const comma = index < entries.length - 1 ? ',' : ''
        const singleLine = `            ${JSON.stringify(specifier)}: [${JSON.stringify(mapped)}]${comma}`
        if (singleLine.length <= LINE_WIDTH) return singleLine
        return [
            `            ${JSON.stringify(specifier)}: [`,
            `                ${JSON.stringify(mapped)}`,
            `            ]${comma}`,
        ].join('\n')
    })
    return [
        '{',
        '    "compilerOptions": {',
        '        "paths": {',
        ...lines,
        '        }',
        '    }',
        '}',
        '',
    ].join('\n')
}

const args = new Set(process.argv.slice(2))
const write = args.has('--write')
const check = args.has('--check')
if (write === check) {
    process.stderr.write(
        'usage: node scripts/sync-oxlint-paths.mjs <--write | --check>\n'
    )
    process.exit(2)
}

const expected = formatTsconfig(collectSourcePaths())
if (write) {
    writeFileSync(TARGET_PATH, expected, 'utf8')
    process.stdout.write('wrote tsconfig.oxlint.json\n')
} else {
    const actual = existsSync(TARGET_PATH)
        ? readFileSync(TARGET_PATH, 'utf8')
        : ''
    if (actual === expected) {
        process.stdout.write('tsconfig.oxlint.json is synchronized\n')
    } else {
        process.stderr.write(
            'tsconfig.oxlint.json is out of sync with packages/*/package.json exports; run `pnpm sync:oxlint`\n'
        )
        process.exitCode = 1
    }
}
