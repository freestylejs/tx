export { StylesheetResolver } from '@tailwind-x/tailwind'
export {
    type CommitFaults,
    type CommitPhase,
    type CommitResult,
    OutputTransaction,
} from './commit/output_transaction.ts'
export { DEFAULT_CONFIG_FILE, ProjectConfig } from './config/project_config.ts'
export { FactTable } from './knowledge/fact_table.ts'
export { StateView } from './knowledge/state_view.ts'
export {
    EntryPipeline,
    type EntryRevision,
    type EntrySpec,
} from './pipeline/entry_pipeline.ts'
export {
    type ExportMap,
    type ImportedNames,
    PackageExportMap,
} from './packages/export_map.ts'
export { type LinkedTarget, LinkedWriter } from './packages/linked_writer.ts'
export {
    type EntryPackageUse,
    EntryPackages,
} from './packages/entry_packages.ts'
export {
    isPathSpecifier,
    type LocatedPackage,
    PackageLocator,
} from './packages/package_locator.ts'
export { PackageSet } from './packages/package_set.ts'
export {
    DEFAULT_PACKAGE_TRUST,
    PackageTrust,
} from './packages/package_trust.ts'
export {
    type Enqueue,
    type PackageIdentity,
    type PackageModuleSource,
    type PackageSource,
    PackageSources,
} from './packages/package_source.ts'
export { ModuleGraph } from './pipeline/module_graph.ts'
export { StageClock, type StageTiming } from './pipeline/stage_clock.ts'
export { isModuleFile, SourceFiles } from './project/source_files.ts'
export * from './resolver/index.ts'
export {
    type FileChange,
    type PreparedTypes,
    type Revision,
    Session,
    type SessionOptions,
} from './session.ts'
export { codeVersionOf } from './store/code_version.ts'
export {
    FileKnowledgeStore,
    type KnowledgeStore,
    STORE_DIRECTORY,
    STORE_LIMIT_BYTES,
    type StoreMode,
} from './store/knowledge_store.ts'
export {
    type CatalogueSource,
    type ProbeAnswers,
    type ProbeAsker,
    TypesCatalogueRecord,
} from './types/catalogue_cache.ts'
export { GeneratedRoot } from './types/generated_root.ts'
export { type EnvInclusion, TsconfigEditor } from './types/tsconfig_edit.ts'
export { TsconfigInclusion } from './types/tsconfig_inclusion.ts'
export { type TypesResult, TypesStage } from './types/types_stage.ts'
export type * from './api/contracts.ts'
export { createDevelopmentBuildSession } from './api/development_session.ts'
export { fileEvidence } from './api/evidence.ts'
export { formatDiagnostics } from './api/format_diagnostics.ts'
export { buildProjectOnce } from './api/one_shot.ts'
export { cssRoutes, watchPlanOf } from './api/snapshot.ts'
export { InputMatcher } from './project/input_context.ts'
export type {
    ClassExplanation,
    ClassOrigin,
    ExplainReason,
} from './queries/class_explain.ts'
export type {
    HostSupport,
    ProjectEnvironment,
} from './queries/project_environment.ts'
export {
    type InspectedRow,
    Inspection,
    type StyleInspection,
    type ThemeInspection,
    type TokenInspection,
} from './queries/inspection.ts'
