export { defaultChildEntry } from './child_entry.ts'
export { StylesheetResolver } from './child/stylesheets.ts'
export {
    classSelector,
    cssEscape,
    flattenClassAst,
} from './evidence/class_ast.ts'
export { cssClassFacts } from './evidence/facts.ts'
export {
    CatalogueCompiler,
    type CatalogueCompilerOptions,
    type CompileStats,
    compileClasses,
} from './evidence/catalogue.ts'
export { ClassOrder } from './evidence/class_order.ts'
export {
    type Extraction,
    extractEvidence,
    IncompleteEvidenceError,
} from './evidence/extract.ts'
export { outlineOf } from './evidence/outline.ts'
export {
    ChildTailwindHost,
    type ChildTailwindHostOptions,
    DEFAULT_HOST_DEADLINES,
    type HostDeadlines,
} from './host/child_host.ts'
export * from './host/errors.ts'
export {
    type HostClock,
    type HostProcess,
    type HostSpawner,
    NodeHostSpawner,
    systemClock,
} from './host/process.ts'
export { FileReadSetCheck, type ReadSetCheck } from './host/read_set_check.ts'
