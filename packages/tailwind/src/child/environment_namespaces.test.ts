/**
 * TX1407's comparison. Tailwind's own utilities and `@utility --value(--ns-*)` request the same namespaces in
 * every state, so a real trigger needs a root whose completions depend on theme content; a stand-in design system
 * plays that root here. The live test (`theme_load_live.test.ts`) proves a real project root does not fire.
 */
import { describe, expect, test } from 'vitest'
import type { RootNamespaceRecord } from '@tailwind-x/model'
import type { TwDesignSystem } from './design_system.ts'
import { EnvironmentNamespaces } from './environment_namespaces.ts'
import type { TailwindState } from './state.ts'

/** A design system whose one root `tab` requests `namespace` among its values when Tailwind lists its completions. */
function designSystem(namespace: string): TwDesignSystem {
    const theme = {
        keysInNamespaces: (_namespaces: unknown) => [] as string[],
    }
    return {
        theme,
        utilities: {
            keys: () => ['tab'],
            getCompletions: () => {
                theme.keysInNamespaces([namespace])
                theme.keysInNamespaces([])
                return [{}]
            },
        },
    } as unknown as TwDesignSystem
}

function stateWith(namespace: string, hasTheme = true) {
    let loads = 0
    const state = {
        hasTheme,
        environmentDesignSystem: () => {
            loads += 1
            return Promise.resolve(designSystem(namespace))
        },
    } as unknown as TailwindState
    return { state, loads: () => loads }
}

const record = (root: string, values: string[]): RootNamespaceRecord => ({
    root,
    groups: [{ values, modifiers: [] }],
    paired: true,
})

const LEVEL_ONE = [record('bg', ['--background-color', '--color'])]

describe('EnvironmentNamespaces', () => {
    test('a project root that requests other namespaces without the projection is a change', async () => {
        const { state } = stateWith('--tab-other')
        const changes = await new EnvironmentNamespaces().changes(
            state,
            'reads-1',
            [...LEVEL_ONE, record('tab', ['--tab-size'])],
            LEVEL_ONE
        )
        expect(changes).toEqual([
            {
                root: 'tab',
                composed: [{ values: ['--tab-size'], modifiers: [] }],
                environment: [{ values: ['--tab-other'], modifiers: [] }],
            },
        ])
    })

    test('equal records are no change; Level 1 roots are never loaded for', async () => {
        const { state, loads } = stateWith('--tab-size')
        const environment = new EnvironmentNamespaces()
        const composed = [...LEVEL_ONE, record('tab', ['--tab-size'])]
        expect(
            await environment.changes(state, 'reads-1', composed, LEVEL_ONE)
        ).toEqual([])
        expect(
            await environment.changes(state, 'reads-1', LEVEL_ONE, LEVEL_ONE)
        ).toEqual([])
        expect(loads()).toBe(1)
    })

    test('kept by the read set: a token edit loads nothing again, a changed read set does', async () => {
        const { state, loads } = stateWith('--tab-size')
        const environment = new EnvironmentNamespaces()
        const composed = [...LEVEL_ONE, record('tab', ['--tab-size'])]
        await environment.changes(state, 'reads-1', composed, LEVEL_ONE)
        await environment.changes(state, 'reads-1', composed, LEVEL_ONE)
        expect(loads()).toBe(1)
        await environment.changes(state, 'reads-2', composed, LEVEL_ONE)
        expect(loads()).toBe(2)
    })

    test('a state without a projection compares nothing', async () => {
        const { state, loads } = stateWith('--tab-other', false)
        expect(
            await new EnvironmentNamespaces().changes(
                state,
                'reads-1',
                [record('tab', ['--tab-size'])],
                LEVEL_ONE
            )
        ).toEqual([])
        expect(loads()).toBe(0)
    })
})
