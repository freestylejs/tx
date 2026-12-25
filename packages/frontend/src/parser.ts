/**
 * Parsing one source file into an ESTree program (architecture §5: oxc-parser). Parsing is fail-closed: any error the
 * parser reports, syntactic or semantic (a redeclared binding, a `const` without an initializer), gives a
 * {@link ParseFailure} and no program, so nothing downstream ever evaluates a partial tree.
 */
import {
    parseSync,
    rawTransferSupported,
    type Comment,
    type OxcError,
    type ParserOptions,
    type Program,
} from 'oxc-parser'
import type { SourceRange, SourceText } from './source_text.ts'

export type SourceLanguage = 'js' | 'jsx' | 'ts' | 'tsx' | 'dts'

/** The language of a file name, or `undefined` for a file the frontend does not parse. */
export function sourceLanguage(fileName: string): SourceLanguage | undefined {
    if (/\.d\.[cm]?ts$/u.test(fileName)) return 'dts'
    const extension = /\.([cm]?[jt]sx?)$/u.exec(fileName)?.[1]
    switch (extension) {
        case 'ts':
        case 'mts':
        case 'cts':
            return 'ts'
        case 'tsx':
            return 'tsx'
        case 'js':
        case 'mjs':
        case 'cjs':
            return 'js'
        case 'jsx':
            return 'jsx'
        default:
            return undefined
    }
}

/** One error of a failed parse, with the range of its first label when the parser gives one. */
export interface SyntaxIssue {
    readonly message: string
    readonly range: SourceRange | undefined
}

/** A parsed module: the program and its comments, over the source it was parsed from. */
export interface ParsedModule {
    readonly ok: true
    readonly fileName: string
    readonly language: SourceLanguage
    readonly source: SourceText
    readonly program: Program
    readonly comments: readonly Comment[]
}

export interface ParseFailure {
    readonly ok: false
    readonly fileName: string
    readonly source: SourceText
    readonly issues: readonly SyntaxIssue[]
}

export type ParseOutcome = ParsedModule | ParseFailure

/** The parser port: one file in, a whole program or a failure out. */
export interface SourceParser {
    parse(fileName: string, source: SourceText): ParseOutcome
}

export interface OxcSourceParserOptions {
    /**
     * Deserialize the AST from oxc's arena buffer instead of JSON: the same plain ESTree objects, built faster. Only on
     * 64-bit Node 22+ (not Bun); where it is unsupported the parser uses JSON. Default: on where supported.
     */
    readonly rawTransfer?: boolean
}

/** oxc-parser's options plus the raw-transfer switch its declarations do not list. */
type OxcOptions = ParserOptions & { readonly experimentalRawTransfer?: boolean }

/** {@link SourceParser} on oxc-parser, with semantic errors on and parentheses folded away (plain ESTree). */
export class OxcSourceParser implements SourceParser {
    readonly #rawTransfer: boolean

    constructor(options: OxcSourceParserOptions = {}) {
        this.#rawTransfer =
            (options.rawTransfer ?? true) && rawTransferSupported()
    }

    /** Whether this parser deserializes through raw transfer. */
    get rawTransfer(): boolean {
        return this.#rawTransfer
    }

    parse(fileName: string, source: SourceText): ParseOutcome {
        const language = sourceLanguage(fileName)
        if (language === undefined) {
            return {
                ok: false,
                fileName,
                source,
                issues: [
                    {
                        message: `No parser for the file name ${fileName}`,
                        range: undefined,
                    },
                ],
            }
        }
        const options: OxcOptions = {
            lang: language,
            sourceType: /\.c[jt]s$/u.test(fileName) ? 'commonjs' : 'module',
            astType: language === 'js' || language === 'jsx' ? 'js' : 'ts',
            preserveParens: false,
            showSemanticErrors: true,
            experimentalRawTransfer: this.#rawTransfer,
        }
        const result = parseSync(fileName, source.text, options)
        const errors = result.errors
        if (errors.length > 0) {
            return {
                ok: false,
                fileName,
                source,
                issues: errors.map((error) => issueOf(source, error)),
            }
        }
        return {
            ok: true,
            fileName,
            language,
            source,
            program: result.program,
            comments: result.comments,
        }
    }
}

function issueOf(source: SourceText, error: OxcError): SyntaxIssue {
    const label = error.labels[0]
    let range: SourceRange | undefined
    if (label) {
        const start = Math.min(label.start, source.length)
        range = source.range(
            start,
            Math.max(start, Math.min(label.end, source.length))
        )
    }
    return { message: error.message, range }
}
