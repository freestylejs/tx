import fs from 'node:fs/promises'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { Session } from '../session.ts'
import type {
    TxCssOverride,
    TxOneShotBuildOptions,
    TxProjectSnapshot,
} from './contracts.ts'
import {
    generatedOf,
    sessionOptionsOf,
    snapshotsOf,
} from './development_session.ts'
import { registerSnapshot } from './evidence.ts'

/**
 * Builds the project once and publishes it: each selected entry's CSS output (minified under
 * `build.minify`) and the `.tx/` types, committed together in one output transaction (`Session.publish`), then the
 * session is disposed. A `cssOverrides` entry builds that entry from the given stylesheet bytes in place of its CSS
 * file's. A failed build or write leaves every previous output's bytes and mtime and rejects with its diagnostics.
 */
export async function buildProjectOnce(
    options: TxOneShotBuildOptions
): Promise<TxProjectSnapshot> {
    const overrides = options.cssOverrides ?? {}
    const session = await Session.start({
        ...sessionOptionsOf(options),
        css: 'written',
        cssOverrides: Object.fromEntries(
            Object.entries(overrides).map(([id, override]) => [
                id,
                override.source,
            ])
        ),
    })
    try {
        await assertOverrideFiles(session, overrides)
        // `publish` renders this revision's types next: each entry's layer is rendered while its state is loaded.
        const revision = await session.build({ typesAhead: true })
        const types = await session.publish(revision)
        const snapshot = snapshotsOf(session).snapshot(
            [...revision.entries.values()],
            generatedOf(session.root, types.files)
        )
        registerSnapshot(snapshot, revision.entries)
        return snapshot
    } finally {
        await session.dispose()
    }
}

/** An override that names a file (`baseDirectory`, `fileName`) names the entry's CSS file: imports resolve from it. */
async function assertOverrideFiles(
    session: Session,
    overrides: Readonly<Record<string, TxCssOverride>>
): Promise<void> {
    for (const [id, override] of Object.entries(overrides)) {
        if (override.fileName === null) continue
        const css = session.config.entries([id])[0]!.css
        const given = path.resolve(override.baseDirectory, override.fileName)
        const [left, right] = await Promise.all(
            [css, given].map((file) => fs.realpath(file).catch(() => file))
        )
        if (left !== right)
            throw new TxError(
                'TX0001',
                `the CSS override of entry ${id} names ${given}, not the entry's CSS file ${css}`,
                { entryId: id }
            )
    }
}
