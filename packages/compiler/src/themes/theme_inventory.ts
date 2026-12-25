/**
 * What `tx inspect-theme` shows of an entry's Theme Families: each family the theme pass resolved, local
 * or a linked package's rebound one, with every token's light and dark value as the projection writes them. A plain
 * view, computed from the families the pass already holds; nothing is resolved twice.
 */
import { compareUtf8, type ThemeMode } from '@tailwind-x/model'
import type { Family } from './family_projection.ts'
import { declarationId } from './names.ts'

/** One token of a family: its value in light and in dark (equal for a shared value). */
export interface ThemeTokenValue {
    /** `<group>.<path>` as written (`color.palette.brand.500`). */
    readonly token: string
    /** The theme variable Tailwind knows it by (`--color-palette-brand-500`). */
    readonly variable: string
    readonly light: string
    readonly dark: string
}

export interface ThemeFamilyView {
    /** `<module relative to the root>#<const name>`, or the rebound id of a package family. */
    readonly id: string
    /** The `const` the family initializes, `null` when it initializes none. */
    readonly name: string | null
    /** Its Token Contract's id. */
    readonly contract: string
    /** Whether it is the entry's elected root family. */
    readonly root: boolean
    readonly defaultMode: ThemeMode
    /** By token, UTF-8 order. */
    readonly values: readonly ThemeTokenValue[]
}

/** The views of `families`, in their order; `root` is the family the election chose, `null` when none. */
export function themeInventory(
    projectRoot: string,
    families: readonly Family[],
    root: Family | null
): ThemeFamilyView[] {
    return families.map((family) => ({
        id: declarationId(
            projectRoot,
            family.module,
            family.call.declaration,
            family.call.id
        ),
        name: family.call.declaration,
        contract: family.contract.id,
        root: family === root,
        defaultMode: family.mode,
        values: [...family.assignments]
            .map(([variable, assignment]) => {
                const [light, dark = light] = assignment.values
                return {
                    token: [
                        assignment.leaf.group,
                        ...assignment.leaf.path,
                    ].join('.'),
                    variable,
                    light: light.css,
                    dark: dark.css,
                }
            })
            .sort((left, right) => compareUtf8(left.token, right.token)),
    }))
}
