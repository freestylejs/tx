/* oxlint-disable no-console -- a bench prints its numbers */
// Inclusive time of named functions in one V8 CPU profile, and who does the work under each: Tailwind's own code,
// a TX package, Node, or a native frame. A sample counts once per named function on its stack, so a recursive
// function is not counted twice. GC and idle samples sit at the root of the tree and are reported separately.
// node scripts/bench/profile_tree.mjs <profile.cpuprofile> <name[,name...]> [top=12]
import fs from 'node:fs'

const [file, namesArg, topArg] = process.argv.slice(2)
if (!file || !namesArg)
    throw new Error('usage: profile_tree.mjs <profile> <name[,name...]> [top]')
const names = namesArg.split(',')
const top = Number(topArg ?? 12)
const profile = JSON.parse(fs.readFileSync(file, 'utf8'))
const byId = new Map(profile.nodes.map((node) => [node.id, node]))
const parent = new Map()
for (const node of profile.nodes)
    for (const child of node.children ?? []) parent.set(child, node)

/** Who runs a frame: Tailwind, a TX package, a dependency, Node, or native. */
function categoryOf(frame) {
    const url = frame.url
    if (!url) return `native ${frame.functionName || '(anonymous)'}`
    if (url.includes('/tailwindcss/') || url.includes('@tailwindcss'))
        return 'tailwindcss'
    if (url.startsWith('node:')) return 'node'
    if (url.startsWith('wasm:')) return 'wasm (oxc / rolldown)'
    const own = /\/packages\/([^/]+)\/src\//u.exec(url)
    if (own && !url.includes('/node_modules/')) return `tx ${own[1]}`
    const dep =
        /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/u.exec(
            url
        )
    return dep ? `dep ${dep[1]}` : url
}
const label = (frame) =>
    `${frame.functionName || '(anonymous)'}  ${frame.url
        .replace(/^file:\/\//u, '')
        .replace(/^.*\/node_modules\/\.pnpm\/[^/]+\/node_modules\//u, 'npm:')
        .replace(/^.*\/packages\//u, '')}:${frame.lineNumber + 1}`

const stackNames = new Map()
const namesOn = (node) => {
    if (stackNames.has(node)) return stackNames.get(node)
    const above = parent.has(node.id) ? namesOn(parent.get(node.id)) : new Set()
    const own = names.includes(node.callFrame.functionName)
        ? new Set([...above, node.callFrame.functionName])
        : above
    stackNames.set(node, own)
    return own
}

const inclusive = new Map(names.map((name) => [name, 0]))
const categories = new Map(names.map((name) => [name, new Map()]))
const selfTop = new Map(names.map((name) => [name, new Map()]))
const roots = new Map()
let total = 0
for (let index = 0; index < profile.samples.length; index += 1) {
    const node = byId.get(profile.samples[index])
    const ms = (profile.timeDeltas[index] ?? 0) / 1000
    total += ms
    const fn = node.callFrame.functionName
    if (fn === '(garbage collector)' || fn === '(idle)' || fn === '(program)')
        roots.set(fn, (roots.get(fn) ?? 0) + ms)
    for (const name of namesOn(node)) {
        inclusive.set(name, inclusive.get(name) + ms)
        const category = categoryOf(node.callFrame)
        const cats = categories.get(name)
        cats.set(category, (cats.get(category) ?? 0) + ms)
        const self = selfTop.get(name)
        const key = label(node.callFrame)
        self.set(key, (self.get(key) ?? 0) + ms)
    }
}
const fmt = (ms) => ms.toFixed(0).padStart(7)
console.log(`\n${file.split('/').at(-1)}: ${total.toFixed(0)} ms sampled`)
for (const [name, ms] of roots) console.log(`  ${fmt(ms)} ms  ${name}`)
for (const name of names) {
    const ms = inclusive.get(name)
    console.log(`\n  ${fmt(ms)} ms under ${name} (inclusive)`)
    for (const [category, value] of [...categories.get(name)]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8))
        console.log(
            `    ${fmt(value)} ms  ${((100 * value) / (ms || 1)).toFixed(0).padStart(3)}%  ${category}`
        )
    console.log('    top self frames:')
    for (const [key, value] of [...selfTop.get(name)]
        .sort((a, b) => b[1] - a[1])
        .slice(0, top))
        console.log(`    ${fmt(value)} ms  ${key}`)
}
