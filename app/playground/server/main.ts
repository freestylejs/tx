// `pnpm playground`: packs this checkout's packages, lists the Tailwind
// releases, and serves the playground on the loopback interface.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startBroker } from './broker.ts'
import { CellStore } from './cells.ts'
import { EnginePacker } from './engine.ts'
import { cellPins, ReleaseCatalogue } from './releases.ts'

const args = process.argv.slice(2)
const option = (name: string) =>
    args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)

const log = (line: string) => process.stdout.write(`[playground] ${line}\n`)
const uiDirectory = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'dist'
)
if (!existsSync(path.join(uiDirectory, 'index.html')))
    log(
        'warning: the UI is not built; run `pnpm playground` from the repository root'
    )

const engine = new EnginePacker().pack(log)
const catalogue = await ReleaseCatalogue.load(log)
const pins = cellPins()
log(
    `tailwindcss ${catalogue.releases.length} releases from ${catalogue.source} (default ${catalogue.defaultTailwind}), vite ${pins.vite}`
)
const broker = await startBroker({
    port: Number(option('port') ?? 5188),
    engine,
    catalogue,
    cells: new CellStore(pins),
    uiDirectory,
    log,
})
log(`open ${broker.url}`)

const stop = () => {
    void broker.close().then(() => process.exit(0))
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
