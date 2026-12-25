// The `library` case: for each selected manager, a consumer of the two tarballs is built on each Tailwind edge (4.3.5
// and 4.0.0) with the same manifest and toolchain as the `steps` consumer, and installed. Then the packed-library
// check of `scripts/verify-library.mjs` (`PackedLibraryCheck`) runs on that consumer:
// - the consumer's own `tx package` writes a library;
// - the library is packed and installed as a tarball;
// - a linked app and a TX-free app consume it: named selection, the tampered-shard refusal, and Chromium parity with
//   Tailwind's own build.
// Every command the check runs is a step of the case's record. A missing check script fails the case; it is never
// skipped.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { CaseRecord, consumerEnv } from './shell.mjs'
import { PackedSteps } from './steps.mjs'

/** The edges the library check runs on: the latest first, then the floor of the Tailwind 4 range. */
export const LIBRARY_EDGES = ['4.3.5', '4.0.0']

const MANAGER_IDS = new Set(['npm', 'pnpm', 'bun'])

/**
 * What `PackedLibraryCheck` runs commands through. A command is a manager id (run as the manager's own binary, Bun
 * through `bunBinary()`), the consumer's `tx` bin or `node`. `run` throws on a non-zero exit and returns stdout;
 * `spawn` returns the exit status and both streams. Both record the command in `record`.
 */
class LibraryShell {
    #pm
    #record

    constructor(pm, record) {
        this.#pm = pm
        this.#record = record
    }

    #argv(command, args) {
        if (!MANAGER_IDS.has(command)) return [command, ...args]
        if (command !== this.#pm.id)
            throw new Error(`the ${this.#pm.id} case ran ${command}`)
        // `npm pack --pack-destination <dir>` and `pnpm pack --pack-destination <dir>`; Bun spells it `bun pm pack
        // --destination <dir>`.
        if (command === 'bun' && args[0] === 'pack')
            return [
                this.#pm.binary,
                'pm',
                'pack',
                ...args
                    .slice(1)
                    .map((arg) =>
                        arg === '--pack-destination' ? '--destination' : arg
                    ),
            ]
        return [this.#pm.binary, ...args]
    }

    spawn(command, args, cwd) {
        const argv = this.#argv(command, args)
        const started = Date.now()
        const result = spawnSync(argv[0], argv.slice(1), {
            cwd,
            encoding: 'utf8',
            env: consumerEnv(),
            timeout: 600_000,
            maxBuffer: 64 * 1024 * 1024,
        })
        const status = result.status ?? -1
        const output = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`
        const step = {
            label: `${path.basename(argv[0])} ${args.join(' ')}`.slice(0, 160),
            command: argv.join(' ').slice(0, 400),
            code: status,
            ok: true,
            ms: Date.now() - started,
            lines: output
                .split('\n')
                .map((line) => line.trimEnd())
                .filter((line) => line.trim() !== '')
                .slice(-6),
        }
        this.#record.steps.push(step)
        return {
            status,
            stdout: result.stdout ?? '',
            stderr: result.stderr ?? '',
            step,
        }
    }

    run(command, args, cwd) {
        const result = this.spawn(command, args, cwd)
        result.step.ok = result.status === 0
        if (result.status !== 0)
            throw new Error(
                `${command} ${args.join(' ')} exited ${result.status} in ${cwd}\n${result.stdout}\n${result.stderr}`
            )
        return result.stdout
    }
}

/** The library case on one manager: a fresh consumer per edge, installed, then the packed-library check on it. */
export async function libraryCase(matrix, pm, gate, typescript) {
    const record = new CaseRecord(
        pm.id,
        'library',
        `${pm.id}: the packed-library check on Tailwind ${LIBRARY_EDGES.join(' and ')}`
    )
    if (!existsSync(gate)) {
        record.fail('the library check', `${gate} does not exist`)
        return record
    }
    let check
    if (
        !(await record.checkAsync(
            'load scripts/verify-library.mjs',
            async () => {
                ;({ PackedLibraryCheck: check } = await import(
                    pathToFileURL(gate).href
                ))
                if (typeof check !== 'function')
                    throw new Error('it exports no PackedLibraryCheck')
            }
        ))
    )
        return record
    for (const edge of LIBRARY_EDGES) {
        const dir = path.join(matrix.work, 'cases', `${pm.id}-library-${edge}`)
        rmSync(dir, { recursive: true, force: true })
        const steps = new PackedSteps(pm, matrix.tarballs, dir)
        steps.create(typescript, edge)
        const installed = record.exec(
            `${pm.id} install (${edge})`,
            pm.install,
            {
                cwd: dir,
            }
        )
        if (!installed.ok) break
        const verified = await record.checkAsync(
            `packed library on Tailwind ${edge}`,
            async () => {
                const found = JSON.parse(
                    readFileSync(
                        path.join(dir, 'node_modules/tailwindcss/package.json'),
                        'utf8'
                    )
                ).version
                if (found !== edge)
                    throw new Error(`the consumer installed Tailwind ${found}`)
                await new check(new LibraryShell(pm, record)).verify(pm.id, dir)
                return `${pm.id} on Tailwind ${edge}: named selection, tamper refusal, linked and TX-free parity`
            }
        )
        if (!verified) break
    }
    return record
}
