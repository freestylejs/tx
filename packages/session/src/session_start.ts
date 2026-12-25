import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    ChildTailwindHost,
    defaultChildEntry,
    NodeHostSpawner,
} from '@tailwind-x/tailwind'
import { DEFAULT_CONFIG_FILE, ProjectConfig } from './config/project_config.ts'
import { asDiagnosticError } from './pipeline/host_errors.ts'
import { StageClock, type StageTiming } from './pipeline/stage_clock.ts'
import { ChildResolverClient } from './resolver/index.ts'
import type { SessionInput } from './session_parts.ts'
import type { SessionOptions } from './session_options.ts'
import { codeVersionOf } from './store/code_version.ts'
import { FileKnowledgeStore } from './store/knowledge_store.ts'

/** What a started session is made of, with the stages its start took. */
export type StartedInput = SessionInput & {
    readonly startStages: readonly StageTiming[]
}

/**
 * A session's start (`Session.start`): the project root (its real path), both children spawned and the config
 * evaluated, in parallel with the code-version digest the store keys on. A failure closes both children.
 */
export async function startSessionInput(
    options: SessionOptions
): Promise<StartedInput> {
    const clock = new StageClock(options.now, options.onStage)
    clock.start('start')
    const configFile = path.resolve(
        options.root ?? process.cwd(),
        options.configFile ?? DEFAULT_CONFIG_FILE
    )
    const root = await fs
        .realpath(options.root ?? path.dirname(configFile))
        .catch(() => path.resolve(options.root ?? path.dirname(configFile)))
    const host =
        options.host ??
        new ChildTailwindHost({
            spawner: new NodeHostSpawner(defaultChildEntry(), root),
        })
    const resolver = options.resolver ?? new ChildResolverClient({ cwd: root })
    try {
        const [config, codeVersion] = await Promise.all([
            options.config === undefined
                ? ProjectConfig.load(host, root, configFile)
                : ProjectConfig.of(root, configFile, options.config),
            codeVersionOf(fileURLToPath(import.meta.url)),
            resolver instanceof ChildResolverClient
                ? resolver.start()
                : Promise.resolve(),
        ])
        const store = new FileKnowledgeStore(
            root,
            options.store ?? 'read-write',
            codeVersion
        )
        return {
            root,
            config,
            store,
            host,
            resolver,
            options,
            startStages: clock.finish().stages,
        }
    } catch (error) {
        resolver.close()
        await host.dispose()
        throw asDiagnosticError(error)
    }
}
