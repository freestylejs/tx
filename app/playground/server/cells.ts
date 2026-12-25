// A cell is one installed application environment: the two packed tarballs,
// one Tailwind release (with the Oxide the getting-started guide installs
// beside it), Vite and the React toolchain, installed by pnpm outside the
// workspace: isolated, with peers never auto-installed and strict about them.
// Sessions link a cell's `node_modules` and never write into it. A cell is
// usable only once its marker file exists, so a failed install leaves nothing
// a later session could use.
import { createHash } from 'node:crypto'
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import type { InstalledInfo } from '../shared/protocol.ts'
import { Reader } from '../shared/reader.ts'
import type { Engine } from './engine.ts'
import { readInstalled } from './installed.ts'
import { playgroundHome } from './paths.ts'
import { applicationEnv, runAsync } from './process.ts'
import type { CellPins } from './releases.ts'

export interface Cell {
    readonly directory: string
    readonly tailwind: string
    readonly installed: InstalledInfo
}

const RUNTIME = '@tailwind-x/runtime'
const FACADE = '@tailwind-x/core'

const NPMRC = [
    'node-linker=isolated',
    'auto-install-peers=false',
    'strict-peer-dependencies=true',
    'hoist=false',
    'public-hoist-pattern=',
    '',
].join('\n')

/** What a directory holds once a pnpm install is strict: only the declared packages, no hoisting. */
export function assertStrictLayout(
    directory: string,
    declared: readonly string[]
): void {
    const modules = path.join(directory, 'node_modules')
    const found = readdirSync(modules)
        .filter((name) => !name.startsWith('.'))
        .flatMap((name) =>
            name.startsWith('@')
                ? readdirSync(path.join(modules, name)).map(
                      (member) => `${name}/${member}`
                  )
                : [name]
        )
        .sort()
    const expected = [...declared].sort()
    if (found.join('\n') !== expected.join('\n'))
        throw new Error(
            `the install is not strict: node_modules holds ${found.join(', ')}, expected ${expected.join(', ')}`
        )
}

/** A directory used as a lock between processes (a cell installs once, whoever asks first). */
class DirectoryLock {
    readonly #directory: string

    constructor(directory: string) {
        this.#directory = directory
    }

    async hold<T>(work: () => Promise<T>): Promise<T> {
        mkdirSync(path.dirname(this.#directory), { recursive: true })
        for (;;) {
            try {
                mkdirSync(this.#directory)
                break
            } catch {
                this.#clearIfStale()
                await new Promise((resolve) => setTimeout(resolve, 500))
            }
        }
        writeFileSync(path.join(this.#directory, 'pid'), String(process.pid))
        try {
            return await work()
        } finally {
            rmSync(this.#directory, { recursive: true, force: true })
        }
    }

    #clearIfStale(): void {
        try {
            const pid = Number(
                readFileSync(path.join(this.#directory, 'pid'), 'utf8')
            )
            process.kill(pid, 0)
        } catch (error) {
            // `kill(pid, 0)` throws ESRCH for a process that is gone; EPERM means it lives.
            const lives =
                error instanceof Error &&
                'code' in error &&
                error.code === 'EPERM'
            if (!lives)
                rmSync(this.#directory, { recursive: true, force: true })
        }
    }
}

interface CellManifest {
    readonly name: string
    readonly version: string
    readonly private: true
    readonly type: 'module'
    readonly dependencies: Readonly<Record<string, string>>
    readonly devDependencies: Readonly<Record<string, string>>
}

export class CellStore {
    readonly #directory: string
    readonly #pins: CellPins
    readonly #pending = new Map<string, Promise<Cell>>()

    constructor(pins: CellPins, home: string = playgroundHome()) {
        this.#pins = pins
        this.#directory = path.join(home, 'cells')
    }

    /** The cell of `tailwind` on `engine`, installed now when it is not. */
    ensure(
        engine: Engine,
        tailwind: string,
        log: (line: string) => void
    ): Promise<Cell> {
        const id = this.#id(engine, tailwind)
        const running = this.#pending.get(id)
        if (running) return running
        const task = this.#provision(id, engine, tailwind, log).finally(() =>
            this.#pending.delete(id)
        )
        this.#pending.set(id, task)
        return task
    }

    #id(engine: Engine, tailwind: string): string {
        const pins = createHash('sha256')
            .update(JSON.stringify(this.#pins))
            .digest('hex')
            .slice(0, 8)
        return `${engine.info.key}-tw${tailwind}-${pins}`
    }

    /** The `file:` spec of a published package's tarball. */
    #tarballSpec(engine: Engine, name: string): string {
        const tarball = engine.tarballs[name]
        if (tarball === undefined)
            throw new Error(`the engine has no tarball for ${name}`)
        return `file:${tarball}`
    }

    #manifest(engine: Engine, tailwind: string): CellManifest {
        const pins = this.#pins
        return {
            name: 'tx-playground-cell',
            version: '0.0.0',
            private: true,
            type: 'module',
            dependencies: {
                [RUNTIME]: this.#tarballSpec(engine, RUNTIME),
                react: pins.react,
                'react-dom': pins.reactDom,
            },
            devDependencies: {
                [FACADE]: this.#tarballSpec(engine, FACADE),
                tailwindcss: tailwind,
                '@tailwindcss/oxide': tailwind,
                vite: pins.vite,
                '@vitejs/plugin-react': pins.pluginReact,
                '@types/react': pins.typesReact,
                '@types/react-dom': pins.typesReactDom,
            },
        }
    }

    /** A finished cell's marker; a marker that does not read as one is an error, not a cell. */
    #readCell(marker: string): Cell {
        const reader = Reader.json(readFileSync(marker, 'utf8'), marker)
        const installed = reader.child('installed')
        return {
            directory: reader.string('directory'),
            tailwind: reader.string('tailwind'),
            installed: {
                tailwindcss: installed.string('tailwindcss'),
                oxide: installed.string('oxide'),
                vite: installed.string('vite'),
            },
        }
    }

    async #provision(
        id: string,
        engine: Engine,
        tailwind: string,
        log: (line: string) => void
    ): Promise<Cell> {
        const directory = path.join(this.#directory, id)
        const marker = path.join(directory, 'cell.json')
        return new DirectoryLock(`${directory}.lock`).hold(async () => {
            if (existsSync(marker)) return this.#readCell(marker)
            // No marker: an earlier install did not finish. Start clean.
            rmSync(directory, { recursive: true, force: true })
            log(
                `installing tailwindcss ${tailwind} with vite ${this.#pins.vite}`
            )
            const manifest = this.#manifest(engine, tailwind)
            mkdirSync(directory, { recursive: true })
            writeFileSync(
                path.join(directory, 'package.json'),
                `${JSON.stringify(manifest, null, 4)}\n`
            )
            writeFileSync(path.join(directory, '.npmrc'), NPMRC)
            writeFileSync(
                path.join(directory, 'pnpm-workspace.yaml'),
                `overrides:\n  '${RUNTIME}': ${JSON.stringify(this.#tarballSpec(engine, RUNTIME))}\n`
            )
            try {
                const result = await runAsync(
                    'pnpm',
                    [
                        'install',
                        '--no-frozen-lockfile',
                        '--reporter=append-only',
                    ],
                    directory,
                    applicationEnv({ npm_config_node_linker: 'isolated' })
                )
                if (result.code !== 0)
                    throw new Error(
                        `install failed:\n${result.output.slice(-4000)}`
                    )
                assertStrictLayout(directory, [
                    ...Object.keys(manifest.dependencies),
                    ...Object.keys(manifest.devDependencies),
                ])
                const cell: Cell = {
                    directory,
                    tailwind,
                    installed: readInstalled(directory),
                }
                if (cell.installed.tailwindcss !== tailwind)
                    throw new Error(
                        `asked for tailwindcss ${tailwind}, installed ${cell.installed.tailwindcss}`
                    )
                writeFileSync(marker, `${JSON.stringify(cell, null, 2)}\n`)
                return cell
            } catch (error) {
                rmSync(directory, { recursive: true, force: true })
                throw error
            }
        })
    }
}
