/** Every form's compiler ⇔ types case table, by name. */
import type { FormCases } from './cases.ts'
import { CLASS_FORMS } from './classes.ts'
import { CONDITION_FORMS } from './conditions.ts'
import { CONTRACT_FORMS } from './contracts.ts'
import { RECIPE_FORMS } from './recipes.ts'
import { SPREAD_FORMS } from './spreads.ts'
import { TOKEN_FORMS } from './tokens.ts'
import { VARIABLE_FORMS } from './variables.ts'

export {
    type FormCases,
    formFiles,
    type Rejection,
    reportedColumn,
    reportedLine,
} from './cases.ts'

export const FORMS: Readonly<Record<string, FormCases>> = {
    spreads: SPREAD_FORMS,
    conditions: CONDITION_FORMS,
    variables: VARIABLE_FORMS,
    recipes: RECIPE_FORMS,
    contracts: CONTRACT_FORMS,
    classes: CLASS_FORMS,
    tokens: TOKEN_FORMS,
}
