// The `examples` case: the three example apps of `examples/` as a user meets them, from the packed tarballs.
// Each example is copied out of the workspace into a directory of its own and installed from the two published
// tarballs (`@tailwind-x/core`, `@tailwind-x/runtime`) and what its manifest names beside them:
// - design-system: `tx prepare` and `tsc`, `tx package` for the linked and precompiled targets and the declarations,
//   then the package is packed;
// - dashboard: installs the packed design system, `tx prepare` and `tsc`, `vite build`;
// - react: `tx prepare` and `tsc`, `vite build`.
// Every command must exit 0 with no TX diagnostic in its output, the built JavaScript carries no uncompiled authoring
// call, and each built page loads in Chromium with no error and shows its example's own tokens
// (scripts/packed/examples_browser.mjs).
import {
    cpSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DashboardWitness, ShowcaseWitness } from './examples_browser.mjs'
import { freePort, serve } from './shell.mjs'
import { assertCompiled } from './steps.mjs'
import { packedManifest } from './tarballs.mjs'

const repository = fileURLToPath(new URL('../..', import.meta.url))
const RUNTIME = '@tailwind-x/runtime'
const FACADE = '@tailwind-x/core'
const DESIGN_SYSTEM = '@tx-examples/design-system'

/** What a copy of an example leaves behind: generated and installed state is the user's to recreate. */
const GENERATED = new Set(['node_modules', 'dist', '.tx', 'tx-build', '.turbo'])
const DIAGNOSTIC = /\bTX\d{4}\b/u
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))

/** Every file under `dir` with one of `extensions`, concatenated. */
function filesText(dir, extensions) {
    const found = []
    const walk = (current) => {
        if (!existsSync(current)) return
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            const file = path.join(current, entry.name)
            if (entry.isDirectory()) walk(file)
            else if (extensions.some((suffix) => entry.name.endsWith(suffix)))
                found.push(readFileSync(file, 'utf8'))
        }
    }
    walk(dir)
    return found.join('\n')
}

/** One example copied out of the workspace into a directory of its own. */
class ExampleProject {
    constructor(name, dir) {
        this.name = name
        this.dir = dir
    }

    copy() {
        rmSync(this.dir, { recursive: true, force: true })
        mkdirSync(path.dirname(this.dir), { recursive: true })
        cpSync(path.join(repository, 'examples', this.name), this.dir, {
            recursive: true,
            filter: (file) => !GENERATED.has(path.basename(file)),
        })
    }

    get manifestFile() {
        return path.join(this.dir, 'package.json')
    }

    /** Replaces every `workspace:` dependency; one that `replacements` does not name is an error. */
    pin(replacements) {
        const manifest = json(this.manifestFile)
        for (const field of ['dependencies', 'devDependencies'])
            for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
                if (!spec.startsWith('workspace:')) continue
                if (replacements[name] === undefined)
                    throw new Error(
                        `${this.name} depends on ${name} (${spec}), which the case does not install`
                    )
                manifest[field][name] = replacements[name]
            }
        this.#write(manifest)
    }

    /** One dependency's range, as the packed manifest names it. */
    dependAs(name, range) {
        const manifest = json(this.manifestFile)
        manifest.dependencies[name] = range
        this.#write(manifest)
    }

    #write(manifest) {
        writeFileSync(
            this.manifestFile,
            `${JSON.stringify(manifest, null, 4)}\n`
        )
    }

    path(...parts) {
        return path.join(this.dir, ...parts)
    }
}

/** The three examples on one manager. Each step is recorded; a failed install or build ends that example. */
class ExamplesRun {
    constructor(matrix, pm, record) {
        this.pm = pm
        this.record = record
        this.tarballs = matrix.tarballs
        this.root = path.join(matrix.work, 'cases', `${pm.id}-examples`)
        this.pins = {
            [RUNTIME]: `file:${matrix.tarballs[RUNTIME]}`,
            [FACADE]: `file:${matrix.tarballs[FACADE]}`,
        }
    }

    async run() {
        rmSync(this.root, { recursive: true, force: true })
        const designSystem = this.designSystem()
        if (designSystem === null) return
        await this.application(
            'dashboard',
            { [DESIGN_SYSTEM]: `file:${designSystem}` },
            DashboardWitness
        )
        await this.application('react', {}, ShowcaseWitness)
    }

    /** A command of the example's own scripts: it exits 0 and prints no TX diagnostic. */
    #script(project, script) {
        const label = `${project.name}: ${this.pm.id} run ${script}`
        const result = this.record.exec(label, this.pm.run(script), {
            cwd: project.dir,
        })
        if (result.ok)
            this.record.check(`${label}: no TX diagnostic`, () => {
                const found = DIAGNOSTIC.exec(result.output)
                if (found !== null)
                    throw new Error(
                        `${found[0]} in the output:\n${result.output}`
                    )
            })
        return result.ok && !DIAGNOSTIC.test(result.output)
    }

    /** The example in a directory of its own, its dependencies installed from the tarballs. */
    #install(name, replacements) {
        const project = new ExampleProject(name, path.join(this.root, name))
        project.copy()
        project.pin({ ...this.pins, ...replacements })
        this.pm.overrideRuntime(project.dir, this.tarballs)
        const installed = this.record.exec(
            `${name}: ${this.pm.id} install`,
            this.pm.install,
            {
                cwd: project.dir,
            }
        )
        return installed.ok ? project : null
    }

    /** The design system: types, both `tx package` targets and the declarations; returns its packed tarball. */
    designSystem() {
        const project = this.#install('design-system', {})
        if (project === null) return null
        if (
            !this.#script(project, 'typecheck') ||
            !this.#script(project, 'build')
        )
            return null
        const built = this.record.check(
            'design-system: the package outputs',
            () => {
                const index = json(project.path('dist/tx/app.txm'))
                if (index.package !== DESIGN_SYSTEM)
                    throw new Error(`the linked index names ${index.package}`)
                for (const output of [
                    'dist/precompiled/tx-build.json',
                    'dist/precompiled/.tx-source/app/foundation.css',
                    'dist/precompiled/.tx-source/app/src/index.js',
                    'dist/types/index.d.ts',
                ])
                    if (!existsSync(project.path(output)))
                        throw new Error(`${output} was not written`)
                const entry = readFileSync(
                    project.path(
                        'dist/precompiled/.tx-source/app/src/index.js'
                    ),
                    'utf8'
                )
                assertCompiled(entry)
                return `${index.package}@${index.version}: linked index, precompiled modules, declarations`
            }
        )
        if (!built) return null
        // The tarball names the runtime by range, as a published package does; the consumer's override finds the tarball.
        project.dependAs(
            RUNTIME,
            `^${packedManifest(this.tarballs[RUNTIME]).version}`
        )
        return this.#pack(project)
    }

    #pack(project) {
        const dest = path.join(this.root, 'packed')
        mkdirSync(dest, { recursive: true })
        const argv =
            this.pm.id === 'bun'
                ? [this.pm.binary, 'pm', 'pack', '--destination', dest]
                : [this.pm.binary, 'pack', '--pack-destination', dest]
        const packed = this.record.exec(
            `design-system: ${this.pm.id} pack`,
            argv,
            { cwd: project.dir }
        )
        const tarball = readdirSync(dest).find((file) => file.endsWith('.tgz'))
        return packed.ok && tarball !== undefined
            ? path.join(dest, tarball)
            : null
    }

    /** An application: types, the production build, its JavaScript and CSS, then its pages in Chromium. */
    async application(name, replacements, Witness) {
        const project = this.#install(name, replacements)
        if (project === null) return
        if (
            !this.#script(project, 'typecheck') ||
            !this.#script(project, 'build')
        )
            return
        const dist = project.path('dist')
        const built = this.record.check(
            `${name}: the built JavaScript and CSS`,
            () => {
                assertCompiled(filesText(dist, ['.js']))
                const css = filesText(dist, ['.css'])
                if (css.includes('tx-precompiled'))
                    throw new Error('a precompiled library stylesheet shipped')
                return `${css.length} bytes of CSS`
            }
        )
        if (built) await this.#browse(project, Witness)
    }

    async #browse(project, Witness) {
        const port = await freePort()
        const server = await serve(
            this.record,
            `${project.name}: vite preview`,
            this.pm.exec(
                'vite',
                'preview',
                '--port',
                String(port),
                '--host',
                '127.0.0.1',
                '--strictPort'
            ),
            { cwd: project.dir, ready: /Local:|http:\/\/127\.0\.0\.1/u }
        )
        if (server === null) return
        let browser = null
        try {
            const { ChromiumWitness } = await import(
                pathToFileURL(
                    path.join(repository, 'packages/testkit/src/browser.ts')
                ).href
            )
            browser = await ChromiumWitness.launch()
            await new Witness(
                browser,
                `http://127.0.0.1:${port}`,
                this.record,
                project.dir
            ).verify()
        } catch (error) {
            this.record.fail(
                `${project.name}: the browser`,
                error instanceof Error ? error.message : String(error)
            )
        } finally {
            if (browser !== null) await browser.close()
            server.stop()
        }
    }
}

/** The examples case on one manager. */
export async function examplesCase(matrix, pm) {
    const record = matrix.record(
        pm.id,
        'examples',
        `${pm.id}: the example apps (design system, dashboard, React showcase) from the packed tarballs`
    )
    await new ExamplesRun(matrix, pm, record).run()
    return record
}
