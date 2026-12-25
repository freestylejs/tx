/**
 * Completions from tsgo 7.0.2 through its API (`typescript/unstable/sync`): a project opened from a `tsconfig.json`
 * holding the check options, and `Checker.getCompletionsAtPosition` per position. The API is unstable, so only the
 * members used here are typed.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { EditorProject } from './editor.ts'
import { checkOptions } from './type_check.ts'

interface TsgoApi {
    updateSnapshot(params: { readonly openProjects: readonly string[] }): {
        getProject(configFileName: string):
            | {
                  readonly checker: {
                      getCompletionsAtPosition(
                          document: string,
                          position: number
                      ):
                          | {
                                readonly entries: readonly {
                                    readonly name: string
                                }[]
                            }
                          | undefined
                  }
              }
            | undefined
        dispose(): void
    }
    close(): void
}

const SPECIFIER = 'typescript/unstable/sync'

/** The completion entry names at each position of `source`, written as the project's `src/completion.ts`. */
export async function tsgoCompletions(
    project: EditorProject,
    source: string,
    positions: readonly number[],
    exact = true
): Promise<readonly (readonly string[])[]> {
    const file = path.join(project.root, 'src/completion.ts')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, source)
    const config = path.join(project.root, 'tsconfig.completion.json')
    writeFileSync(
        config,
        JSON.stringify({
            compilerOptions: { ...checkOptions(exact), paths: project.paths },
            files: [
                'src/completion.ts',
                path.relative(project.root, project.binding),
            ],
        })
    )
    const { API } = (await import(SPECIFIER)) as {
        API: new (options: { readonly cwd: string }) => TsgoApi
    }
    const api = new API({ cwd: project.root })
    try {
        const snapshot = api.updateSnapshot({ openProjects: [config] })
        try {
            const opened = snapshot.getProject(config)
            if (opened === undefined)
                throw new Error(`tsgo opened no project for ${config}`)
            return positions.map((position) =>
                // tsgo names an optional member `name?`.
                (
                    opened.checker.getCompletionsAtPosition(file, position)
                        ?.entries ?? []
                ).map((entry) =>
                    entry.name.replace(/\?$/u, '').replace(/^"|"$/gu, '')
                )
            )
        } finally {
            snapshot.dispose()
        }
    } finally {
        api.close()
    }
}
