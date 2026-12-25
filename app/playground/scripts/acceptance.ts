// Playground acceptance (app/playground/README.md, "Acceptance").
//   A0 every template lists only the APIs its files use.
//   A1 engine identity: per template (but Diagnostics), on the floor and the
//      newest tested Tailwind release: the committed entry CSS equals the CSS
//      Vite delivers and `tx build`'s output in a separate project on the same
//      cell; the `.tx/` declarations equal `tx prepare`'s byte for byte; the
//      preview shows the template's probes in Chromium with no page error and
//      no console error.
//   A3 transactions: a rejected build reports its diagnostic at its source,
//      keeps the committed CSS, and the next valid edit recovers.
//   Q  an idle session produces no revisions.
//   L  a session worker exits when its broker disconnects, during startup too.
//   A4 browser: the open template lists the APIs it uses; an edit typed in
//      the editor is revision #2 and reaches the preview through HMR without a
//      reload; console and HMR events reach the console panel; a shared link
//      reopens the same project once the developer confirms it.
//   S  the server's boundary: a malformed request, a bad upgrade and a path outside a project's
//      editable files are refused and never reach the file system.
//   A5 consent: a shared link that changes its template sends no session and
//      runs none of its config until the developer confirms it.
//
//   node scripts/acceptance.ts [--only=A0,A1,A3,Q,L,S,A4,A5] [--templates=hello,...]
import { type Cell, CellStore } from '../server/cells.ts'
import { EnginePacker } from '../server/engine.ts'
import { cellPins, FLOOR, ReleaseCatalogue } from '../server/releases.ts'
import { BrowserChecks } from './checks_browser.ts'
import { EngineChecks } from './checks_engine.ts'
import { CheckRunner, log } from './harness.ts'
import { ServerChecks } from './checks_server.ts'

const args = process.argv.slice(2)
const runner = new CheckRunner(args)
const templates = CheckRunner.option(args, 'templates')?.split(',') ?? null

const engine = new EnginePacker().pack((line) => log(`engine: ${line}`))
const catalogue = await ReleaseCatalogue.load((line) =>
    log(`releases: ${line}`)
)
const cellStore = new CellStore(cellPins())
const floor = catalogue.releases.find((release) =>
    release.roles.includes('floor')
)?.version
if (floor !== FLOOR) throw new Error(`the release list has no floor ${FLOOR}`)
const newest = catalogue.defaultTailwind

// The cells of the two releases every engine check runs on.
const cells = new Map<string, Cell>()
for (const version of [floor, newest])
    cells.set(
        version,
        await cellStore.ensure(engine, version, (line) => log(`cell: ${line}`))
    )

const newestCell = cells.get(newest)
if (newestCell === undefined) throw new Error(`no cell for ${newest}`)

await new EngineChecks({
    runner,
    cells,
    floor,
    newest,
    only: templates,
}).run()
await new ServerChecks({ runner, cell: newestCell }).run()
await new BrowserChecks({
    runner,
    engine,
    catalogue,
    cells: cellStore,
}).run()
runner.finish()
