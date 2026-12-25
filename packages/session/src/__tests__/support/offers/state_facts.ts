/** What one state of a project gives a session: its generated types, its class facts, and candidate answers. */
import fs from 'node:fs'
import path from 'node:path'
import type { TxCandidateClassification } from '../../../api/contracts.ts'
import { type Revision, Session } from '../../../session.ts'
import type { StoreMode } from '../../../store/knowledge_store.ts'

const ENTRY = 'app'

export interface StateFacts {
    /** The generated files, by path under the generated root. */
    readonly types: ReadonlyMap<string, string>
    /** The entry's class records by name, and the rest of its summary. */
    readonly classes: ReadonlyMap<string, string>
    readonly summary: string
    readonly answers: readonly TxCandidateClassification[]
}

/** The facts of `revision`, committed in `session` with its types rendered. */
export async function factsOf(
    session: Session,
    revision: Revision,
    witnesses: readonly string[]
): Promise<StateFacts> {
    const entry = revision.entries.get(ENTRY)
    if (entry === undefined) throw new Error(`no entry ${ENTRY}`)
    await session.renderTypes()
    const { classes, ...rest } = entry.summary
    return {
        types: generatedFiles(session.generatedRoot),
        classes: new Map(
            classes.map((record) => [record.name, JSON.stringify(record)])
        ),
        summary: JSON.stringify(rest),
        answers: (await session.candidates(ENTRY, ['classify'], witnesses))
            .classify,
    }
}

/** What a new session of a project gives: the types its `prepare` writes, as a fresh clone's editor reads them, then its facts. */
export interface SessionFacts extends StateFacts {
    readonly prepared: ReadonlyMap<string, string>
}

/** The facts a new session of the project at `root` gives, with the store in `store`. */
export async function sessionFacts(
    root: string,
    store: StoreMode,
    witnesses: readonly string[]
): Promise<SessionFacts> {
    const session = await Session.start({ root, store, css: 'served' })
    try {
        await session.prepare()
        const prepared = generatedFiles(session.generatedRoot)
        const revision = await session.build()
        await session.commit(revision)
        return {
            prepared,
            ...(await factsOf(session, revision, witnesses)),
        }
    } finally {
        await session.dispose()
    }
}

function generatedFiles(directory: string): Map<string, string> {
    const files = new Map<string, string>()
    for (const name of fs.readdirSync(directory, {
        recursive: true,
        encoding: 'utf8',
    })) {
        // TX's own state (the record of published CSS) is no type: a dev session that writes no CSS has none.
        if (name.split(path.sep)[0] === '.internal') continue
        const file = path.join(directory, name)
        if (fs.statSync(file).isFile())
            files.set(
                name.split(path.sep).join('/'),
                fs.readFileSync(file, 'utf8')
            )
    }
    return files
}

/** What differs between two states' facts, named; a few of each kind. */
export function differences(
    expected: StateFacts,
    actual: StateFacts
): string[] {
    return [
        ...mapDifferences('types', expected.types, actual.types),
        ...mapDifferences('class', expected.classes, actual.classes),
        ...(expected.summary === actual.summary ? [] : ['summary']),
        ...expected.answers.flatMap((answer, at) =>
            JSON.stringify(answer) === JSON.stringify(actual.answers[at])
                ? []
                : [`answer ${answer.candidate}`]
        ),
    ]
}

export function mapDifferences(
    what: string,
    expected: ReadonlyMap<string, string>,
    actual: ReadonlyMap<string, string>
): string[] {
    const names = new Set([...expected.keys(), ...actual.keys()])
    const differing = [...names].filter(
        (name) => expected.get(name) !== actual.get(name)
    )
    return differing.length > 8
        ? [
              ...differing.slice(0, 8).map((name) => `${what} ${name}`),
              `${what}: ${differing.length - 8} more`,
          ]
        : differing.map((name) => `${what} ${name}`)
}

/** The declarations Tailwind prints for a candidate, sorted: what a classification's `css` must hold. */
export function printedDeclarations(css: string | null): string[] | null {
    if (css === null) return null
    // `@property` registrations and their fallbacks follow the rule; they are no declaration of the class.
    const rule = css.split(/^@(?:property|supports)\b/mu)[0] ?? ''
    return [...rule.matchAll(/^[ \t]*([\w-]+:\s[^{}\n]*;)[ \t]*$/gmu)]
        .map(([, declaration = '']) => declaration)
        .sort()
}

/** Where an answer's CSS is not what Tailwind prints for the same state. */
export function answerFindings(
    answers: readonly TxCandidateClassification[],
    printed: readonly (string | null)[]
): string[] {
    return answers.flatMap((answer, at) => {
        const expected = printedDeclarations(printed[at] ?? null)
        const actual =
            answer.css === null ? null : answer.css.split('\n').sort()
        return JSON.stringify(expected) === JSON.stringify(actual)
            ? []
            : [
                  `${answer.candidate}: ${actual?.join(' ') ?? 'none'}, Tailwind prints ${expected?.join(' ') ?? 'none'}`,
              ]
    })
}
