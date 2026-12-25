/* oxlint-disable no-console -- a bench prints its numbers */
// Self time by function and by file of V8 CPU profiles (`node --cpu-prof`), largest first. With `--focus=<name>`, only
// the samples with a frame of that function name on their stack count: where the time under one entry point goes.
// With `--own`, a sample in a dependency is charged to the nearest workspace frame that called it.
// node scripts/bench/profile_summary.mjs <profile.cpuprofile | directory> [top=30] [--focus=<name>] [--own]
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const focus =
    args.find((arg) => arg.startsWith('--focus='))?.slice('--focus='.length) ??
    null
const own = args.includes('--own')
const [target, topArg] = args.filter((arg) => !arg.startsWith('--'))
if (!target)
    throw new Error(
        'usage: profile_summary.mjs <profile|dir> [top] [--focus=<name>]'
    )
const top = Number(topArg ?? 30)
const files = fs.statSync(target).isDirectory()
    ? fs
          .readdirSync(target)
          .filter((name) => name.endsWith('.cpuprofile'))
          .map((name) => path.join(target, name))
    : [target]

const shortUrl = (url) =>
    url
        .replace(/^file:\/\//u, '')
        .replace(/^.*\/node_modules\/\.pnpm\/[^/]+\/node_modules\//u, 'npm:')
        .replace(/^.*\/packages\//u, '')

/** A frame of the workspace's own source, not a dependency's. */
const isOwn = (node) =>
    node.callFrame.url.includes('/packages/') &&
    !node.callFrame.url.includes('/node_modules/')

for (const file of files) {
    const profile = JSON.parse(fs.readFileSync(file, 'utf8'))
    const byId = new Map(profile.nodes.map((node) => [node.id, node]))
    const parent = new Map()
    for (const node of profile.nodes)
        for (const child of node.children ?? []) parent.set(child, node)
    const focused = new Map()
    const underFocus = (node) => {
        if (focus === null) return true
        if (focused.has(node)) return focused.get(node)
        const result =
            node.callFrame.functionName === focus ||
            (parent.has(node.id) && underFocus(parent.get(node.id)))
        focused.set(node, result)
        return result
    }
    const ownerOf = (node) => {
        let current = node
        while (current && !isOwn(current)) current = parent.get(current.id)
        return current ?? node
    }
    const self = new Map()
    for (let index = 0; index < profile.samples.length; index += 1) {
        const sampled = byId.get(profile.samples[index])
        if (!underFocus(sampled)) continue
        const node = own ? ownerOf(sampled) : sampled
        const ms = (profile.timeDeltas[index] ?? 0) / 1000
        self.set(node, (self.get(node) ?? 0) + ms)
    }
    const byFunction = new Map()
    const byFile = new Map()
    let total = 0
    for (const [node, ms] of self) {
        total += ms
        const frame = node.callFrame
        const url = shortUrl(frame.url) || '(native)'
        const name = `${frame.functionName || '(anonymous)'}  ${url}:${frame.lineNumber + 1}`
        byFunction.set(name, (byFunction.get(name) ?? 0) + ms)
        byFile.set(url, (byFile.get(url) ?? 0) + ms)
    }
    const print = (title, map) => {
        console.log(`  ${title}`)
        for (const [name, ms] of [...map]
            .sort((left, right) => right[1] - left[1])
            .slice(0, top))
            console.log(`    ${ms.toFixed(1).padStart(8)} ms  ${name}`)
    }
    const scope = `${focus === null ? '' : ` under ${focus}`}${own ? ', charged to workspace frames' : ''}`
    console.log(
        `\n${path.basename(file)}: ${total.toFixed(0)} ms sampled${scope}`
    )
    print('by function (self)', byFunction)
    print('by file (self)', byFile)
}
