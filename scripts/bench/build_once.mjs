// One `vite build` of a bench app in this process, as a fresh `vite build` runs: the runner times this process from
// spawn to exit. Prints one JSON line: the time to load Vite and the plugin, and the build's own time.
// node [--conditions=@tailwind-x/source] scripts/bench/build_once.mjs <tx|plain> <edge> <root> <outDir> (TX_BENCH_FROM: env.mjs)
import { loadPlugin, loadVite, viteConfig } from './env.mjs'

const [kind, edge, root, outDir] = process.argv.slice(2)
const started = performance.now()
const { vite } = await loadVite()
const plugin = await loadPlugin(kind, edge)
const loaded = performance.now()
await vite.build({
    ...viteConfig(vite, kind, root, plugin),
    build: { outDir, emptyOutDir: true },
})
const built = performance.now()
process.stdout.write(
    `${JSON.stringify({ sinceOriginMs: started, loadMs: loaded - started, buildMs: built - loaded })}\n`
)
