/**
 * Shared by the live theme-edit tests (I1): an incremental session over a project that the test edits, and the bytes a
 * fresh session gives for the project as it is now, in a copy of it (an independent output root: neither side reads the
 * other's `.tx/`). Both are compared as whole outputs: each entry's CSS, the residual JavaScript of the named modules,
 * the `.tx/` types, which must hold `env.d.ts` and each entry's schema on both sides, and the diagnostics (code,
 * location, message; the copy's paths read as the project's).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { isBlocking } from '@tailwind-x/model'
import type { Edge } from '@tailwind-x/testkit'
import { type Revision, Session, type SessionOptions } from '../session.ts'

export const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

/** Whether a stage whose name ends in `suffix` ran in `revision`. */
export const ran = (revision: Revision, suffix: string): boolean =>
    revision.stages.some((stage) => stage.stage.endsWith(suffix))

/** The stage names of one entry in `revision`. */
export const stagesOf = (revision: Revision, entry: string): string[] =>
    revision.stages
        .map((stage) => stage.stage)
        .filter((stage) => stage.startsWith(`${entry}: `))

/** Every generated type file, by project-relative path. */
export function generatedTypes(root: string): Map<string, string> {
    const out = new Map<string, string>()
    const directory = path.join(root, '.tx')
    if (!fs.existsSync(directory)) return out
    for (const file of fs.readdirSync(directory, { recursive: true })) {
        // TX's own state (the record of published CSS) is no type: a dev session that writes no CSS has none.
        if (String(file).split(path.sep)[0] === '.internal') continue
        const full = path.join(directory, String(file))
        if (!fs.statSync(full).isFile()) continue
        out.set(
            path.relative(root, full).split(path.sep).join('/'),
            fs.readFileSync(full, 'utf8')
        )
    }
    return new Map([...out].sort(([a], [b]) => (a < b ? -1 : 1)))
}

type Diagnostics = Revision['diagnostics']

export const diagnosticsOf = (diagnostics: Diagnostics) =>
    diagnostics.map((d) => [d.code, d.location, d.message] as const)

/** What a session gives for the project: diagnostics, and when there are none, CSS, residuals and types. */
export interface Outputs {
    readonly diagnostics: ReturnType<typeof diagnosticsOf>
    readonly css: Readonly<Record<string, string>> | null
    readonly residuals: readonly (string | undefined)[] | null
    readonly types: ReadonlyMap<string, string> | null
}

async function outputsOf(
    session: Session,
    revision: Revision,
    modules: readonly string[]
): Promise<Outputs> {
    const diagnostics = diagnosticsOf(revision.diagnostics)
    if (revision.diagnostics.some(isBlocking))
        return { diagnostics, css: null, residuals: null, types: null }
    await session.commit(revision)
    await session.renderTypes()
    const types = generatedTypes(session.root)
    for (const file of [
        '.tx/env.d.ts',
        ...[...revision.entries.keys()].map(
            (id) => `.tx/types/${id}/schema.d.ts`
        ),
    ])
        assert.ok(types.has(file), `${session.root}: the render wrote ${file}`)
    return {
        diagnostics,
        css: Object.fromEntries(
            [...revision.entries.keys()].map((id) => [id, session.css(id)])
        ),
        residuals: modules.map(
            (file) =>
                session.transform(file, fs.readFileSync(file, 'utf8'))?.code
        ),
        types,
    }
}

/** What a copy of a project leaves out: the outputs and stores a session writes. */
const WRITTEN = ['.tx', 'dist', path.join('node_modules', '.cache')]

/**
 * The outputs a fresh session (no store) gives for the project as it is now, built in a copy of it without its outputs
 * and stores: the reference reads no `.tx/` the incremental session wrote.
 */
export async function oneShot(
    root: string,
    modules: readonly string[]
): Promise<Outputs> {
    const copy = fs.mkdtempSync(`${root}-fresh-`)
    const left = new Set(WRITTEN.map((item) => path.join(root, item)))
    fs.cpSync(root, copy, {
        recursive: true,
        verbatimSymlinks: true,
        filter: (source) => !left.has(source),
    })
    const fresh = await Session.start({ root: copy, store: 'bypass' })
    try {
        const outputs = await outputsOf(
            fresh,
            await fresh.build(),
            modules.map((file) => path.join(copy, path.relative(root, file)))
        )
        const project = fs.realpathSync(root)
        const back = (text: string) => text.split(fresh.root).join(project)
        return {
            ...outputs,
            diagnostics: outputs.diagnostics.map(
                ([code, location, message]) =>
                    [
                        code,
                        location && { ...location, file: back(location.file) },
                        back(message),
                    ] as const
            ),
        }
    } finally {
        await fresh.dispose()
        fs.rmSync(copy, { recursive: true, force: true })
    }
}

/** An incremental session over `root`: each edit writes files and applies them as one change. */
export class EditedProject {
    readonly root: string
    readonly modules: readonly string[]
    readonly session: Session
    /** Whether the last `edit` was rejected: its committed revision is then an older one. */
    #rejected = false
    /** What the last `edit` reported: its revision's diagnostics, or its rejection's. */
    #reported: Diagnostics = []

    private constructor(
        root: string,
        modules: readonly string[],
        session: Session
    ) {
        this.root = root
        this.modules = modules
        this.session = session
    }

    /** `options` reach `Session.start` (a host the test holds). */
    static async start(
        root: string,
        modules: readonly string[],
        options: Pick<SessionOptions, 'host'> = {}
    ): Promise<EditedProject> {
        const session = await Session.start({ root, ...options })
        const first = await session.build()
        assert.deepEqual(
            diagnosticsOf(first.diagnostics),
            [],
            'the first build'
        )
        await session.commit(first)
        return new EditedProject(
            root,
            modules.map((file) => path.join(root, file)),
            session
        )
    }

    /** Writes `files` and applies them; a rejected revision gives `null` (its diagnostics are the build's). */
    async edit(
        files: Readonly<Record<string, string>>
    ): Promise<Revision | null> {
        for (const [file, text] of Object.entries(files))
            fs.writeFileSync(path.join(this.root, file), text)
        const revision = await this.session
            .apply(
                Object.keys(files).map((file) => ({
                    file: path.join(this.root, file),
                    kind: 'change' as const,
                }))
            )
            .catch((error: unknown) => {
                const { diagnostics } = error as { diagnostics?: Diagnostics }
                if (diagnostics === undefined) throw error
                this.#reported = diagnostics
                return null
            })
        if (revision !== null) this.#reported = revision.diagnostics
        this.#rejected = revision === null
        return revision
    }

    /** The diagnostics the last `edit` reported, from its revision or from its rejection. */
    get reported(): Diagnostics {
        return this.#reported
    }

    /**
     * The incremental outputs equal a fresh session's, byte for byte; returns them. Incremental is the revision the last
     * edit committed, as its run made it (kept reads, retained state); after a rejected edit, a build's diagnostics.
     */
    async same(label: string): Promise<Outputs> {
        const committed = this.session.current
        const incremental = await outputsOf(
            this.session,
            this.#rejected || committed === null
                ? await this.session.build()
                : committed,
            this.modules
        )
        const expected = await oneShot(this.root, this.modules)
        assert.deepEqual(
            incremental.diagnostics,
            expected.diagnostics,
            `${label}: diagnostics`
        )
        assert.deepEqual(incremental.css, expected.css, `${label}: css`)
        assert.deepEqual(
            incremental.residuals,
            expected.residuals,
            `${label}: residuals`
        )
        assert.deepEqual(incremental.types, expected.types, `${label}: types`)
        return incremental
    }

    css(entry?: string): string {
        return this.session.css(entry)
    }

    async dispose(): Promise<void> {
        await this.session.dispose()
    }
}
