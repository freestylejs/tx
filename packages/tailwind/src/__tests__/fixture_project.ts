/**
 * Throwaway projects for live host tests: a temporary directory (its real path, as the session gives the host its root)
 * whose `node_modules/tailwindcss` links to an edge install, exactly as a pnpm project links it.
 */
import {
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { defaultChildEntry } from '../child_entry.ts'
import { ChildTailwindHost, type HostDeadlines } from '../host/child_host.ts'
import { NodeHostSpawner } from '../host/process.ts'
import { type Edge, edgePackageDir } from './edges.ts'

export class FixtureProject {
    readonly root: string

    private constructor(root: string) {
        this.root = root
    }

    static create(
        edge: Edge | null,
        files: Readonly<Record<string, string>>
    ): FixtureProject {
        const project = new FixtureProject(
            realpathSync(mkdtempSync(path.join(tmpdir(), 'tx-host-')))
        )
        if (edge !== null) project.linkTailwind(edge)
        for (const [file, content] of Object.entries(files))
            project.write(file, content)
        return project
    }

    path(file: string): string {
        return path.join(this.root, file)
    }

    write(file: string, content: string): void {
        mkdirSync(path.dirname(this.path(file)), { recursive: true })
        writeFileSync(this.path(file), content)
    }

    remove(file: string): void {
        rmSync(this.path(file), { force: true })
    }

    /** Points `node_modules/tailwindcss` at an edge's install (an in-place Tailwind upgrade when it already exists). */
    linkTailwind(edge: Edge): void {
        this.linkPackage(edge, 'tailwindcss')
    }

    /** Points `node_modules/<name>` at the edge's install of `name`. */
    linkPackage(edge: Edge, name: string): void {
        const link = this.path(`node_modules/${name}`)
        mkdirSync(path.dirname(link), { recursive: true })
        rmSync(link, { force: true })
        symlinkSync(edgePackageDir(edge, name), link, 'dir')
    }

    entry(file = 'entry.css') {
        return { kind: 'file', path: this.path(file) } as const
    }

    dispose(): void {
        rmSync(this.root, { recursive: true, force: true })
    }
}

export function hostFor(
    project: FixtureProject,
    deadlines?: Partial<HostDeadlines>
): ChildTailwindHost {
    return new ChildTailwindHost({
        spawner: new NodeHostSpawner(defaultChildEntry(), project.root),
        ...(deadlines === undefined ? {} : { deadlines }),
    })
}

/** The same request through a host that has never run before: the control a warm host must agree with. */
export async function freshAnswer<T>(
    project: FixtureProject,
    ask: (host: ChildTailwindHost) => Promise<T>
): Promise<T> {
    const host = hostFor(project)
    try {
        return await ask(host)
    } finally {
        await host.dispose()
    }
}
