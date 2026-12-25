// A test-only webpack loader: Node's own type stripping, so a webpack fixture can hold TypeScript modules (the residual
// TX serves for a `.ts` module is TypeScript, as its source is).
import { stripTypeScriptTypes } from 'node:module'

export default function stripTypes(code) {
    return stripTypeScriptTypes(code, { mode: 'strip' })
}
