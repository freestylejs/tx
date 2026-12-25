// Consumer cases 1-6 and 8 over the packed tarballs:
// a create-vite react-ts app that a developer initializes with `tx init` and builds with `tsc -b && vite build`, then
// a fresh clone, the Docker layer pattern, `npm ci --omit=dev` and the dev server before any prepare.
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import {
    assertSampleCss,
    assertSamplePage,
    builtCss,
    SAMPLE,
} from './sample.mjs'
import { freePort, serve } from './shell.mjs'
import { writeFiles } from './steps.mjs'

export const POSTINSTALL =
    'tx prepare || echo tailwind-x types not prepared, run tx prepare'
export const RECOVERY_LINE = 'tailwind-x types not prepared, run tx prepare'
const MARKER = '__tx_types_missing__run_tx_prepare__'
const BASE_MARK = '.b5-base-ok'
const GIT = ['git', '-c', 'user.email=b5@example.invalid', '-c', 'user.name=b5']

const json = (file) => JSON.parse(readFileSync(file, 'utf8'))

/**
 * The install line of getting-started from the tarballs: `@tailwind-x/runtime` as a dependency, then the runtime
 * override, then `@tailwind-x/core` and `dev` (tailwindcss, @tailwindcss/oxide, ...) as devDependencies.
 */
export function addToolchain(record, pm, dir, tarballs, dev) {
    const runtime = record.exec(
        `${pm.id} add @tailwind-x/runtime (tarball)`,
        pm.add([`file:${tarballs['@tailwind-x/runtime']}`]),
        { cwd: dir }
    )
    if (!runtime.ok) return false
    pm.overrideRuntime(dir, tarballs)
    return record.exec(
        `${pm.id} add -D @tailwind-x/core (tarball)${dev.length > 0 ? ` ${dev.join(' ')}` : ''}`,
        pm.addDev([`file:${tarballs['@tailwind-x/core']}`, ...dev]),
        { cwd: dir }
    ).ok
}

/** A fresh directory for one case. */
export function caseDir(work, name) {
    const dir = path.join(work, 'cases', name)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    return dir
}

/** The production build and the sample's declarations in its CSS. */
function buildAndCheck(
    record,
    pm,
    dir,
    label = `${pm.id} run build (tsc -b && vite build)`
) {
    const built = record.exec(label, pm.run('build'), { cwd: dir })
    if (built.ok)
        record.check('dist CSS carries the sample declarations', () =>
            assertSampleCss(builtCss(path.join(dir, 'dist')))
        )
    return built
}

async function previewCheck(record, pm, dir) {
    const port = await freePort()
    const server = await serve(
        record,
        'vite preview',
        pm.exec(
            'vite',
            'preview',
            '--port',
            String(port),
            '--host',
            '127.0.0.1',
            '--strictPort'
        ),
        { cwd: dir, ready: /Local:|http:\/\/127\.0\.0\.1/u }
    )
    if (server === null) return
    try {
        await record.checkAsync(
            'the production page in Chromium shows the styles',
            () => assertSamplePage(`http://127.0.0.1:${port}/`)
        )
    } finally {
        server.stop()
    }
}

/**
 * Cases 1-3: `<manager> create vite` (react-ts), the template's install, the getting-started install (the runtime
 * tarball, then the facade tarball with tailwindcss and @tailwindcss/oxide; under pnpm Oxide reached only through
 * @tailwindcss/vite is not resolvable from the project, TX1405), `tx init` (postinstall, tsconfig include, prepared types, script-order advice), the sample, `tsc -b &&
 * vite build`, a reinstall that runs the init-written postinstall, and the production page in Chromium. A passing
 * consumer is committed and kept as the base of cases 4, 5, 6 and 8.
 */
export async function viteCase(ctx, pm) {
    const record = ctx.record(
        pm.id,
        { npm: '1', pnpm: '2', bun: '3' }[pm.id],
        `${pm.id}: create-vite react-ts, the getting-started install, tx init, tsc -b && vite build`
    )
    const root = caseDir(ctx.work, `${pm.id}-vite`)
    if (
        !record.exec(`${pm.id} create vite react-ts`, pm.create('app'), {
            cwd: root,
        }).ok
    )
        return record
    const dir = path.join(root, 'app')
    if (
        !record.exec(`${pm.id} install (template)`, pm.install, { cwd: dir }).ok
    )
        return record
    if (
        !addToolchain(record, pm, dir, ctx.tarballs, [
            'tailwindcss@^4',
            '@tailwindcss/oxide@^4',
        ])
    )
        return record
    const init = record.exec('tx init', pm.exec('tx', 'init'), { cwd: dir })
    record.check('init wrote the private-app postinstall', () => {
        const script = json(path.join(dir, 'package.json')).scripts?.postinstall
        if (script !== POSTINSTALL)
            throw new Error(`postinstall is ${JSON.stringify(script)}`)
        return script
    })
    record.check(
        'init added .tx/env.d.ts to the tsconfig that owns src',
        () => {
            if (
                !readFileSync(
                    path.join(dir, 'tsconfig.app.json'),
                    'utf8'
                ).includes('.tx/env.d.ts')
            )
                throw new Error('tsconfig.app.json does not name .tx/env.d.ts')
            return 'tsconfig.app.json names .tx/env.d.ts'
        }
    )
    record.check('init prepared the types', () => {
        if (!/types prepared in \.tx\//u.test(init.output))
            throw new Error(init.output)
        if (!existsSync(path.join(dir, '.tx/env.d.ts')))
            throw new Error('.tx/env.d.ts is missing')
        return '.tx/env.d.ts present'
    })
    record.check(
        'init printed script-order advice and left the build script alone',
        () => {
            const line = init.output
                .split('\n')
                .find((text) => text.includes('likely needs: "tx prepare && '))
            if (line === undefined) throw new Error('no script-order advice')
            if (
                json(path.join(dir, 'package.json')).scripts.build !==
                'tsc -b && vite build'
            )
                throw new Error('the build script changed')
            return line.trim()
        }
    )
    writeFiles(dir, SAMPLE.vite)
    const built = buildAndCheck(record, pm, dir)
    rmSync(path.join(dir, '.tx'), { recursive: true, force: true })
    record.exec(
        `${pm.id} install again (runs the init-written postinstall)`,
        pm.install,
        { cwd: dir }
    )
    record.check('the postinstall prepared the types again', () => {
        if (!existsSync(path.join(dir, '.tx/env.d.ts')))
            throw new Error('.tx/env.d.ts missing after reinstall')
        return '.tx/env.d.ts present'
    })
    if (built.ok) await previewCheck(record, pm, dir)
    record.exec(
        'git init and commit',
        [
            'bash',
            '-c',
            `git init -q && git add -A && ${GIT.join(' ')} commit -q -m init`,
        ],
        { cwd: dir }
    )
    if (record.ok) writeFileSync(path.join(root, BASE_MARK), '')
    return record
}

/** The committed case 1-3 consumer of `pm`, running that case first when no passing one is kept. */
async function baseOf(ctx, pm) {
    const root = path.join(ctx.work, 'cases', `${pm.id}-vite`)
    if (!existsSync(path.join(root, BASE_MARK)))
        await ctx.save(await viteCase(ctx, pm))
    return existsSync(path.join(root, BASE_MARK))
        ? path.join(root, 'app')
        : null
}

/** The manifest and lockfile a Dockerfile copies before anything else. */
function copyManifest(from, to, pm) {
    mkdirSync(to, { recursive: true })
    for (const file of ['package.json', pm.lock])
        cpSync(path.join(from, file), path.join(to, file))
}

/** Case 4: a fresh clone of the committed consumer has no `.tx/`; the install's postinstall prepares; the build passes. */
export async function cloneCase(ctx, pm) {
    const record = ctx.record(
        pm.id,
        '4',
        `${pm.id}: a fresh clone of an initialized, committed consumer`
    )
    const base = await baseOf(ctx, pm)
    if (base === null) {
        record.fail(
            'the case 1-3 consumer',
            'it did not pass, so there is nothing to clone'
        )
        return record
    }
    const clone = path.join(caseDir(ctx.work, `${pm.id}-clone`), 'app')
    record.exec('git clone', ['git', 'clone', '-q', base, clone], {
        cwd: ctx.work,
    })
    record.check('the clone has no generated types', () => {
        if (existsSync(path.join(clone, '.tx')))
            throw new Error('.tx is committed')
        return 'no .tx/'
    })
    record.exec(`${pm.ci.join(' ')} (fresh clone)`, pm.ci, { cwd: clone })
    record.check('the postinstall prepared the types', () => {
        if (!existsSync(path.join(clone, '.tx/env.d.ts')))
            throw new Error('.tx/env.d.ts missing after install')
        return '.tx/env.d.ts present'
    })
    buildAndCheck(record, pm, clone)
    return record
}

/**
 * Case 5, the Docker layer pattern without Docker: manifest and lockfile only, `npm ci` (the postinstall cannot
 * prepare: no config yet, so it prints the recovery line and the install passes), then the sources; the first `tsc
 * -b` fails on the missing-types marker that names `tx prepare`; after the advised `tx prepare` the build passes.
 */
export async function dockerCase(ctx, pm) {
    const record = ctx.record(pm.id, '5', `${pm.id}: the Docker layer pattern`)
    const base = await baseOf(ctx, pm)
    if (base === null) {
        record.fail('the case 1 consumer', 'it did not pass')
        return record
    }
    const layer = caseDir(ctx.work, `${pm.id}-docker`)
    copyManifest(base, layer, pm)
    const ci = record.exec(
        `${pm.ci.join(' ')} (manifest and lockfile only)`,
        pm.ci,
        { cwd: layer }
    )
    record.check('the install passed and printed the recovery line', () => {
        if (!ci.output.includes(RECOVERY_LINE))
            throw new Error('no recovery line')
        if (existsSync(path.join(layer, '.tx/env.d.ts')))
            throw new Error('.tx/env.d.ts exists')
        return RECOVERY_LINE
    })
    for (const entry of [
        'index.html',
        'public',
        'src',
        'tsconfig.json',
        'tsconfig.app.json',
        'tsconfig.node.json',
        'vite.config.ts',
        'tx.config.ts',
        '.gitignore',
    ])
        if (existsSync(path.join(base, entry)))
            cpSync(path.join(base, entry), path.join(layer, entry), {
                recursive: true,
            })
    const naive = record.exec(
        `${pm.id} run build (sources added, nothing prepared)`,
        pm.run('build'),
        { cwd: layer, expect: null }
    )
    record.check(
        'the unprepared build fails on the marker that names tx prepare',
        () => {
            if (naive.code === 0)
                throw new Error('the build passed without prepared types')
            if (!naive.output.includes(MARKER))
                throw new Error(`no ${MARKER} in the failure`)
            return naive.output
                .split('\n')
                .find((line) => line.includes(MARKER))
                ?.trim()
        }
    )
    record.exec('tx prepare (the advised step)', pm.exec('tx', 'prepare'), {
        cwd: layer,
    })
    buildAndCheck(record, pm, layer, `${pm.id} run build (after tx prepare)`)
    return record
}

/** Case 6: `npm ci --omit=dev` with tailwind-x a devDependency: no `tx`, the recovery line, the install passes. */
export async function omitDevCase(ctx, pm) {
    const record = ctx.record(
        pm.id,
        '6',
        `${pm.id}: npm ci --omit=dev, tailwind-x a devDependency`
    )
    const base = await baseOf(ctx, pm)
    if (base === null) {
        record.fail('the case 1 consumer', 'it did not pass')
        return record
    }
    const dir = caseDir(ctx.work, `${pm.id}-omit`)
    copyManifest(base, dir, pm)
    record.check('@tailwind-x/core is a devDependency', () => {
        if (
            !json(path.join(dir, 'package.json')).devDependencies?.[
                '@tailwind-x/core'
            ]
        )
            throw new Error('@tailwind-x/core is not in devDependencies')
        return 'devDependencies has @tailwind-x/core'
    })
    const ci = record.exec('npm ci --omit=dev', ['npm', 'ci', '--omit=dev'], {
        cwd: dir,
    })
    record.check('the recovery line is printed and no tx is installed', () => {
        if (!ci.output.includes(RECOVERY_LINE))
            throw new Error('no recovery line')
        if (existsSync(path.join(dir, 'node_modules/.bin/tx')))
            throw new Error('tx is installed')
        return RECOVERY_LINE
    })
    return record
}

/** Case 8: the Vite dev server before any prepare (`npm ci --ignore-scripts`) shows the styles and prepares itself. */
export async function devCase(ctx, pm) {
    const record = ctx.record(
        pm.id,
        '8',
        `${pm.id}: the dev server before any prepare`
    )
    const base = await baseOf(ctx, pm)
    if (base === null) {
        record.fail('the case 1 consumer', 'it did not pass')
        return record
    }
    const dir = path.join(caseDir(ctx.work, `${pm.id}-dev`), 'app')
    record.exec('git clone', ['git', 'clone', '-q', base, dir], {
        cwd: ctx.work,
    })
    record.exec(
        'npm ci --ignore-scripts (the postinstall does not run)',
        ['npm', 'ci', '--ignore-scripts'],
        { cwd: dir }
    )
    record.check('nothing is prepared before the dev server starts', () => {
        if (existsSync(path.join(dir, '.tx'))) throw new Error('.tx exists')
        return 'no .tx/'
    })
    const port = await freePort()
    const server = await serve(
        record,
        'vite (dev server)',
        pm.exec(
            'vite',
            '--port',
            String(port),
            '--host',
            '127.0.0.1',
            '--strictPort'
        ),
        { cwd: dir, ready: /Local:/u }
    )
    if (server === null) return record
    try {
        await record.checkAsync(
            'the dev page shows the styles without any prepare',
            () => assertSamplePage(`http://127.0.0.1:${port}/`)
        )
        // The types of a revision are written after its CSS is served: wait for them, as vite_live does.
        await record.checkAsync(
            'the dev server prepared the types itself',
            async () => {
                const file = path.join(dir, '.tx/env.d.ts')
                const deadline = Date.now() + 30_000
                while (!existsSync(file) && Date.now() < deadline)
                    await new Promise((resolve) => setTimeout(resolve, 200))
                if (!existsSync(file))
                    throw new Error(
                        '.tx/env.d.ts missing 30 s after the page showed the styles'
                    )
                return '.tx/env.d.ts present'
            }
        )
    } finally {
        server.stop()
    }
    return record
}
