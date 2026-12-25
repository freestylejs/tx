/**
 * Shared fixtures of the host tests: a plugin set that reads in every common way, hosts that are disposed
 * after each test, and the evidence or classes a project state gives.
 */
import type { ChildTailwindHost } from '../host/child_host.ts'
import type { HostDeadlines } from '../host/child_host.ts'
import type { Edge } from './edges.ts'
import { FixtureProject, hostFor } from './fixture_project.ts'

/** ESM with a helper, TS through type stripping, CJS reading JSON with `readFileSync`, ESM reading JSON through a FileHandle. */
export const PLUGINS = {
    'entry.css':
        '@import "tailwindcss";\n@plugin "./plugins/esm.mjs";\n@plugin "./plugins/typed.ts";\n@plugin "./plugins/json.cjs";\n@plugin "./plugins/handle.mjs";\n',
    'plugins/esm.mjs':
        "import plugin from 'tailwindcss/plugin'\nimport { color } from './helper.mjs'\nexport default plugin(({ addUtilities }) => {\n    addUtilities({ '.esm-box': { color } })\n})\n",
    'plugins/helper.mjs': "export const color = 'red'\n",
    'plugins/typed.ts':
        "interface Api {\n    addUtilities(utilities: Record<string, Record<string, string>>): void\n}\nconst size: number = 3\nexport default {\n    handler({ addUtilities }: Api): void {\n        addUtilities({ '.typed-box': { 'tab-size': String(size) } })\n    },\n}\n",
    'plugins/json.cjs':
        "const fs = require('node:fs')\nconst path = require('node:path')\nconst tokens = JSON.parse(fs.readFileSync(path.join(__dirname, 'tokens.json'), 'utf8'))\nmodule.exports = {\n    handler({ addUtilities }) {\n        addUtilities(Object.fromEntries(Object.entries(tokens).map(([key, value]) => [`.json-${key}`, { color: value }])))\n    },\n}\n",
    'plugins/tokens.json': '{ "brand": "blue" }\n',
    'plugins/handle.mjs':
        "import { open } from 'node:fs/promises'\nconst handle = await open(new URL('./handle.json', import.meta.url))\nconst { color } = JSON.parse(await handle.readFile('utf8'))\nawait handle.close()\nexport default { handler({ addUtilities }) { addUtilities({ [`.file-${color}`]: { color } }) } }\n",
    'plugins/handle.json': '{ "color": "red" }\n',
}

/** Opens projects and hosts; `dispose()` (in `afterEach`) stops every host and removes every project. */
export class OpenHosts {
    readonly #cleanup: (() => unknown)[] = []

    open(
        edge: Edge | null,
        files: Record<string, string>,
        deadlines?: Partial<HostDeadlines>
    ): { project: FixtureProject; host: ChildTailwindHost } {
        const project = FixtureProject.create(edge, files)
        const host = hostFor(project, deadlines)
        this.#cleanup.push(
            () => host.dispose(),
            () => project.dispose()
        )
        return { project, host }
    }

    /** Runs `step` at cleanup, after the hosts and projects opened before it. */
    defer(step: () => unknown): void {
        this.#cleanup.push(step)
    }

    async dispose(): Promise<void> {
        for (const step of this.#cleanup.splice(0)) await step()
    }
}

export async function evidenceOf(
    host: ChildTailwindHost,
    project: FixtureProject,
    entry = project.entry()
) {
    await host.loadState(project.root, entry)
    const { evidence } = (await host.evidence()).result
    return {
        digest: evidence.digest,
        classes: new Set(evidence.catalogue.map((item) => item.name)),
    }
}

/** The sorted classes starting with `prefix` of the project's state, or its load's failure reason. */
export async function classesOf(
    host: ChildTailwindHost,
    project: FixtureProject,
    prefix: string
): Promise<string[] | string> {
    try {
        await host.loadState(project.root, project.entry())
    } catch (error) {
        return (
            (error as { failure?: { reason: string } }).failure?.reason ??
            String(error)
        )
    }
    const { evidence } = (await host.evidence()).result
    return evidence.catalogue
        .map((item) => item.name)
        .filter((name) => name.startsWith(prefix))
        .sort()
}
