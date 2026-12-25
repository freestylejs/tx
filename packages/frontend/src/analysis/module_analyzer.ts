/**
 * `analyzeModule`: one source file's text in, its `ModuleAnalysis` out. Parse each executable script and bind its
 * lexical scope at file coordinates. The result is memoized per (file, content digest).
 */
import { sha256 } from '@tailwind-x/model'
import type { AstNode } from '../ast.ts'
import { EmbeddedFile } from '../embedded/embedded_file.ts'
import { OxcSourceParser, type SourceParser } from '../parser.ts'
import { Projection } from '../projection.ts'
import { ScopeTracker } from '../scope/scope_tracker.ts'
import { SourceText } from '../source_text.ts'
import { CallReader } from './call_reader.ts'
import { ContractScanner } from './contract_scanner.ts'
import { AnalysisDiagnostics } from './diagnostics.ts'
import { FacadeScanner } from './facade.ts'
import { parseFileProgram } from './file_program.ts'
import { InPlaceLiterals } from './in_place_literals.ts'
import type { ModuleAnalysis } from './module_analysis.ts'
import { ModuleRecordsReader } from './module_records.ts'
import { RecipeReader } from './recipe_reader.ts'
import { StyleReader } from './style_reader.ts'
import { ThemeReader } from './theme_reader.ts'
import { TokenReader } from './token_reader.ts'
import { RawFlow } from './raw_flow.ts'
import { ParentIndex, unite } from './syntax.ts'
import { ValueReader } from './value_reader.ts'

const RAW_PACKAGES =
    /^(?:clsx|classnames|class-variance-authority|tailwind-merge)(?:\/|$)/u
const RAW_SINK_HINT = /class|clsx|cva|\bcx\b|twMerge|`|\\[ux]/u

export interface ModuleAnalyzerOptions {
    /** The parser; default oxc. */
    readonly parser?: SourceParser
    /** How many analyses the memo keeps; the least recently used goes first. Default 2048. */
    readonly capacity?: number
}

export interface AnalyzeModuleOptions {
    /** The file's name: its extension picks the language, and diagnostics name it. */
    readonly fileName: string
}

/** Analyzes source files, keeping the latest analyses by (file, content digest). */
export class ModuleAnalyzer {
    readonly #parser: SourceParser
    readonly #capacity: number
    readonly #memo = new Map<string, ModuleAnalysis>()

    constructor(options: ModuleAnalyzerOptions = {}) {
        this.#parser = options.parser ?? new OxcSourceParser()
        this.#capacity = Math.max(0, options.capacity ?? 2048)
    }

    analyze(fileName: string, text: string): ModuleAnalysis {
        const digest = sha256(text)
        const key = `${fileName}\n${digest}`
        const known = this.#memo.get(key)
        if (known) {
            this.#memo.delete(key)
            this.#memo.set(key, known)
            return known
        }
        const analysis = this.#analyze(fileName, text, digest)
        if (this.#capacity > 0) {
            if (this.#memo.size >= this.#capacity)
                this.#memo.delete(this.#memo.keys().next().value!)
            this.#memo.set(key, analysis)
        }
        return analysis
    }

    #analyze(fileName: string, text: string, digest: string): ModuleAnalysis {
        const embedded = EmbeddedFile.of(fileName, text)
        const source = new SourceText(text)
        const diagnostics = new AnalysisDiagnostics(fileName, source)
        embedded?.reportIssues(diagnostics)
        const parsed = parseFileProgram(
            this.#parser,
            fileName,
            source,
            embedded
        )
        if (!parsed.ok) {
            for (const issue of parsed.issues) {
                const range = issue.range
                    ? ([issue.range.start, issue.range.end] as const)
                    : ([0, 0] as const)
                diagnostics.report(
                    'TX1504',
                    range,
                    `Syntax error: ${issue.message}`
                )
            }
            return empty(digest, text, diagnostics)
        }
        const program = parsed.program
        const tracker = ScopeTracker.of(
            program,
            text,
            parsed.instanceStatements
        )
        const parents = new ParentIndex(program)
        const facade = new FacadeScanner(tracker, parents, diagnostics).scan(
            program
        )
        const records = new ModuleRecordsReader(tracker, diagnostics).read(
            program,
            parents,
            parsed.instanceStatements
        )
        const contracts =
            facade.specifier === null && records.imports.length === 0
                ? { calls: [], uses: [] }
                : new ContractScanner(tracker, parents, facade, records).scan(
                      program
                  )
        const callReader = new CallReader(
            tracker,
            parents,
            facade,
            contracts,
            diagnostics
        )
        const placed = callReader.place()
        // The parts the readers read (`tx.css.raw()`, `tx.member()`, `tx.token()`, theme helpers); any other one is misplaced.
        const consumed = new Set<AstNode>()
        const literals = new InPlaceLiterals({
            source,
            comments: parsed.comments,
        })
        const values: ValueReader = new ValueReader(
            program,
            tracker,
            records,
            facade,
            new Map(placed.map((call, id) => [call.site.call, id])),
            parents
        )
        const calls = callReader.read(
            placed,
            new StyleReader(facade, diagnostics, values, consumed, literals),
            values,
            new RecipeReader(values, diagnostics),
            (call) => {
                // Held back: the receiver may be no contract, and then the call is not TX's.
                const held = new AnalysisDiagnostics(fileName, source)
                const style = new StyleReader(
                    facade,
                    held,
                    values,
                    consumed,
                    literals
                ).style(call) ?? {
                    kind: 'style',
                    entries: [],
                    range: [call.start, call.end],
                }
                return { style, problems: held.problems() }
            },
            {
                tokens: new TokenReader(facade, diagnostics, consumed),
                themes: new ThemeReader(
                    tracker,
                    parents,
                    values,
                    facade,
                    diagnostics,
                    consumed
                ),
            }
        )
        const bindings = values.bindings()
        callReader.reportStrayItems(consumed)
        embedded?.reportUses(diagnostics, tracker.visibleScope, facade)
        const owned = unite(facade.ownedCalls)
        const mayHaveRawUse =
            (facade.specifier !== null || records.imports.length > 0) &&
            (RAW_SINK_HINT.test(text) ||
                records.imports.some((entry) =>
                    RAW_PACKAGES.test(entry.specifier)
                ))
        return {
            format: 1,
            source: digest,
            facade:
                facade.specifier === null
                    ? null
                    : {
                          specifier: facade.specifier,
                          locals: facade.locals,
                          ranges: facade.imports,
                          references: facade.references,
                      },
            imports: records.imports,
            opaqueImports: records.opaqueImports,
            bindings,
            exports: records.exports,
            calls,
            owned,
            projection:
                owned.length === 0
                    ? text
                    : Projection.of(
                          source,
                          owned.map(([start, end]) => ({ start, end }))
                      ).text,
            diagnostics: diagnostics.list(),
            rawUses: mayHaveRawUse
                ? new RawFlow({
                      program,
                      tracker,
                      parents,
                      facade,
                      records,
                      values,
                  }).uses()
                : [],
            contractUses: callReader.contractUses(values),
        }
    }
}

function empty(
    digest: string,
    text: string,
    diagnostics: AnalysisDiagnostics
): ModuleAnalysis {
    return {
        format: 1,
        source: digest,
        facade: null,
        imports: [],
        opaqueImports: false,
        bindings: [],
        exports: [],
        calls: [],
        owned: [],
        projection: text,
        diagnostics: diagnostics.list(),
        rawUses: [],
        contractUses: [],
    }
}

let shared: ModuleAnalyzer | undefined

/** The analysis of one file, through a shared {@link ModuleAnalyzer}. */
export function analyzeModule(
    text: string,
    options: AnalyzeModuleOptions
): ModuleAnalysis {
    shared ??= new ModuleAnalyzer()
    return shared.analyze(options.fileName, text)
}
