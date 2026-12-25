/**
 * `tx package` through the real session on Tailwind 4.3.5 (live tier), with a recording target that stands for a
 * target's files: the configured targets (`package` in the config; no target flags), the refusals (TX1601, TX0004,
 * TX0001), exit codes 0/1/2, the pretty, line and json reports, and publication: unchanged files are not rewritten,
 * stale files of owned subtrees are removed, a failed run leaves the out-dir as it was.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { TxDiagnostic } from '@tailwind-x/model'
import { Session } from '@tailwind-x/session'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { PackageCommand } from '../commands/package.ts'
import type {
    PackagingRun,
    PackageTarget,
    TargetResult,
} from '../package/package_target.ts'
import { CliProgram, DEFAULT_COMMANDS } from '../program.ts'
import { configuredPackage } from './support/package_config.ts'
import { schemaErrors } from './support/schema.ts'

const CONFIG = `export default {
    package: { linked: 'dist/tx' },
    entries: {
        app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/app.css' },
        admin: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/admin.css' },
    },
}
`

function project(
    manifest: object | null = { name: '@acme/ui', version: '1.2.3' }
): string {
    return edgeProject('4.3.5', {
        'tx.config.ts': CONFIG,
        'src/app.css': '@import "tailwindcss";\n',
        'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: 'p-4' })\n`,
        ...(manifest ? { 'package.json': JSON.stringify(manifest) } : {}),
    })
}

/** A target that writes `<entry>.txm` and `<entry>.modules/<files>` per entry, recording what it was asked. */
class RecordingTarget implements PackageTarget {
    readonly name = 'linked' as const
    runs: PackagingRun[] = []
    modules = ['a.txm', 'b.txm']
    diagnostics: TxDiagnostic[] = []

    owned(entry: string): readonly string[] {
        return [`${entry}.modules`]
    }

    async preflight(): Promise<void> {
        // The recording target refuses nothing.
    }

    async package(run: PackagingRun): Promise<TargetResult> {
        this.runs.push(run)
        const files = new Map<string, string>()
        for (const { entryId: entry } of run.sources) {
            files.set(
                `${entry}.txm`,
                `${run.identity.name}@${run.identity.version}\n`
            )
            for (const name of this.modules)
                files.set(`${entry}.modules/${name}`, `${name}\n`)
        }
        return {
            files,
            owned: run.sources.map(({ entryId }) => `${entryId}.modules`),
            packaged: run.sources.map(({ entryId: entry }) => ({
                entry,
                digest: `sha256:${entry}`,
                path: `dist/tx/${entry}.txm`,
            })),
            diagnostics: this.diagnostics,
        }
    }
}

async function tx(
    args: readonly string[],
    cwd: string,
    target = new RecordingTarget()
) {
    const out: string[] = []
    const err: string[] = []
    const code = await new CliProgram(
        {
            version: '9.9.9',
            io: {
                stdout: (text) => out.push(text),
                stderr: (text) => err.push(text),
            },
            cwd,
            env: {},
            isTTY: false,
            startSession: (options) => Session.start(options),
        },
        [
            ...DEFAULT_COMMANDS.filter(
                (command) => !(command instanceof PackageCommand)
            ),
            new PackageCommand([target]),
        ]
    ).run(args)
    return { code, out: out.join(''), err: err.join(''), target }
}

/** Every file under a directory with its bytes, inode and mtime. */
function snapshot(directory: string): Record<string, string> {
    const out: Record<string, string> = {}
    if (!fs.existsSync(directory)) return out
    for (const file of fs.readdirSync(directory, {
        recursive: true,
        encoding: 'utf8',
    })) {
        const full = path.join(directory, file)
        const stat = fs.lstatSync(full)
        if (stat.isFile())
            out[file] =
                `${stat.ino}:${stat.mtimeMs}:${fs.readFileSync(full, 'utf8')}`
    }
    return out
}

describe('tx package: flags and refusals', () => {
    test('a config whose package names no target is TX0001 naming the field (exit 1), and writes nothing', async () => {
        const root = project()
        const file = path.join(root, 'tx.config.ts')
        fs.writeFileSync(
            file,
            fs
                .readFileSync(file, 'utf8')
                .replace("    package: { linked: 'dist/tx' },\n", '')
        )
        const run = await tx(['package'], root)
        assert.equal(run.code, 1, run.out)
        assert.match(
            run.out,
            /^tx\.config\.ts: error TX0001: tx package needs package\.linked or package\.precompiled in the config/mu
        )
        assert.match(
            run.out,
            /fix TX0001: Add package: \{ linked: 'dist\/tx' \}/u
        )
        assert.equal(run.target.runs.length, 0)
        assert.equal(fs.existsSync(path.join(root, 'dist')), false)
    }, 120_000)

    test('a configured target this build of tx lacks is TX1601 (exit 1), and nothing is written', async () => {
        const root = project()
        const run = await tx(
            configuredPackage(root, { precompiled: 'dist/precompiled' }),
            root
        )
        assert.equal(run.code, 1, run.out)
        assert.match(
            run.out,
            /error TX1601: the precompiled target is not available in this build of tx/u
        )
        assert.equal(fs.existsSync(path.join(root, 'dist')), false)
    }, 120_000)

    test('the removed target flags are usage errors (exit 2), and nothing is written', async () => {
        const root = project()
        for (const args of [
            ['package', '--target', 'linked'],
            ['package', '--out-dir', 'dist/tx'],
        ]) {
            const run = await tx(args, root)
            assert.equal(run.code, 2, run.out + run.err)
            assert.match(run.err, /unknown option '--(target|out-dir)'/u)
        }
        assert.equal(fs.existsSync(path.join(root, 'dist')), false)
    }, 120_000)

    test('an unknown flag is a usage error (exit 2)', async () => {
        const run = await tx(['package', '--output', 'x'], project())
        assert.equal(run.code, 2)
    }, 120_000)

    test('--name and --version win over package.json; tx --version is still the version command', async () => {
        const root = project()
        const run = await tx(
            ['package', '--name', '@acme/kit', '--version', '2.0.0'],
            root
        )
        assert.equal(run.code, 0, run.out + run.err)
        assert.deepEqual(run.target.runs[0]!.identity, {
            name: '@acme/kit',
            version: '2.0.0',
        })
        assert.equal(
            fs.readFileSync(path.join(root, 'dist/tx/app.txm'), 'utf8'),
            '@acme/kit@2.0.0\n'
        )
        const version = await tx(['--version'], root)
        assert.equal(version.out, '9.9.9\n')
    }, 120_000)

    test('without a package name and version it is TX1601 naming both fixes, and nothing is written', async () => {
        const root = project(null)
        const run = await tx(['package'], root)
        assert.equal(run.code, 1)
        assert.match(
            run.out,
            /error TX1601: tx package requires a package name and version/u
        )
        assert.match(
            run.out,
            /fix TX1601: .*--name <name> and --version <version>/u
        )
        assert.equal(
            fs.existsSync(path.join(root, 'dist')),
            false,
            'no CSS was built either'
        )
    }, 120_000)

    test('an out-dir outside the project, or through a symbolic link out of it, is TX0004 naming its key before any write', async () => {
        const root = project()
        const outside = await tx(
            configuredPackage(root, { linked: '../elsewhere' }),
            root
        )
        assert.equal(outside.code, 1)
        assert.match(
            outside.out,
            /error TX0004: package\.linked \.\.\/elsewhere is outside the project root/u
        )
        fs.symlinkSync(path.dirname(root), path.join(root, 'out'), 'dir')
        const linked = await tx(
            configuredPackage(root, { linked: 'out/tx' }),
            root
        )
        assert.equal(linked.code, 1)
        assert.match(
            linked.out,
            /error TX0004: package\.linked out\/tx leaves the project through a symbolic link/u
        )
        assert.equal(fs.existsSync(path.join(root, 'dist')), false)
        assert.equal(fs.existsSync(path.join(path.dirname(root), 'tx')), false)
    }, 120_000)

    test('--entry is repeatable and deduplicated; an unknown entry is TX0001 with the nearest name', async () => {
        const root = project()
        const run = await tx(
            ['package', '--entry', 'admin', '--entry', 'admin'],
            root
        )
        assert.equal(run.code, 0, run.out)
        assert.deepEqual(
            run.target.runs[0]!.sources.map(({ entryId }) => entryId),
            ['admin']
        )
        const unknown = await tx(['package', '--entry', 'admn'], root)
        assert.equal(unknown.code, 1)
        assert.match(unknown.out, /error TX0001: unknown entry admn/u)
        assert.match(unknown.out, /Did you mean admin\?/u)
    }, 120_000)
})

describe('tx package: reports and publication', () => {
    test('pretty prints each packaged entry; line and json are the generic report', async () => {
        const root = project()
        // The pretty text off a terminal: on a terminal, pretty is the TUI.
        const pretty = await tx(['package', '--format', 'pretty'], root)
        assert.equal(pretty.code, 0, pretty.out)
        assert.match(
            pretty.out,
            /^packaged admin: sha256:admin -> dist\/tx\/admin\.txm$/mu
        )
        assert.match(
            pretty.out,
            /^packaged app: sha256:app -> dist\/tx\/app\.txm$/mu
        )
        const line = await tx(['package'], root)
        assert.equal(line.out, 'tx: ok\n')
        const json = await tx(['package', '--format', 'json'], root)
        const document = JSON.parse(json.out) as Record<string, unknown>
        assert.deepEqual(schemaErrors(document), [], json.out)
        assert.equal(document.command, 'package')
        assert.equal(document.ok, true)
    }, 120_000)

    test('a second run rewrites nothing unchanged and removes the stale files of owned subtrees only', async () => {
        const root = project()
        assert.equal((await tx(['package'], root)).code, 0)
        const out = path.join(root, 'dist/tx')
        fs.writeFileSync(path.join(out, 'README.md'), 'mine\n')
        fs.mkdirSync(path.join(out, 'app.modules/old'), { recursive: true })
        fs.writeFileSync(path.join(out, 'app.modules/old/c.txm'), 'stale\n')
        const before = snapshot(out)
        const target = new RecordingTarget()
        target.modules = ['a.txm']
        const run = await tx(['package'], root, target)
        assert.equal(run.code, 0, run.out)
        const after = snapshot(out)
        assert.equal(
            after['app.txm'],
            before['app.txm'],
            'unchanged: same inode, mtime and bytes'
        )
        assert.equal(after['app.modules/a.txm'], before['app.modules/a.txm'])
        assert.equal(
            after['README.md'],
            before['README.md'],
            'outside an owned subtree: untouched'
        )
        for (const gone of [
            'app.modules/b.txm',
            'app.modules/old/c.txm',
            'admin.modules/b.txm',
        ])
            assert.equal(after[gone], undefined, `${gone} is stale`)
        assert.equal(fs.existsSync(path.join(out, 'app.modules/old')), false)
    }, 120_000)

    test('a target error stops the run: exit 1, and the out-dir is as it was', async () => {
        const root = project()
        assert.equal((await tx(['package'], root)).code, 0)
        const before = snapshot(path.join(root, 'dist/tx'))
        const target = new RecordingTarget()
        target.modules = ['z.txm']
        target.diagnostics = [
            {
                code: 'TX1905',
                message: 'module src/card.ts cannot ship after foundation.css',
            },
        ]
        const run = await tx(['package'], root, target)
        assert.equal(run.code, 1)
        assert.match(run.out, /error TX1905: module src\/card\.ts/u)
        assert.deepEqual(snapshot(path.join(root, 'dist/tx')), before)
    }, 120_000)

    test('an owned subtree that is a symbolic link is TX0004, and nothing is written', async () => {
        const root = project()
        fs.mkdirSync(path.join(root, 'dist/tx'), { recursive: true })
        fs.mkdirSync(path.join(root, 'elsewhere'))
        fs.symlinkSync(
            path.join(root, 'elsewhere'),
            path.join(root, 'dist/tx/app.modules'),
            'dir'
        )
        const run = await tx(['package'], root)
        assert.equal(run.code, 1)
        assert.match(
            run.out,
            /error TX0004: dist\/tx\/app\.modules is a symbolic link/u
        )
        assert.deepEqual(fs.readdirSync(path.join(root, 'dist/tx')), [
            'app.modules',
        ])
        assert.deepEqual(fs.readdirSync(path.join(root, 'elsewhere')), [])
        assert.equal(
            fs.existsSync(path.join(root, 'dist/app.css')),
            false,
            'refused before the build wrote its CSS'
        )
    }, 120_000)
})
