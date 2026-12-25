/**
 * The resolver child's protocol (architecture §6): JSON-safe, format 1. One batch per analysis wave goes out in one message
 * and comes back in one message, answers in request order.
 */

/**
 * What a specifier names, which picks the resolution rules:
 *
 * - `provider`: the project's own Tailwind packages, from the project root directory (Node `import` conditions);
 * - `source`: an import of a project source file: relative, absolute or a tsconfig `paths` alias, with TX's source
 *   extension rules (`./x.js` reaches `x.ts`), from the importing file;
 * - `package`: a bare package import from a file (`@plugin`, `@config`, a linked TX library), Node `import` conditions;
 * - `stylesheet`: a CSS `@import`, with Tailwind's own CSS rules (`style` condition and main field, `.css`).
 */
export type ResolveKind = 'provider' | 'source' | 'package' | 'stylesheet'

export interface ResolveRequest {
    readonly kind: ResolveKind
    readonly specifier: string
    /** The importing file's absolute path; for `provider`, the project root directory. */
    readonly from: string
}

/** Files whose metadata controls this resolution, including absent candidates. */
export interface ResolutionRead {
    readonly path: string
    readonly kind: 'tsconfig' | 'package-manifest'
    readonly digest: string | null
    /** A stat confirmed the candidate was absent, rather than merely unreadable. */
    readonly missing: boolean
}

export interface ResolvedAnswer {
    readonly metadata: readonly ResolutionRead[]
    readonly status: 'resolved'
    /** The resolved file, symlinks followed to their real path. */
    readonly path: string
    /** The `package.json` of the package that holds the file, when it is in one. */
    readonly packageJsonPath: string | null
}

export interface NotFoundAnswer {
    readonly metadata: readonly ResolutionRead[]
    readonly status: 'not-found'
    /** oxc-resolver's reason, for diagnostics. */
    readonly message: string
}

export type ResolveAnswer = ResolvedAnswer | NotFoundAnswer

export const RESOLVER_PROTOCOL_FORMAT = 1

/** Settings the child is started with: the host's resolution flags, never its environment. */
export interface ChildSettings {
    readonly format: typeof RESOLVER_PROTOCOL_FORMAT
    /** Extra export conditions from the host's own `--conditions` / `-C` flags, in order. */
    readonly conditions: readonly string[]
    /** `--preserve-symlinks` on the host: symlinks keep their path. */
    readonly preserveSymlinks: boolean
}

export interface BatchMessage {
    readonly format: typeof RESOLVER_PROTOCOL_FORMAT
    readonly id: number
    readonly requests: readonly ResolveRequest[]
}

export interface ReadyMessage {
    readonly format: typeof RESOLVER_PROTOCOL_FORMAT
    readonly type: 'ready'
}

/** A batch owns its read records and dependency lists once; an answer references its list by index. */
type AnswerReference =
    | (Omit<ResolvedAnswer, 'metadata'> & { readonly metadata: number })
    | (Omit<NotFoundAnswer, 'metadata'> & { readonly metadata: number })

export interface AnswerMessage {
    readonly format: typeof RESOLVER_PROTOCOL_FORMAT
    readonly type: 'answers'
    readonly id: number
    readonly reads: readonly ResolutionRead[]
    readonly groups: readonly (readonly number[])[]
    readonly answers: readonly AnswerReference[]
}

export type ChildMessage = ReadyMessage | AnswerMessage
