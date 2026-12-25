/**
 * The resolver child's program, run with `node --eval` (architecture §6). It reads one JSON batch per line of stdin and writes
 * one JSON message per line of stdout. It is plain JavaScript that is valid as a script and
 * as a module, so a host flag such as `--input-type` never changes what it does, and it reaches Node only through
 * `process.getBuiltinModule`. It loads oxc-resolver from the path TX resolved for it (`argv[1]`), never from the
 * project, and reads its settings from `argv[2]`.
 *
 * One `ResolverFactory` per kind shares one cache. Every batch starts from an empty cache, so a batch answers the file
 * system as it is when the batch arrives; within a batch the cache is shared.
 */
import { RESOLVER_METADATA_PROGRAM } from './metadata_program.ts'

export const RESOLVER_CHILD_PROGRAM = String.raw`
const { createRequire } = process.getBuiltinModule('node:module')
const path = process.getBuiltinModule('node:path')
const oxcResolverPath = process.argv[1]
const settings = JSON.parse(process.argv[2])
const { ResolverFactory } = createRequire(oxcResolverPath)(oxcResolverPath)
const symlinks = !settings.preserveSymlinks
const nodeConditions = [...settings.conditions, 'node', 'import', 'default']
const common = { nodePath: false, symlinks, builtinModules: false }
const packages = {
    ...common,
    conditionNames: nodeConditions,
    mainFields: ['main'],
    extensions: ['.js', '.json', '.node'],
}
// TX's source rules (main module_candidates.ts): the exact file first, then .js → .ts/.tsx/.mts/.cts, then every
// source extension, then index files.
const sourceRules = {
    conditionNames: nodeConditions,
    mainFields: ['main'],
    mainFiles: ['index'],
    extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
    extensionAlias: {
        '.js': ['.js', '.ts', '.tsx', '.mts', '.cts'],
        '.jsx': ['.jsx', '.ts', '.tsx', '.mts', '.cts'],
        '.mjs': ['.mjs', '.mts', '.ts'],
        '.cjs': ['.cjs', '.cts', '.ts'],
    },
}
const base = new ResolverFactory(packages)
const resolvers = {
    provider: base,
    package: base,
    source: base.cloneWithOptions({ ...common, ...sourceRules, tsconfig: 'auto' }),
    stylesheet: base.cloneWithOptions({
        ...common,
        conditionNames: ['style'],
        mainFields: ['style'],
        mainFiles: ['index'],
        extensions: ['.css'],
    }),
}
const withoutTsconfig = base.cloneWithOptions({ ...common, ...sourceRules })
${RESOLVER_METADATA_PROGRAM}
// An embedded file (.vue, .svelte, .astro, .mdx) imports as a TypeScript file beside it would: tsconfig discovery,
// include and references see a .ts name in the same directory, so its paths apply as they do to the project's code.
const SCRIPT = /\.[cm]?[jt]sx?$/
// Without any tsconfig in the importing directory's ancestry, resolution is directory-relative.
// File-specific include and reference selection must still go through automatic tsconfig resolution.
const sourceByDirectory = new Map()
function resolveSource(from, specifier, dir) {
    if (!directoryReads(dir, true).hasConfig) {
        const key = dir + '\u0000' + specifier
        let result = sourceByDirectory.get(key)
        if (result === undefined) {
            result = withoutTsconfig.sync(dir, specifier)
            sourceByDirectory.set(key, result)
        }
        return result
    }
    const result = resolvers.source.resolveFileSync(SCRIPT.test(from) ? from : from + '.ts', specifier)
    // A tsconfig that does not parse gives no aliases, never a failure of the relative imports beside it.
    if (typeof result.path !== 'string' && /tsconfig/i.test(result.error ?? '')) {
        return withoutTsconfig.sync(dir, specifier)
    }
    return result
}
function answer(request) {
    try {
        const resolver = resolvers[request.kind]
        if (!resolver) return { status: 'not-found', message: 'unknown kind ' + request.kind, metadata: groupOf([]) }
        const dir = request.kind === 'provider' ? request.from : path.dirname(request.from)
        const result =
            request.kind === 'source'
                ? resolveSource(request.from, request.specifier, dir)
                : resolver.sync(dir, request.specifier)
        const metadata = resolverMetadata(request, result, dir)
        if (typeof result.path === 'string') {
            return { status: 'resolved', path: result.path, packageJsonPath: result.packageJsonPath ?? null, metadata }
        }
        return { status: 'not-found', message: result.error ?? 'not found', metadata }
    } catch (error) {
        return { status: 'not-found', message: error instanceof Error ? error.message : String(error), metadata: resolverMetadata(request, {}) }
    }
}
function send(message) {
    process.stdout.write(JSON.stringify(message) + '\n')
}
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
    input += chunk
    let newline = input.indexOf('\n')
    while (newline !== -1) {
        const message = JSON.parse(input.slice(0, newline))
        input = input.slice(newline + 1)
        base.clearCache()
        beginMetadata()
        sourceByDirectory.clear()
        const answers = message.requests.map(answer)
        send({ format: 1, type: 'answers', id: message.id, answers, reads: metadataReads, groups: metadataGroups })
        newline = input.indexOf('\n')
    }
})
// The host closed its end, or ended: nothing is left to answer.
process.stdin.on('end', () => process.exit(0))
send({ format: 1, type: 'ready' })
`
