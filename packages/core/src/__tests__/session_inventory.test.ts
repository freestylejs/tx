/**
 * `@tailwind-x/core/session` against V1.0: every public name of V1's session API — each exported
 * function, each contract type, each member of `TxDevelopmentBuildSession` — exists in the facade with V1's shape,
 * checked both ways (a V1 value is a facade one, and the reverse). The approved changes are the expectation where
 * they apply. Every other difference is listed in `DIFFERENCES` with its cause, so a new one fails here.
 *
 * The brands (`TxDigest`, `TxRevision`, `TxFileId`) are compared by declaration, not by assignability: each is
 * `string & { readonly [brand]: true }` over its own `declare const brand: unique symbol`, and TypeScript makes every
 * `unique symbol` declaration a distinct type, so V1's copy and the facade's are never mutually assignable however exactly
 * they match. Their two declaration lines must equal V1's text, and probes in the same program show each is nominal
 * (a string is not one) and distinct from the other two. Every composite row compares over the facade's brands, so a
 * brand cannot differ inside a composite unseen.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import { expect, test } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))

/** V1's public type names: V1 build-session's index, and the spec types its contracts name. */
const TYPES = [
    'TxSourceRange',
    'TxDiagnosticData',
    'TxArbitraryKind',
    'TxCandidateForm',
    'TxCandidateSyntax',
    'TxCandidateValidation',
    'TxCandidateClassification',
    'TxOmittedDeclaration',
    'TxOmissionReason',
    'TxCommittedEntryArtifacts',
    'TxBuildSessionOptions',
    'TxCandidateAnswer',
    'TxCandidateDelta',
    'TxCandidateQuery',
    'TxCandidateResults',
    'TxChangeBatch',
    'TxConfigSource',
    'TxCssOverride',
    'TxCssRoute',
    'TxDevelopmentBuildSession',
    'TxEntryInputGraph',
    'TxEntryOutputDelta',
    'TxEntrySnapshot',
    'TxFileChange',
    'TxFileEvidence',
    'TxFileRecord',
    'TxFileRole',
    'TxGeneratedArtifact',
    'TxGeneratedArtifactKind',
    'TxHostEffects',
    'TxOneShotBuildOptions',
    'TxOutputDelta',
    'TxProjectSnapshot',
    'TxProposal',
    'TxProposalBatch',
    'TxSourceRef',
    'TxStyleEvidenceRow',
    'TxTransformRequest',
    'TxTransformResult',
    'TxTransition',
    'TxWatchContext',
    'TxWatchPlan',
]

const FUNCTIONS = [
    'createDevelopmentBuildSession',
    'buildProjectOnce',
    'cssRoutes',
    'fileEvidence',
    'formatDiagnostics',
]

const MEMBERS = [
    'start',
    'apply',
    'diagnose',
    'reachableCss',
    'rejectedFiles',
    'current',
    'css',
    'transform',
    'evidence',
    'propose',
    'candidates',
    'catalogue',
    'dispose',
]

/** The approved change: the shape the facade declares in place of V1's. */
const APPROVED: Readonly<Record<string, string>> = {
    TxSourceRange: 'V1.SourceRange',
    TxCandidateForm: 'V1.CandidateForm',
    TxCandidateSyntax: 'V1.CandidateSyntax',
    TxCandidateValidation: 'V1.CandidateValidation',
    TxGeneratedArtifactKind: "'type'",
    TxGeneratedArtifact:
        "Omit<V1.TxGeneratedArtifact, 'kind'> & { readonly kind: Next.TxGeneratedArtifactKind }",
    TxEntrySnapshot:
        "Omit<V1.TxEntrySnapshot, 'projection' | 'generated' | 'artifacts'> & { readonly artifacts: Next.TxCommittedEntryArtifacts; readonly generated: readonly Next.TxGeneratedArtifact[] }",
    TxProjectSnapshot:
        "Omit<V1.TxProjectSnapshot, 'entries' | 'projectGenerated' | 'generated'> & { readonly entries: ReadonlyMap<string, Next.TxEntrySnapshot>; readonly projectGenerated: readonly Next.TxGeneratedArtifact[]; readonly generated: readonly Next.TxGeneratedArtifact[] }",
    TxTransition:
        "{ readonly kind: 'unchanged'; readonly snapshot: Next.TxProjectSnapshot } | (Omit<Extract<V1.TxTransition, { readonly kind: 'committed' }>, 'snapshot'> & { readonly snapshot: Next.TxProjectSnapshot })",
    TxDevelopmentBuildSession:
        "Omit<V1.TxDevelopmentBuildSession, 'start' | 'apply' | 'current' | 'diagnose' | 'evidence' | 'propose' | 'candidates'> & { " +
        'start(): Promise<Next.TxTransition>; ' +
        'apply(batch: Next.TxChangeBatch): Promise<Next.TxTransition>; ' +
        'diagnose(): Promise<readonly Next.TxDiagnosticData[]>; ' +
        'current(): Next.TxProjectSnapshot; ' +
        'evidence(file: string): Next.TxFileEvidence | null; ' +
        'propose(batch: Next.TxProposalBatch): Promise<Next.TxProposal>; ' +
        'catalogue(entryId: string): Promise<Next.TxCatalogueAnswer>; ' +
        'candidates<K extends Next.TxCandidateKind>(entryId: string, query: Next.TxCandidateQuery<K>): Promise<Next.TxCandidateAnswer<K>> ' +
        '}',
    'TxDevelopmentBuildSession.start': '() => Promise<Next.TxTransition>',
    'TxDevelopmentBuildSession.apply':
        '(batch: Next.TxChangeBatch) => Promise<Next.TxTransition>',
    'TxDevelopmentBuildSession.current': '() => Next.TxProjectSnapshot',
    'TxDevelopmentBuildSession.candidates':
        '<K extends Next.TxCandidateKind>(entryId: string, query: Next.TxCandidateQuery<K>) => Promise<Next.TxCandidateAnswer<K>>',
    'TxDevelopmentBuildSession.catalogue':
        '(entryId: string) => Promise<Next.TxCatalogueAnswer>',
    'keyof TxDevelopmentBuildSession':
        "keyof V1.TxDevelopmentBuildSession | 'catalogue'",
    createDevelopmentBuildSession:
        '(options: Next.TxBuildSessionOptions) => Next.TxDevelopmentBuildSession',
    buildProjectOnce:
        '(options: Next.TxOneShotBuildOptions) => Promise<Next.TxProjectSnapshot>',
    cssRoutes:
        '(snapshot: Next.TxProjectSnapshot) => readonly Next.TxCssRoute[]',
    fileEvidence:
        '(snapshot: Next.TxProjectSnapshot, rootDirectory: string, file: string) => Next.TxFileEvidence | null',
    TxStyleEvidenceRow:
        "Omit<V1.TxStyleEvidenceRow, 'channel'> & { readonly key: string | null }",
    TxCommittedEntryArtifacts:
        '{ readonly css: string; readonly candidates: readonly string[]; readonly diagnostics: readonly Next.TxDiagnosticData[] }',
    TxCandidateClassification:
        '{ readonly candidate: string; readonly css: string | null; readonly key: string | null; readonly properties: readonly string[]; readonly modifiers: readonly string[]; readonly omitted: readonly Next.TxOmittedDeclaration[] }',
    TxOmittedDeclaration:
        '{ readonly property: string; readonly value: string; readonly important: boolean; readonly reason: Next.TxOmissionReason }',
    TxOmissionReason: "'certified-default' | 'unread-custom-property'",
    TxCandidateResults:
        '{ readonly validate: Next.TxCandidateValidation; readonly classify: Next.TxCandidateClassification; readonly facts: Next.TxCandidateFacts | null; readonly rules: Next.TxCandidateRules | null; readonly order: number | null }',
    TxCandidateQuery:
        '{ readonly kinds: readonly Next.TxCandidateKind[]; readonly candidates: readonly string[] }',
    TxCandidateAnswer:
        '{ readonly revision: Next.TxRevision; readonly resolvedStateDigest: Next.TxDigest; ' +
        'readonly results: Readonly<{ [P in Next.TxCandidateKind]: readonly Next.TxCandidateResults[P][] }> }',
    TxBuildSessionOptions: "Omit<V1.TxBuildSessionOptions, 'scanner'>",
    TxOneShotBuildOptions: "Omit<V1.TxOneShotBuildOptions, 'scanner'>",
    TxDiagnosticData:
        "Omit<V1.TxDiagnosticData, 'code' | 'channel' | 'arbitraryKinds' | 'atomProvenance' | 'modeSlot' | 'cssOwner' | 'tailwindVersionExact' | 'adapterCapabilityDigest' | 'ownershipPath'> & { readonly code: Next.TxDiagnosticData['code']; readonly key?: string }",
}

/**
 * The differences outside the approved changes, each `name direction` with its cause: `v1→next` fails when a V1 value is not a
 * facade one, `next→v1` when a facade value is not a V1 one. None today.
 */
const DIFFERENCES: Readonly<Record<string, string>> = {}

const BRANDS = ['TxDigest', 'TxRevision', 'TxFileId']

/** A brand's two declaration lines in `text`, whitespace-normalised: its `unique symbol` and its type. */
function brandLines(text: string, name: string): string[] {
    const normal = (line: string) => line.replaceAll(/\s+/gu, ' ').trim()
    const type = new RegExp(`^export type ${name} = .*$`, 'mu').exec(text)
    if (type === null) return []
    const brand = /\[(\w+)\]/u.exec(type[0])?.[1]
    const symbol =
        brand === undefined
            ? null
            : new RegExp(`^declare const ${brand}: .*$`, 'mu').exec(text)
    return symbol === null
        ? [normal(type[0])]
        : [normal(symbol[0]), normal(type[0])]
}

/** Each brand against string and the other brands: `ok` when the first is assignable to the second. */
const BRAND_PROBES: readonly (readonly [string, string, 'ok' | 'no'])[] =
    BRANDS.flatMap((name) => [
        [`Next.${name}`, 'string', 'ok'] as const,
        ['string', `Next.${name}`, 'no'] as const,
        ...BRANDS.filter((other) => other !== name).map(
            (other) => [`Next.${name}`, `Next.${other}`, 'no'] as const
        ),
    ])

test('each brand is declared as V1 declares it', () => {
    const next = readFileSync(
        path.join(here, '../../../session/src/api/contracts.ts'),
        'utf8'
    )
    // V1's brand lines.
    const v1 = readFileSync(
        path.join(here, 'support/v1_session_contracts.ts'),
        'utf8'
    )
    for (const name of BRANDS) {
        expect(brandLines(v1, name)).toHaveLength(2)
        expect([name, ...brandLines(next, name)]).toEqual([
            name,
            ...brandLines(v1, name),
        ])
    }
})

function rows(): { label: string; actual: string; expected: string }[] {
    return [
        ...TYPES.map((name) => ({
            label: name,
            actual: `Next.${name}`,
            expected: APPROVED[name] ?? `V1.${name}`,
        })),
        {
            label: 'TxCandidateFacts',
            actual: 'Next.TxCandidateFacts',
            expected:
                '{ readonly candidate: string; readonly key: string; readonly cells: readonly string[]; readonly flags: number }',
        },
        {
            label: 'TxCandidateRules',
            actual: 'Next.TxCandidateRules',
            expected: '{ readonly candidate: string; readonly css: string }',
        },
        {
            label: 'TxCatalogueAnswer',
            actual: 'Next.TxCatalogueAnswer',
            expected:
                '{ readonly revision: Next.TxRevision; readonly resolvedStateDigest: Next.TxDigest; readonly classes: readonly string[]; readonly variants: readonly string[] }',
        },
        ...FUNCTIONS.map((name) => ({
            label: name,
            actual: `typeof Next.${name}`,
            expected: APPROVED[name] ?? `typeof V1.${name}`,
        })),
        ...MEMBERS.map((member) => ({
            label: `TxDevelopmentBuildSession.${member}`,
            actual: `Next.TxDevelopmentBuildSession['${member}']`,
            expected:
                APPROVED[`TxDevelopmentBuildSession.${member}`] ??
                `V1.TxDevelopmentBuildSession['${member}']`,
        })),
        {
            label: 'keyof TxDevelopmentBuildSession',
            actual: 'keyof Next.TxDevelopmentBuildSession',
            expected:
                APPROVED['keyof TxDevelopmentBuildSession'] ??
                'keyof V1.TxDevelopmentBuildSession',
        },
    ]
}

test(
    'every V1 public name exists with V1 shape, except the approved and the listed differences',
    { timeout: 120_000 },
    () => {
        const directory = mkdtempSync(path.join(os.tmpdir(), 'tx-session-v1-'))
        const probe = path.join(directory, 'probe.ts')
        const all = rows()
        writeFileSync(
            probe,
            [
                `import type * as V1 from ${JSON.stringify(path.join(here, 'support/v1_session_contracts.ts'))}`,
                `import type * as Next from ${JSON.stringify(path.join(here, '../session.ts'))}`,
                "type Into<A, B> = [A] extends [B] ? 'ok' : 'no'",
                ...all.flatMap((row, index) => [
                    `export type F${index} = Into<${row.expected}, ${row.actual}>`,
                    `export type B${index} = Into<${row.actual}, ${row.expected}>`,
                ]),
                ...BRAND_PROBES.map(
                    ([from, to], index) =>
                        `export type N${index} = Into<${from}, ${to}>`
                ),
            ].join('\n')
        )
        const program = ts.createProgram([probe], {
            noEmit: true,
            strict: true,
            exactOptionalPropertyTypes: true,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            allowImportingTsExtensions: true,
            customConditions: ['@tailwind-x/source'],
            types: [],
        })
        const errors = ts
            .getPreEmitDiagnostics(program, program.getSourceFile(probe))
            .map((diagnostic) =>
                ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
            )
        expect(errors).toEqual([])
        const checker = program.getTypeChecker()
        const source = program.getSourceFile(probe)!
        const found: string[] = []
        const brands: string[] = []
        for (const statement of source.statements) {
            if (!ts.isTypeAliasDeclaration(statement)) continue
            const name = statement.name.text
            if (name === 'Into') continue
            const type = checker.getTypeAtLocation(statement.name)
            const verdict = type.isStringLiteral() ? type.value : '?'
            expect([name, verdict]).not.toEqual([name, '?'])
            if (name.startsWith('N')) {
                const [from, to] = BRAND_PROBES[Number(name.slice(1))]!
                brands.push(`${from} -> ${to}: ${verdict}`)
                continue
            }
            const label = all[Number(name.slice(1))]!.label
            if (verdict === 'no')
                found.push(
                    `${label} ${name.startsWith('F') ? 'v1→next' : 'next→v1'}`
                )
        }
        expect(found.toSorted()).toEqual(Object.keys(DIFFERENCES).toSorted())
        expect(brands).toEqual(
            BRAND_PROBES.map(([from, to, want]) => `${from} -> ${to}: ${want}`)
        )
    }
)
