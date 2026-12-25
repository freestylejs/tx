/**
 * The outline of a loaded state (architecture §4.3): everything Level 2 prediction reads, without compiling or parsing a
 * class, so an outline never spoils a later capture of a class's compile.
 */
import type { StateOutline, TailwindPackageRecord } from '@tailwind-x/model'
import type { TwDesignSystem } from '../child/design_system.ts'
import type { ClassList } from './class_universe.ts'
import {
    isPredictable,
    namespacesOf,
    themeOf,
    utilitiesOf,
} from './state_records.ts'

/** The state-wide fields of the outline and the evidence, in the records' field order. */
export function stateFieldsOf(
    ds: TwDesignSystem,
    tailwind: TailwindPackageRecord
) {
    const predictable = isPredictable(ds)
    return {
        tailwind,
        prefix: ds.theme.prefix ?? null,
        important: ds.important === true,
        predictable,
        theme: themeOf(ds),
        namespaces: namespacesOf(ds),
        utilities: predictable ? utilitiesOf(ds) : [],
    }
}

/** The outline of `ds` with the state's proposals (`ClassUniverse`). */
export function outlineOf(
    ds: TwDesignSystem,
    tailwind: TailwindPackageRecord,
    classList: ClassList
): StateOutline {
    return {
        ...stateFieldsOf(ds, tailwind),
        classes: classList.map(([name]) => name),
    }
}
