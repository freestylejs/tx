// Consumer case 7 (Next.js with a wildcard tsconfig), case 10 (`tx init` in a bare directory), T5.2 (Tailwind only
// transitive under pnpm: `pnpm exec tx doctor` reports TX1402 as the hosts do), and the install-hook guard over both
// packed manifests.
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { addToolchain, caseDir } from './cases_vite.mjs'
import { assertSampleCss, assertSamplePage, SAMPLE } from './sample.mjs'
import { freePort, serve } from './shell.mjs'
import { writeFiles } from './steps.mjs'
import { installHooks, packedManifest } from './tarballs.mjs'

/**
 * The install-hook guard: neither packed manifest declares `preinstall`, `install`, `postinstall` or `prepare`. The guard is
 * first shown to fail on a manifest that declares a postinstall, so a pass means it looked.
 */
export function guardCase(ctx) {
    const record = ctx.record(
        'all',
        'guard',
        'no packed manifest declares a dependency install hook'
    )
    record.check('the guard rejects a manifest with a postinstall', () => {
        const found = installHooks({
            name: 'x',
            scripts: { build: 'tsc', postinstall: 'node setup.js' },
        })
        if (found.join() !== 'postinstall')
            throw new Error(`the guard found ${JSON.stringify(found)}`)
        return 'postinstall rejected'
    })
    for (const [name, tarball] of Object.entries(ctx.tarballs))
        record.check(`${name}: no install hook in the packed manifest`, () => {
            const found = installHooks(packedManifest(tarball))
            if (found.length > 0)
                throw new Error(`${name} declares ${found.join(', ')}`)
            return `${path.basename(tarball)}: scripts ${JSON.stringify(Object.keys(packedManifest(tarball).scripts ?? {}))}`
        })
    return record
}

/**
 * Case 7: create-next-app (wildcard tsconfig), tailwindcss and both tarballs, `tx init` adds `.tx/env.d.ts`; without
 * Oxide `next build --webpack` names it (TX1405); with it the build passes, `next start` serves SSR HTML carrying
 * the classes, the linked CSS carries the declarations, and Chromium computes the styles.
 */
export async function nextCase(ctx, pm) {
    const record = ctx.record(
        pm.id,
        '7',
        `${pm.id}: Next.js with a wildcard tsconfig`
    )
    const root = caseDir(ctx.work, `${pm.id}-next`)
    const created = record.exec(
        'create-next-app',
        [
            'npx',
            '--yes',
            'create-next-app@latest',
            'app',
            '--ts',
            '--app',
            '--no-tailwind',
            '--no-eslint',
            '--no-src-dir',
            '--no-turbopack',
            '--import-alias',
            '@/*',
            '--use-npm',
            '--skip-install',
            '--disable-git',
            '--yes',
        ],
        { cwd: root }
    )
    if (!created.ok) return record
    const dir = path.join(root, 'app')
    record.check('the tsconfig include is the create-next-app wildcard', () => {
        const text = readFileSync(path.join(dir, 'tsconfig.json'), 'utf8')
        if (!(text.includes('**/*.ts') && text.includes('**/*.tsx')))
            throw new Error('no wildcard include')
        return 'include has **/*.ts and **/*.tsx'
    })
    if (!record.exec('npm install (template)', pm.install, { cwd: dir }).ok)
        return record
    if (!addToolchain(record, pm, dir, ctx.tarballs, ['tailwindcss@^4']))
        return record
    const oxide = path.join(dir, 'node_modules/@tailwindcss/oxide')
    const aside = path.join(root, 'oxide-aside')
    record.check('npm installed the peer @tailwindcss/oxide by itself', () => {
        if (!existsSync(oxide)) throw new Error(`no ${oxide}`)
        return 'node_modules/@tailwindcss/oxide'
    })
    // Set aside until the build without it has failed.
    renameSync(oxide, aside)
    record.exec('tx init', pm.exec('tx', 'init'), { cwd: dir })
    record.check('init added .tx/env.d.ts to the wildcard tsconfig', () => {
        if (
            !readFileSync(path.join(dir, 'tsconfig.json'), 'utf8').includes(
                '.tx/env.d.ts'
            )
        )
            throw new Error('tsconfig.json does not name .tx/env.d.ts')
        return 'tsconfig.json names .tx/env.d.ts'
    })
    writeFiles(dir, SAMPLE.next)
    const without = record.exec(
        'next build --webpack (no @tailwindcss/oxide)',
        pm.exec('next', 'build', '--webpack'),
        { cwd: dir, expect: null }
    )
    record.check('without Oxide the build fails naming it (TX1405)', () => {
        if (without.code === 0)
            throw new Error('the build passed without Oxide')
        if (
            !/TX1405/u.test(without.output) ||
            !without.output.includes('@tailwindcss/oxide')
        )
            throw new Error('no TX1405 naming @tailwindcss/oxide')
        return without.output
            .split('\n')
            .find((line) => line.includes('TX1405'))
            ?.trim()
    })
    renameSync(aside, oxide)
    rmSync(path.join(dir, '.next'), { recursive: true, force: true })
    if (
        !record.exec(
            'next build --webpack',
            pm.exec('next', 'build', '--webpack'),
            { cwd: dir }
        ).ok
    )
        return record
    const port = await freePort()
    const server = await serve(
        record,
        'next start',
        pm.exec('next', 'start', '-p', String(port), '-H', '127.0.0.1'),
        {
            cwd: dir,
            ready: /Ready|started server|Local:/u,
        }
    )
    if (server === null) return record
    try {
        const url = `http://127.0.0.1:${port}/`
        const html = await (await fetch(url)).text()
        record.check('the SSR HTML carries the style classes', () => {
            for (const name of ['p-[13px]', 'text-[#00ff00]', 'bg-[#ff0000]'])
                if (!html.includes(name))
                    throw new Error(`the HTML lacks ${name}`)
            return html.match(/<main[^>]*>/u)?.[0]
        })
        const href = html.match(/href="([^"]+\.css[^"]*)"/u)?.[1]
        const css =
            href === undefined
                ? ''
                : await (await fetch(new URL(href, url))).text()
        record.check('the linked CSS carries the sample declarations', () =>
            assertSampleCss(css)
        )
        await record.checkAsync(
            'the SSR page in Chromium shows the styles',
            () => assertSamplePage(url)
        )
    } finally {
        server.stop()
    }
    return record
}

/**
 * Case 10: `tx init` in a bare directory with no `node_modules` above it and `NODE_PATH` unset, run from a tool
 * directory that holds only the tarballs and the peers npm adds: the Tailwind beside the tool is not the project's, so
 * init keeps its scaffold, prints the honest failure and the recovery, creates no `package.json`, and exits 0; `tx
 * doctor` exits 1.
 */
export function bareCase(ctx, pm) {
    const record = ctx.record(
        pm.id,
        '10',
        `${pm.id}: tx init in a bare directory`
    )
    const root = caseDir(ctx.work, `${pm.id}-bare`)
    const tool = path.join(root, 'tool')
    mkdirSync(tool, { recursive: true })
    writeFileSync(
        path.join(tool, 'package.json'),
        '{ "name": "b5-tool", "private": true, "type": "module" }\n'
    )
    // Only the two tarballs are asked for in the tool directory; npm adds the peers, Tailwind included.
    if (!addToolchain(record, pm, tool, ctx.tarballs, [])) return record
    const bin = path.join(tool, 'node_modules/.bin/tx')
    const bare = bareDirectory(root)
    record.note(`bare directory ${bare}`)
    try {
        return bareRun(record, bin, bare)
    } finally {
        if (!bare.startsWith(root))
            rmSync(path.dirname(bare), { recursive: true, force: true })
    }
}

/** The first `node_modules` above `dir`, or `null`. */
function modulesAbove(dir) {
    for (let current = dir; ; current = path.dirname(current)) {
        if (existsSync(path.join(current, 'node_modules')))
            return path.join(current, 'node_modules')
        if (path.dirname(current) === current) return null
    }
}

/**
 * A bare directory with no `node_modules` above it: `<root>/bare` when nothing above `root` has one, else a fresh
 * directory under the home directory (a machine may hold a stray `/tmp/node_modules`).
 */
function bareDirectory(root) {
    const base =
        modulesAbove(path.dirname(root)) === null
            ? root
            : mkdtempSync(path.join(homedir(), '.tx-packed-bare-'))
    const bare = path.join(base, 'bare')
    mkdirSync(bare, { recursive: true })
    return bare
}

function bareRun(record, bin, bare) {
    record.check('no ancestor of the bare directory holds node_modules', () => {
        const found = modulesAbove(bare)
        if (found !== null) throw new Error(`${found} exists`)
        return 'none'
    })
    const init = record.exec(
        'tx init (from the tool directory)',
        [bin, 'init'],
        { cwd: bare }
    )
    record.check(
        'init kept its scaffold and printed the honest failure and the recovery',
        () => {
            if (!existsSync(path.join(bare, 'tx.config.ts')))
                throw new Error('no tx.config.ts')
            if (!/types not prepared:\n {2}\S.*error/u.test(init.output))
                throw new Error(init.output)
            if (!init.output.includes('then run `tx prepare`'))
                throw new Error('no recovery step')
            if (existsSync(path.join(bare, 'package.json')))
                throw new Error('init created a package.json')
            return init.output
                .split('\n')
                .find((line) => /error/u.test(line))
                ?.trim()
        }
    )
    const doctor = record.exec(
        'tx doctor',
        [bin, 'doctor', '--format', 'line'],
        { cwd: bare, expect: 1 }
    )
    record.note(
        `doctor: ${
            doctor.output
                .split('\n')
                .find((line) => /error TX/u.test(line))
                ?.trim() ?? doctor.output.trim()
        }`
    )
    return record
}

/**
 * T5.2: a pnpm project whose only Tailwind is transitive (`@tailwindcss/vite`), with `@tailwind-x/core` and Vite. `pnpm
 * exec tx doctor` (the pnpm bin shim exports NODE_PATH with the virtual store), plain `node .../dist/bin.js doctor`
 * and the Vite build all report Tailwind not installed (TX1402): the CLI resolves as the hosts do.
 */
export function transitiveCase(ctx, pm) {
    const record = ctx.record(
        pm.id,
        'T5.2',
        `${pm.id}: Tailwind only transitive; doctor agrees with the hosts`
    )
    const dir = caseDir(ctx.work, `${pm.id}-transitive`)
    writeFiles(dir, {
        '.npmrc': 'node-linker=isolated\n',
        'package.json': `${JSON.stringify({ name: 'b5-transitive', private: true, type: 'module', devDependencies: { '@tailwind-x/core': `file:${ctx.tarballs['@tailwind-x/core']}`, '@tailwindcss/vite': '^4', vite: '8.2.1' } }, null, 2)}\n`,
        'tx.config.ts':
            'import { defineConfig } from "@tailwind-x/core/config";\nexport default defineConfig({ entries: { app: { css: "./src/styles.css", include: ["./src/**/*.ts"], output: "./tx-build/styles.css" } } });\n',
        'vite.config.ts':
            "import tx from '@tailwind-x/core/vite'\n\nexport default { plugins: [tx()] }\n",
        'index.html':
            '<!doctype html>\n<html><body><script type="module" src="/src/main.ts"></script></body></html>\n',
        'src/styles.css': '@import "tailwindcss";\n',
        'src/main.ts': "import './styles.css'\n",
    })
    pm.overrideRuntime(dir, ctx.tarballs)
    if (
        !record.exec(
            `${pm.id} install (tailwind-x, @tailwindcss/vite, vite)`,
            pm.install,
            { cwd: dir }
        ).ok
    )
        return record
    record.check('tailwindcss is not a dependency of the project root', () => {
        if (existsSync(path.join(dir, 'node_modules/tailwindcss')))
            throw new Error('node_modules/tailwindcss exists')
        return 'node_modules/tailwindcss absent'
    })
    const tx1402 = (label, result) =>
        record.check(label, () => {
            if (result.code === 0) throw new Error('it passed')
            if (!/TX1402/u.test(result.output))
                throw new Error(`no TX1402:\n${result.output.slice(-800)}`)
            return result.output
                .split('\n')
                .find((line) => line.includes('TX1402'))
                ?.trim()
        })
    tx1402(
        'pnpm exec tx doctor reports TX1402',
        record.exec(
            'pnpm exec tx doctor',
            pm.exec('tx', 'doctor', '--format', 'line'),
            { cwd: dir, expect: null }
        )
    )
    tx1402(
        'plain node dist/bin.js doctor reports TX1402',
        record.exec(
            'node node_modules/@tailwind-x/core/dist/bin.js doctor',
            [
                'node',
                'node_modules/@tailwind-x/core/dist/bin.js',
                'doctor',
                '--format',
                'line',
            ],
            { cwd: dir, expect: null }
        )
    )
    tx1402(
        'the Vite build (a host) reports TX1402',
        record.exec('pnpm exec vite build', pm.exec('vite', 'build'), {
            cwd: dir,
            expect: null,
        })
    )
    return record
}
