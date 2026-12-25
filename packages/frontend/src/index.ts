export * from './analysis/index.ts'
export * from './embedded/index.ts'
export type { AstNode, IdentifierNode } from './ast.ts'
export {
    OxcSourceParser,
    sourceLanguage,
    type OxcSourceParserOptions,
    type ParsedModule,
    type ParseFailure,
    type ParseOutcome,
    type SourceLanguage,
    type SourceParser,
    type SyntaxIssue,
} from './parser.ts'
export {
    Projection,
    ProjectionError,
    type OwnedRange,
    type ProjectionErrorReason,
} from './projection.ts'
export type { IdentifierOccurrence, OccurrenceRole } from './scope/binder.ts'
export {
    ANY_MEANING,
    Meaning,
    type LexicalSymbol,
    type MeaningMask,
    type Scope,
    type ScopeKind,
} from './scope/scope.ts'
export { ScopeTracker, type BindingResolver } from './scope/scope_tracker.ts'
export {
    SourceText,
    SourceTextError,
    type SourcePosition,
    type SourceRange,
    type SourceTextErrorReason,
} from './source_text.ts'
