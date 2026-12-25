/**
 * The resolver binding returns its resolved package manifest but does not expose a filesystem callback.
 * Track the metadata consulted by automatic tsconfig discovery and package resolution alongside each answer.
 * Cache probes within a batch, just as the underlying resolver caches metadata.
 */
export const RESOLVER_METADATA_PROGRAM = String.raw`
const fs = process.getBuiltinModule('node:fs')
const { createHash } = process.getBuiltinModule('node:crypto')
const metadataCache = new Map()
const metadataReads = []
const metadataGroups = []
const groupIds = new Map()
const directoryCache = new Map()
const packageCache = new Map()
function beginMetadata() {
    metadataCache.clear()
    metadataReads.length = 0
    metadataGroups.length = 0
    groupIds.clear()
    directoryCache.clear()
    packageCache.clear()
}
const metadataResolver = base.cloneWithOptions({
    ...common, mainFields: ['tsconfig', 'main'], extensions: ['.json'],
    conditionNames: nodeConditions,
})
function readMetadata(file, kind, reads) {
    file = path.resolve(file)
    let cached = metadataCache.get(file)
    if (cached === undefined) {
        let text = null
        let missing = false
        try { missing = fs.statSync(file, { throwIfNoEntry: false }) === undefined } catch {}
        if (!missing) {
            try { text = fs.readFileSync(file, 'utf8') } catch {}
        }
        cached = { index: metadataReads.length, text }
        metadataReads.push({ path: file, kind, missing, digest: text === null ? null : createHash('sha256').update(text).digest('hex') })
        metadataCache.set(file, cached)
    }
    reads.add(cached.index)
    return cached.text
}
function jsonc(text) {
    // Preserve quoted strings while removing comments and trailing commas.
    const cleaned = text.replace(/("(?:\\.|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, (match, quoted) => quoted ?? '')
    return JSON.parse(cleaned.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (match, quoted) => quoted ?? ''))
}
function ancestors(dir) {
    const directories = []
    for (;;) {
        directories.push(dir)
        const parent = path.dirname(dir)
        if (parent === dir) return directories
        dir = parent
    }
}
function barePackage(specifier) {
    if (specifier.startsWith('.') || specifier.startsWith('#') || path.isAbsolute(specifier)) return null
    const parts = specifier.split('/')
    return parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
}
function packageReads(dir, name) {
    if (!name) return []
    const key = dir + '\u0000' + name
    let cached = packageCache.get(key)
    if (cached === undefined) {
        const reads = new Set()
        for (const ancestor of ancestors(dir)) {
            const file = path.join(ancestor, 'node_modules', name, 'package.json')
            if (readMetadata(file, 'package-manifest', reads) !== null) break
        }
        cached = [...reads]
        packageCache.set(key, cached)
    }
    return cached
}
function configFile(file, reads, seen) {
    file = path.resolve(file)
    if (seen.has(file)) return
    seen.add(file)
    const text = readMetadata(file, 'tsconfig', reads)
    if (text === null) return
    let config
    try { config = jsonc(text) } catch { return }
    if (!config || typeof config !== 'object') return
    const bases = typeof config.extends === 'string' ? [config.extends] : Array.isArray(config.extends) ? config.extends : []
    for (const name of bases) {
        if (typeof name !== 'string') continue
        const dir = path.dirname(file)
        if (name.startsWith('.') || path.isAbsolute(name)) {
            configTarget(path.resolve(dir, name), reads, seen)
        } else {
            for (const index of packageReads(dir, barePackage(name))) reads.add(index)
            const result = metadataResolver.sync(dir, name)
            if (result.packageJsonPath) readMetadata(result.packageJsonPath, 'package-manifest', reads)
            if (result.path) configFile(result.path, reads, seen)
            else {
                const pkg = barePackage(name)
                for (const ancestor of ancestors(dir)) {
                    const base = path.join(ancestor, 'node_modules', pkg ?? name)
                    const manifest = readMetadata(path.join(base, 'package.json'), 'package-manifest', reads)
                    if (manifest === null) continue
                    const suffix = name.slice((pkg ?? name).length).replace(/^\//, '')
                    let target = suffix || 'tsconfig.json'
                    if (!suffix) {
                        try { target = JSON.parse(manifest).tsconfig ?? target } catch {}
                    }
                    configTarget(path.resolve(base, target), reads, seen)
                    break
                }
            }
        }
    }
    for (const reference of Array.isArray(config.references) ? config.references : [])
        if (typeof reference?.path === 'string') configTarget(path.resolve(path.dirname(file), reference.path), reads, seen)
}
function configTarget(target, reads, seen) {
    for (const file of [target, target + '.json', path.join(target, 'tsconfig.json')]) {
        if (readMetadata(file, 'tsconfig', reads) !== null) {
            configFile(file, reads, seen)
            break
        }
    }
}
// Discovery and package scope depend on the importing directory, not the import specifier. The same observed
// records are used by every answer from that directory; the batch boundary still re-observes the filesystem.
function directoryReads(dir, source) {
    const key = (source ? 'source:' : 'scope:') + dir
    let cached = directoryCache.get(key)
    if (cached === undefined) {
        const reads = new Set()
        const dirs = ancestors(dir)
        if (source) {
            const seen = new Set()
            for (const ancestor of dirs) {
                const config = path.join(ancestor, 'tsconfig.json')
                if (readMetadata(config, 'tsconfig', reads) !== null) {
                    configFile(config, reads, seen)
                    break
                }
            }
        }
        // The importing package's scope can change its self-reference and imports map.
        for (const ancestor of dirs)
            if (readMetadata(path.join(ancestor, 'package.json'), 'package-manifest', reads) !== null) break
        const indices = [...reads]
        cached = {
            reads: indices,
            groups: new Map(),
            hasConfig: source && indices.some(index => {
                const read = metadataReads[index]
                return read.kind === 'tsconfig' && !read.missing
            }),
        }
        directoryCache.set(key, cached)
    }
    return cached
}
function groupOf(indices) {
    const key = indices.join(',')
    let group = groupIds.get(key)
    if (group === undefined) {
        group = metadataGroups.length
        metadataGroups.push(indices)
        groupIds.set(key, group)
    }
    return group
}
function resolverMetadata(request, result, dir = request.kind === 'provider' ? request.from : path.dirname(request.from)) {
    const context = directoryReads(dir, request.kind === 'source')
    const name = !result.path || result.packageJsonPath ? barePackage(request.specifier) : null
    const key = (name ?? '') + '\u0000' + (result.packageJsonPath ?? '')
    let group = context.groups.get(key)
    if (group === undefined) {
        const reads = new Set(context.reads)
        for (const index of packageReads(dir, name)) reads.add(index)
        if (result.packageJsonPath) readMetadata(result.packageJsonPath, 'package-manifest', reads)
        group = groupOf([...reads])
        context.groups.set(key, group)
    }
    return group
}
`
