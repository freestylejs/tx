/* oxlint-disable no-console -- a bench prints its numbers */
// The bench's Markdown table (run.mjs): each case a TX median, a plain median, the ratio, the difference, and the
// load before and after its block; a block still above the load limit after its re-runs is marked not valid.
import { LOAD_LIMIT } from './blocks.mjs'
import { median } from './env.mjs'

const ms = (value) =>
    value === undefined || Number.isNaN(value) ? '-' : `${Math.round(value)}`
const ratio = (a, b) => (b > 0 ? (a / b).toFixed(2) : '-')
const row = (label, tx, plain, block) =>
    `| ${label} | ${ms(tx)} | ${ms(plain)} | ${ratio(tx, plain)} | ${ms(tx - plain)} | ${block.loadBefore} -> ${block.loadAfter}${block.rejected.length > 0 ? ` (${block.rejected.length} re-run)` : ''}${block.valid ? '' : ` NOT VALID: load above ${LOAD_LIMIT}`} |`

const DEV_LABELS = {
    text: 'text edit (a non-class change in a sheet)',
    sheet: 'class edit in a tx.create sheet',
    raw: 'class edit in a raw string',
    theme: '@theme edit',
    utility: '@utility edit',
    token: 'token edit (tx.createTheme value; plain: a CSS variable)',
    plugin: 'plugin edit (the local @plugin file)',
}

/** Prints `result` (run.mjs's JSON) as Markdown. */
export function printReport(result) {
    const {
        edge,
        versions,
        from,
        dist,
        runs,
        machine,
        startup,
        builds,
        dev,
        classes,
    } = result
    console.log(
        `\n## Tailwind ${edge} (${JSON.stringify(versions)}), TX from ${from}${dist ? ` (dist built ${dist.builtAt}, vite.js sha256 ${dist.viteJsSha256.slice(0, 12)})` : ''}, median of ${runs}, dev edit gap ${result.gapMs} ms, ${machine.cpus} CPUs\n`
    )
    console.log(
        `node -e 0: ${ms(startup.ms)} ms (load ${startup.loadBefore})\n`
    )
    console.log(
        '| case | TX ms | plain ms | TX/plain | TX - plain ms | load before -> after |'
    )
    console.log('|---|---|---|---|---|---|')
    for (const block of Object.values(builds)) {
        console.log(
            row(
                `${block.name}: process wall`,
                block.wallMs.tx,
                block.wallMs.plain,
                block
            )
        )
        console.log(
            row(
                `${block.name}: vite.build()`,
                block.buildMs.tx,
                block.buildMs.plain,
                block
            )
        )
        console.log(
            row(
                `${block.name}: load Vite + plugin`,
                block.loadMs.tx,
                block.loadMs.plain,
                block
            )
        )
    }
    // The first dev block starts on the dev app's empty store; every later one on the knowledge it stored.
    for (const [index, [name, block]] of Object.entries(dev).entries()) {
        const field = (kind, key = 'ms') =>
            median(
                block[kind].rows
                    .map((edit) => edit[key])
                    .filter((value) => value !== undefined)
            )
        const label = `${DEV_LABELS[name]}, gap ${block.gapMs} ms`
        console.log(
            row(
                `dev: server start + first page (${name} block, ${index === 0 ? 'empty store' : 'knowledge stored'})`,
                block.tx.startMs,
                block.plain.startMs,
                block
            )
        )
        console.log(
            row(
                `dev: ${label} (all served)`,
                field('tx'),
                field('plain'),
                block
            )
        )
        if (block.plain.failed)
            console.log(
                `| dev: ${label}: plain Tailwind did not serve every edit (${block.plain.failed}; its reason is in the log) | - | - | - | - | - |`
            )
        if (name === 'sheet' || name === 'raw') {
            console.log(
                row(
                    `dev: ${label} (CSS served)`,
                    field('tx', 'cssMs'),
                    field('plain', 'cssMs'),
                    block
                )
            )
            console.log(
                row(
                    `dev: ${label} (modules served)`,
                    field('tx', 'moduleMs'),
                    field('plain', 'moduleMs'),
                    block
                )
            )
        }
        const types = block.tx.rows
            .map((edit) => edit.typesMs)
            .filter((value) => value !== null)
        if (types.length > 0)
            console.log(
                row(
                    `dev: ${label} (TX types last written)`,
                    median(types),
                    undefined,
                    block
                )
            )
    }
    console.log(
        `\nclasses in the built CSS: TX ${classes.tx}, plain ${classes.plain}; only TX: ${classes.onlyTx.join(' ') || '-'}; only plain: ${classes.onlyPlain.join(' ') || '-'}`
    )
}
