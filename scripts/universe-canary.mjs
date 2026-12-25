// Offered = accepted against one installed Tailwind, for a release the repository does not pin yet.
//
//   node scripts/universe-canary.mjs <version> <directory> [--fixture=<name>]... [--timeout=<seconds>]
//
// <directory> holds `node_modules/tailwindcss` and `node_modules/@tailwindcss/oxide` at <version>; the job that runs this
// installs them (nothing here reaches the network). Every fixture of the harness runs in its own process, under a heap
// cap, with the oracle's whole cross. Prints one line per finding (version, fixture, rule, spelling, key, source,
// stylesheet) and exits 1 on any omission, over-admission, key drift or missing shard.
import { fork } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const OFFERS = '../packages/session/src/__tests__/support/offers'
const WORKERS = 2
const HEAP_MEGABYTES = 4096
const PACKAGES = ['tailwindcss', '@tailwindcss/oxide']

/** The source condition and the packages' TypeScript: what a process that imports the harness runs under. */
const NODE_FLAGS = [
    '--conditions=@tailwind-x/source',
    '--disable-warning=ExperimentalWarning',
    `--max-old-space-size=${HEAP_MEGABYTES}`,
]

/**
 * What each fixture must have checked: an empty check is no pass. A fixture that resets the theme keeps few colors, so
 * few classes take a modifier (94 on 4.0.x, 164 on 4.3.5).
 */
const LEAST = {
    offered: 500,
    oracle: 500,
    aliases: 40,
    segments: 100,
    modified: 50,
}

const print = (line) => process.stdout.write(`${line}\n`)
const printError = (line) => process.stderr.write(`${line}\n`)

function usage(message) {
    printError(
        `${message}\nusage: node scripts/universe-canary.mjs <version> <directory> [--fixture=<name>]... [--timeout=<seconds>]`
    )
    process.exit(2)
}

function parseArguments(argv) {
    const positional = argv.filter((arg) => !arg.startsWith('--'))
    const option = (name) =>
        argv
            .filter((arg) => arg.startsWith(`--${name}=`))
            .map((arg) => arg.slice(name.length + 3))
    const [version, directory] = positional
    if (positional.length !== 2) usage('a version and a directory are required')
    const unknown = argv.find(
        (arg) => arg.startsWith('--') && !/^--(?:fixture|timeout)=/u.test(arg)
    )
    if (unknown !== undefined) usage(`unknown option ${unknown}`)
    const seconds = Number(option('timeout').at(-1) ?? 900)
    if (!Number.isFinite(seconds) || seconds <= 0)
        usage('--timeout takes seconds')
    return {
        version,
        directory: path.resolve(directory),
        fixtures: option('fixture'),
        timeoutMs: seconds * 1000,
    }
}

/** The installed packages, each at the version asked for. */
function installedPackages(directory, version) {
    return PACKAGES.map((name) => {
        const link = path.join(directory, 'node_modules', name)
        if (!fs.existsSync(link)) usage(`${link} is not installed`)
        const target = fs.realpathSync(link)
        const installed = JSON.parse(
            fs.readFileSync(path.join(target, 'package.json'), 'utf8')
        ).version
        if (installed !== version)
            usage(`${link} is ${installed}, not ${version}`)
        return { name, target }
    })
}

/** One fixture in this process: its report goes to the parent. */
async function runShard({ directory, fixture: name, root }) {
    const [{ InstalledTailwind, UniverseOracle }, { FIXTURES, fixtureFiles }] =
        await Promise.all([
            import('../packages/testkit/src/oracle/index.ts'),
            import(`${OFFERS}/fixtures.ts`),
        ])
    const { runFixture } = await import(`${OFFERS}/harness.ts`)
    const fixture = FIXTURES.find((item) => item.name === name)
    if (fixture === undefined) throw new Error(`no fixture ${name}`)
    for (const [file, text] of Object.entries(fixtureFiles(fixture))) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        fs.writeFileSync(path.join(root, file), text)
    }
    for (const { name: pkg, target } of directory) {
        const link = path.join(root, 'node_modules', pkg)
        fs.mkdirSync(path.dirname(link), { recursive: true })
        fs.symlinkSync(target, link, 'junction')
    }
    const tailwind = directory.find(({ name: pkg }) => pkg === 'tailwindcss')
    const { universe, ...report } = await runFixture({
        oracle: new UniverseOracle(new InstalledTailwind(tailwind.target)),
        fixture,
        root,
        scope: { kind: 'full' },
    })
    return { ...report, probed: universe.pairs, stylesheet: fixture.css }
}

/** A fixture's shard, in a project that is removed with it, however it ends. */
async function shardOf(directory, fixture, timeoutMs) {
    const root = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'tx-universe-'))
    )
    try {
        return await shard({ directory, fixture, root }, timeoutMs)
    } finally {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 })
    }
}

/** A fixture's shard in a child process: its report, or why there is none. */
function shard(request, timeoutMs) {
    return new Promise((resolve) => {
        const child = fork(SELF, ['--shard'], {
            execArgv: NODE_FLAGS,
            stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        })
        let stderr = ''
        const settle = (result) => {
            clearTimeout(deadline)
            child.removeAllListeners()
            child.kill('SIGKILL')
            resolve(result)
        }
        const missing = (why) =>
            settle({
                missing: `${why}${stderr === '' ? '' : `: ${stderr.trim().slice(-1500)}`}`,
            })
        const deadline = setTimeout(
            () => missing(`no report in ${timeoutMs} ms`),
            timeoutMs
        )
        child.stderr.on('data', (chunk) => {
            stderr += chunk
        })
        child.once('error', (error) => missing(error.message))
        child.once('exit', (code, signal) =>
            missing(`exited (${signal ?? code}) without a report`)
        )
        child.once('message', (message) =>
            message.error === undefined
                ? settle({ report: message.report })
                : missing(message.error)
        )
        child.send(request)
    })
}

/** Why a report is no evidence: it checked too little. */
const shortfall = (report) =>
    Object.entries(LEAST)
        .filter(([what, least]) => !(report.counts[what] >= least))
        .map(([what, least]) => `${what}: ${report.counts[what]} < ${least}`)

const oneLine = (text) => text.replace(/\s+/gu, ' ').trim()

async function main(argv) {
    const { version, directory, fixtures, timeoutMs } = parseArguments(argv)
    const packages = installedPackages(directory, version)
    const { FIXTURES } = await import(`${OFFERS}/fixtures.ts`)
    const names = FIXTURES.map((fixture) => fixture.name)
    for (const name of fixtures)
        if (!names.includes(name))
            usage(`no fixture ${name}: ${names.join(', ')}`)
    const wanted = fixtures.length === 0 ? names : fixtures
    const results = new Map()
    const queue = [...wanted]
    await Promise.all(
        Array.from({ length: WORKERS }, async () => {
            for (
                let name = queue.shift();
                name !== undefined;
                name = queue.shift()
            )
                results.set(name, await shardOf(packages, name, timeoutMs))
        })
    )
    let failures = 0
    const fail = (...fields) => {
        failures++
        print(fields.join('\t'))
    }
    for (const name of wanted) {
        const { report, missing } = results.get(name) ?? {
            missing: 'it was never run',
        }
        if (report === undefined) {
            fail(version, name, 'missing-shard', oneLine(missing))
            continue
        }
        print(
            `${version}\t${name}\tchecked\t${JSON.stringify(report.counts)}\t${JSON.stringify(report.ms)}`
        )
        if (report.tailwind !== version || report.fixture !== name)
            fail(
                version,
                name,
                'missing-shard',
                `it reports ${report.tailwind} ${report.fixture}`
            )
        for (const short of shortfall(report))
            fail(version, name, 'missing-shard', short)
        for (const finding of report.findings)
            fail(
                version,
                name,
                finding.rule,
                finding.spelling,
                finding.key ?? '-',
                oneLine(finding.source),
                oneLine(report.stylesheet)
            )
    }
    print(
        failures === 0
            ? `${version}: ${wanted.length} fixtures, offered = accepted`
            : `${version}: ${failures} findings in ${wanted.length} fixtures`
    )
    process.exitCode = failures === 0 ? 0 : 1
}

if (process.argv[2] === '--shard') {
    // The parent ends this process once it holds the report: an exit of its own could reach it first.
    process.on('message', (request) => {
        runShard(request)
            .then(
                (report) => ({ report }),
                (error) => ({ error: error.stack ?? String(error) })
            )
            .then((message) => process.send(message))
    })
} else if (!process.execArgv.includes(NODE_FLAGS[0])) {
    // The harness is the workspace's TypeScript: run again under the flags it needs.
    const again = fork(SELF, process.argv.slice(2), { execArgv: NODE_FLAGS })
    again.once('exit', (code) => {
        process.exitCode = code ?? 1
    })
} else await main(process.argv.slice(2))
