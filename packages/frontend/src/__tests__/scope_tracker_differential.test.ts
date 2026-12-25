/**
 * The `ScopeTracker` (architecture §5) answers the three binding questions exactly as TypeScript 6's binder does,
 * for every identifier of the frontend corpus and every `examples/**` source. The summary line reports the counts.
 */
import type ts from '@typescript/typescript6'
import { expect, test } from 'vitest'
import { forEachChild, isIdentifier, type AstNode } from '../ast.ts'
import {
    OxcSourceParser,
    ScopeTracker,
    SourceText,
    type LexicalSymbol,
    type ParsedModule,
} from '../index.ts'
import { corpusSources, type CorpusSource } from './support/corpus.ts'
import {
    typeScriptAnswers,
    typeScriptGrammarErrors,
    type OracleIdentifier,
    type OracleResult,
} from './support/ts_oracle.ts'

interface Divergence {
    readonly source: string
    readonly at: string
    readonly name: string
    readonly check: string
    readonly role: string
    readonly typescript: string
    readonly tracker: string
    readonly context: string
}

const stats = {
    files: 0,
    snippets: 0,
    compared: 0,
    bothFailed: 0,
    oxcOnlyFailed: [] as string[],
    /** oxc-only failures where TypeScript has no grammar error either: a real parser disagreement. */
    oxcOnlyFailedWithoutTypeScriptGrammarError: [] as string[],
    typeScriptOnlyFailed: [] as string[],
    identifiers: 0,
    lexical: 0,
    bindings: 0,
    references: 0,
    nonLexical: 0,
    nonLexicalWithTypeScriptSymbol: 0,
    intrinsic: 0,
    moduleBindings: 0,
    unmatchedTypeScript: [] as string[],
    unmatchedTracker: [] as string[],
    unvisitedNodes: [] as string[],
}
const divergences: Divergence[] = []
/**
 * Divergences with a named reason, kept out of `divergences`. The only kind: the `global` keyword of
 * `declare global { … }`. Main's rule adds every `ModuleDeclaration` whose name is an identifier to the module symbols,
 * so TypeScript answers that keyword with the augmentation's symbol (`__global`); it is no binding, nothing can
 * reference it, and the tracker answers it as a name.
 */
const explained: Divergence[] = []
const isGlobalAugmentationName = (divergence: Divergence) =>
    divergence.name === 'global' &&
    divergence.typescript.startsWith('__global@') &&
    divergence.typescript.endsWith('parent=ModuleDeclaration')

function describeTs(identifier: OracleIdentifier): string {
    const symbol = identifier.symbol
    const declaration = symbol?.declarations?.[0]
    return `${symbol ? `${symbol.name}@${declaration?.pos ?? '-'}` : 'none'} has=${identifier.hasBinding} module=${identifier.isModuleBinding} parent=${identifier.parentKind}`
}

function describeTracker(tracker: ScopeTracker, start: number): string {
    const occurrence = tracker.occurrenceAt(start)
    if (!occurrence) return 'none'
    const symbol = occurrence.symbol
    return `${symbol ? `${symbol.name}@${symbol.declarations[0]?.start}` : 'none'} has=${tracker.hasBinding(occurrence.node)} module=${tracker.isModuleBinding(occurrence.node)}`
}

function parseBoth(
    source: CorpusSource
):
    | { parsed: ParsedModule; oracle: OracleResult; fileName: string }
    | undefined {
    const names =
        source.kind === 'snippet'
            ? [source.fileName, source.fileName.replace(/x$/u, '')]
            : [source.fileName]
    const attempts = names.map((fileName) => ({
        fileName,
        parsed: new OxcSourceParser().parse(
            fileName,
            new SourceText(source.text)
        ),
        oracle: typeScriptAnswers(fileName, source.text),
    }))
    const good = attempts.find(
        (attempt) =>
            attempt.parsed.ok && attempt.oracle.syntaxErrors.length === 0
    )
    if (good && good.parsed.ok)
        return {
            parsed: good.parsed,
            oracle: good.oracle,
            fileName: good.fileName,
        }
    const first = attempts[0]!
    if (
        attempts.every(
            (attempt) =>
                !attempt.parsed.ok && attempt.oracle.syntaxErrors.length > 0
        )
    )
        stats.bothFailed += 1
    else if (
        attempts.some(
            (attempt) =>
                !attempt.parsed.ok && attempt.oracle.syntaxErrors.length === 0
        )
    ) {
        const issue = first.parsed.ok
            ? ''
            : first.parsed.issues.map((item) => item.message).join('; ')
        const grammar = typeScriptGrammarErrors(first.fileName, source.text)
        stats.oxcOnlyFailed.push(
            `${source.label}: oxc ${issue} | TypeScript at check time: ${grammar.join(', ')}`
        )
        if (grammar.length === 0)
            stats.oxcOnlyFailedWithoutTypeScriptGrammarError.push(source.label)
    } else
        stats.typeScriptOnlyFailed.push(
            `${source.label}: ${first.oracle.syntaxErrors.join('; ')}`
        )
    return undefined
}

function compare(source: CorpusSource): void {
    const both = parseBoth(source)
    if (!both) return
    stats.compared += 1
    const { parsed, oracle } = both
    const text = source.text
    const tracker = ScopeTracker.of(parsed.program, text)
    const line = (start: number) => {
        const position = parsed.source.position(start)
        return `${position.line}:${position.column}`
    }
    const context = (start: number) =>
        text.slice(Math.max(0, start - 30), start + 30).replace(/\s+/gu, ' ')
    const diverge = (
        identifier: OracleIdentifier,
        check: string,
        role: string
    ) => {
        const divergence: Divergence = {
            source: source.label,
            at: line(identifier.start),
            name: identifier.name,
            check,
            role,
            typescript: describeTs(identifier),
            tracker: describeTracker(tracker, identifier.start),
            context: context(identifier.start),
        }
        ;(isGlobalAugmentationName(divergence) ? explained : divergences).push(
            divergence
        )
    }

    const toTracker = new Map<ts.Symbol, LexicalSymbol>()
    const toTypeScript = new Map<LexicalSymbol, ts.Symbol>()
    const seen = new Set<number>()
    for (const identifier of oracle.identifiers) {
        stats.identifiers += 1
        seen.add(identifier.start)
        const occurrence = tracker.occurrenceAt(identifier.start)
        if (!occurrence || occurrence.name !== identifier.name) {
            stats.unmatchedTypeScript.push(
                `${source.label} ${line(identifier.start)} ${identifier.name} (${identifier.parentKind})`
            )
            continue
        }
        const trackerModule = tracker.isModuleBinding(occurrence.node)
        if (trackerModule !== identifier.isModuleBinding)
            diverge(identifier, 'isModuleBinding', occurrence.role)
        if (occurrence.role === 'non-lexical') {
            stats.nonLexical += 1
            if (identifier.hasBinding) stats.nonLexicalWithTypeScriptSymbol += 1
            continue
        }
        stats.lexical += 1
        if (occurrence.role === 'binding') stats.bindings += 1
        else stats.references += 1
        if (trackerModule) stats.moduleBindings += 1
        const trackerSymbol = occurrence.symbol
        if (tracker.hasBinding(occurrence.node) !== identifier.hasBinding) {
            diverge(identifier, 'hasBinding', occurrence.role)
            continue
        }
        if (identifier.symbol && !identifier.hasBinding) {
            // An intrinsic symbol without declarations (`undefined`, `arguments`, `globalThis`): unbound for TX too.
            stats.intrinsic += 1
            if (trackerSymbol)
                diverge(identifier, 'symbolOf (intrinsic)', occurrence.role)
            continue
        }
        if (!identifier.symbol || !trackerSymbol) {
            if (identifier.symbol !== undefined || trackerSymbol !== undefined)
                diverge(identifier, 'symbolOf', occurrence.role)
            continue
        }
        const mapped = toTracker.get(identifier.symbol)
        const back = toTypeScript.get(trackerSymbol)
        if (
            (mapped && mapped !== trackerSymbol) ||
            (back && back !== identifier.symbol)
        ) {
            diverge(identifier, 'symbolOf identity', occurrence.role)
            continue
        }
        toTracker.set(identifier.symbol, trackerSymbol)
        toTypeScript.set(trackerSymbol, identifier.symbol)
    }
    for (const occurrence of tracker.occurrences()) {
        if (!seen.has(occurrence.start) && occurrence.role !== 'non-lexical') {
            stats.unmatchedTracker.push(
                `${source.label} ${line(occurrence.start)} ${occurrence.name} (${occurrence.role})`
            )
        }
    }
    const visit = (node: AstNode): void => {
        if (isIdentifier(node) && !tracker.occurrenceOf(node)) {
            stats.unvisitedNodes.push(
                `${source.label} ${line(node.start)} ${node.name}`
            )
        }
        forEachChild(node, visit)
    }
    visit(parsed.program)
}

test('ScopeTracker equals the TypeScript 6 binder on every identifier of the corpus', () => {
    const sources = corpusSources()
    for (const source of sources) {
        if (source.kind === 'file') stats.files += 1
        else stats.snippets += 1
        compare(source)
    }
    const summary = {
        ...stats,
        oxcOnlyFailed: stats.oxcOnlyFailed.length,
        typeScriptOnlyFailed: stats.typeScriptOnlyFailed.length,
        unmatchedTypeScript: stats.unmatchedTypeScript.length,
        unmatchedTracker: stats.unmatchedTracker.length,
        unvisitedNodes: stats.unvisitedNodes.length,
        oxcOnlyFailedWithoutTypeScriptGrammarError:
            stats.oxcOnlyFailedWithoutTypeScriptGrammarError.length,
        explainedDivergences: explained.length,
        divergences: divergences.length,
    }
    process.stdout.write(`b summary ${JSON.stringify(summary)}\n`)
    process.stdout.write(
        `b details ${JSON.stringify(
            {
                oxcOnlyFailed: stats.oxcOnlyFailed,
                explained,
                typeScriptOnlyFailed: stats.typeScriptOnlyFailed,
                unmatchedTypeScript: stats.unmatchedTypeScript.slice(0, 40),
                unmatchedTracker: stats.unmatchedTracker.slice(0, 40),
                unvisitedNodes: stats.unvisitedNodes.slice(0, 40),
                divergences: divergences.slice(0, 80),
            },
            null,
            1
        )}\n`
    )
    expect(stats.files).toBe(122)
    expect(stats.unvisitedNodes).toEqual([])
    expect(stats.typeScriptOnlyFailed).toEqual([])
    expect(stats.oxcOnlyFailedWithoutTypeScriptGrammarError).toEqual([])
    expect(explained.every(isGlobalAugmentationName)).toBe(true)
    expect(stats.unmatchedTypeScript).toEqual([])
    expect(stats.unmatchedTracker).toEqual([])
    expect(divergences).toEqual([])
}, 120_000)
