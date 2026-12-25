/**
 * `@tailwind-x/core/internal` (docs/reference/public-api.md §11.5): the types behind the public ones. The files
 * `tx prepare` writes name them and fill in `Project` and `ProjectEntries`, and TypeScript names them in the
 * declarations of a library that exports TX styles. Application and library sources never import this module.
 */
export type {
    __tx_types_missing__run_tx_prepare__,
    DefaultTxSchema,
    Project,
    ProjectEntries,
    ProjectEntry,
    ProjectSchema,
    TxEntrySlot,
    TxSchema,
} from './types/project.ts'
export type {
    NormalizeStyleContractPolicy,
    ProjectStyleNode,
    StaticNonEmptyLiteral,
} from './types/styles.ts'
export type {
    TxPackageTokenShapes,
    TxTokenSlot,
    TxTokenTree,
} from './types/values.ts'
