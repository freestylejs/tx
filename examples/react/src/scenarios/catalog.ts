export type SemanticScenario =
    | 'static-style-graph'
    | 'dynamic-merge'
    | 'dynamic-variable'
    | 'recipe'
    | 'slot-recipe'
    | 'theme-resources'
    | 'contract-boundary'

export type ThemeMode = 'light' | 'dark' | 'system'
export type ColorScheme = 'light' | 'dark'

export type ScenarioAction =
    | { readonly kind: 'hover'; readonly target: string }
    | { readonly kind: 'active'; readonly target: string }
    | { readonly kind: 'focus'; readonly target: string }
    | { readonly kind: 'focus-visible'; readonly target: string }
    | { readonly kind: 'click'; readonly target: string }
    | { readonly kind: 'check'; readonly target: string }

export interface ScenarioDefinition {
    readonly id: string
    readonly semanticScenario: SemanticScenario
    readonly entry: 'app' | 'admin'
    readonly target: string
    readonly viewport: { readonly width: number; readonly height: number }
    readonly mode: ThemeMode
    readonly colorScheme: ColorScheme
    readonly action?: ScenarioAction
    readonly pseudo?: '::before' | '::after'
    readonly expected?: Readonly<Record<string, string | number | boolean>>
}

const STANDARD_VIEWPORT = { width: 900, height: 900 } as const
function scenario(
    input: Omit<ScenarioDefinition, 'viewport' | 'mode' | 'colorScheme'> &
        Partial<Pick<ScenarioDefinition, 'viewport' | 'mode' | 'colorScheme'>>
): ScenarioDefinition {
    return {
        viewport: STANDARD_VIEWPORT,
        mode: 'light',
        colorScheme: 'light',
        ...input,
    }
}

export const scenarios = [
    scenario({
        id: 'static-board-light',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'static-board',
    }),
    scenario({
        id: 'static-board-dark',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'static-board',
        mode: 'dark',
        colorScheme: 'dark',
    }),
    scenario({
        id: 'badge-default',
        semanticScenario: 'recipe',
        entry: 'app',
        target: 'badge-target',
    }),
    scenario({
        id: 'stack-default',
        semanticScenario: 'dynamic-merge',
        entry: 'app',
        target: 'stack-target',
        expected: { flexDirection: 'row' },
    }),
    scenario({
        id: 'stack-horizontal',
        semanticScenario: 'dynamic-merge',
        entry: 'app',
        target: 'stack-target',
    }),
    scenario({
        id: 'stack-vertical',
        semanticScenario: 'dynamic-merge',
        entry: 'app',
        target: 'stack-target',
        action: { kind: 'click', target: 'stack-toggle' },
        expected: { flexDirection: 'column' },
    }),
    scenario({
        id: 'progress-zero',
        semanticScenario: 'dynamic-variable',
        entry: 'app',
        target: 'progress-fill',
        expected: { widthRatio: 0 },
    }),
    scenario({
        id: 'progress-thirty-seven',
        semanticScenario: 'dynamic-variable',
        entry: 'app',
        target: 'progress-fill',
        expected: { widthRatio: 0.37 },
    }),
    scenario({
        id: 'progress-hundred',
        semanticScenario: 'dynamic-variable',
        entry: 'app',
        target: 'progress-fill',
        expected: { widthRatio: 1 },
    }),
    scenario({
        id: 'progress-live-update',
        semanticScenario: 'dynamic-variable',
        entry: 'app',
        target: 'progress-fill',
        action: { kind: 'click', target: 'progress-update' },
        expected: { widthRatio: 0.73, changed: true },
    }),
    scenario({
        id: 'button-default',
        semanticScenario: 'recipe',
        entry: 'app',
        target: 'button-target',
    }),
    scenario({
        id: 'button-brand',
        semanticScenario: 'recipe',
        entry: 'app',
        target: 'button-target',
    }),
    scenario({
        id: 'button-danger-compound',
        semanticScenario: 'recipe',
        entry: 'app',
        target: 'button-target',
    }),
    scenario({
        id: 'button-ghost',
        semanticScenario: 'recipe',
        entry: 'app',
        target: 'button-target',
    }),
    scenario({
        id: 'button-disabled',
        semanticScenario: 'recipe',
        entry: 'app',
        target: 'button-target',
        expected: { disabled: true },
    }),
    scenario({
        id: 'button-hover',
        semanticScenario: 'recipe',
        entry: 'app',
        target: 'button-target',
        action: { kind: 'hover', target: 'button-target' },
        expected: { changed: true },
    }),
    scenario({
        id: 'button-active',
        semanticScenario: 'recipe',
        entry: 'app',
        target: 'button-target',
        action: { kind: 'active', target: 'button-target' },
        expected: { changed: true },
    }),
    scenario({
        id: 'card-default',
        semanticScenario: 'slot-recipe',
        entry: 'app',
        target: 'card-target',
    }),
    scenario({
        id: 'card-neutral-standard',
        semanticScenario: 'slot-recipe',
        entry: 'app',
        target: 'card-target',
    }),
    scenario({
        id: 'card-brand-hero',
        semanticScenario: 'slot-recipe',
        entry: 'app',
        target: 'card-target',
    }),
    scenario({
        id: 'card-icon-override',
        semanticScenario: 'slot-recipe',
        entry: 'app',
        target: 'card-icon',
    }),
    scenario({
        id: 'card-responsive-mobile',
        semanticScenario: 'slot-recipe',
        entry: 'app',
        target: 'card-target',
        viewport: { width: 375, height: 812 },
        expected: { paddingTop: '0px' },
    }),
    scenario({
        id: 'card-responsive-sm',
        semanticScenario: 'slot-recipe',
        entry: 'app',
        target: 'card-target',
        viewport: { width: 640, height: 900 },
        expected: { paddingTop: '12px' },
    }),
    scenario({
        id: 'card-responsive-lg',
        semanticScenario: 'slot-recipe',
        entry: 'app',
        target: 'card-target',
        viewport: { width: 1024, height: 900 },
        expected: { paddingTop: '24px' },
    }),
    scenario({
        id: 'card-responsive-xl',
        semanticScenario: 'slot-recipe',
        entry: 'app',
        target: 'card-target',
        viewport: { width: 1280, height: 900 },
        expected: { paddingTop: '32px' },
    }),
    scenario({
        id: 'card-responsive-2xl',
        semanticScenario: 'slot-recipe',
        entry: 'app',
        target: 'card-target',
        viewport: { width: 1536, height: 900 },
        expected: { paddingTop: '40px' },
    }),
    scenario({
        id: 'theme-toggle-default',
        semanticScenario: 'theme-resources',
        entry: 'app',
        target: 'theme-toggle-component',
    }),
    scenario({
        id: 'theme-light',
        semanticScenario: 'theme-resources',
        entry: 'app',
        target: 'theme-panel',
    }),
    scenario({
        id: 'theme-dark',
        semanticScenario: 'theme-resources',
        entry: 'app',
        target: 'theme-panel',
        mode: 'dark',
        colorScheme: 'dark',
    }),
    scenario({
        id: 'theme-system-light',
        semanticScenario: 'theme-resources',
        entry: 'app',
        target: 'theme-panel',
        mode: 'system',
        colorScheme: 'light',
    }),
    scenario({
        id: 'theme-system-dark',
        semanticScenario: 'theme-resources',
        entry: 'app',
        target: 'theme-panel',
        mode: 'system',
        colorScheme: 'dark',
    }),
    scenario({
        id: 'theme-override-light',
        semanticScenario: 'theme-resources',
        entry: 'app',
        target: 'theme-override',
    }),
    scenario({
        id: 'theme-override-dark',
        semanticScenario: 'theme-resources',
        entry: 'app',
        target: 'theme-override',
        mode: 'dark',
        colorScheme: 'dark',
    }),
    scenario({
        id: 'theme-live-update',
        semanticScenario: 'theme-resources',
        entry: 'app',
        target: 'theme-panel',
        action: { kind: 'click', target: 'theme-toggle' },
        expected: { changed: true },
    }),
    scenario({
        id: 'input-no-xstyle',
        semanticScenario: 'contract-boundary',
        entry: 'app',
        target: 'input-target',
    }),
    scenario({
        id: 'input-contract-style',
        semanticScenario: 'contract-boundary',
        entry: 'app',
        target: 'input-target',
    }),
    scenario({
        id: 'input-contract-interactive',
        semanticScenario: 'contract-boundary',
        entry: 'app',
        target: 'input-target',
    }),
    scenario({
        id: 'input-disabled',
        semanticScenario: 'contract-boundary',
        entry: 'app',
        target: 'input-target',
        expected: { disabled: true },
    }),
    scenario({
        id: 'input-placeholder-shown',
        semanticScenario: 'contract-boundary',
        entry: 'app',
        target: 'input-target',
    }),
    scenario({
        id: 'input-focus',
        semanticScenario: 'contract-boundary',
        entry: 'app',
        target: 'input-target',
        action: { kind: 'focus', target: 'input-target' },
        expected: { changed: true },
    }),
    scenario({
        id: 'input-focus-visible',
        semanticScenario: 'contract-boundary',
        entry: 'app',
        target: 'input-target',
        action: { kind: 'focus-visible', target: 'input-target' },
        expected: { changed: true },
    }),
    scenario({
        id: 'tooltip-group-hover',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'tooltip-content',
        action: { kind: 'hover', target: 'tooltip-group' },
        expected: { changed: true },
    }),
    scenario({
        id: 'modal-closed',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'modal-panel',
        expected: { dataOpen: false },
    }),
    scenario({
        id: 'modal-open',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'modal-panel',
        expected: { dataOpen: true },
    }),
    scenario({
        id: 'modal-live-update',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'modal-panel',
        action: { kind: 'click', target: 'modal-toggle' },
        expected: { changed: true, dataOpen: true },
    }),
    scenario({
        id: 'peer-checked',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'peer-label',
        action: { kind: 'check', target: 'peer-checkbox' },
        expected: { changed: true, checked: true },
    }),
    scenario({
        id: 'pseudo-before',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'pseudo-target',
        pseudo: '::before',
    }),
    scenario({
        id: 'pseudo-after',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'pseudo-target',
        pseudo: '::after',
    }),
    scenario({
        id: 'child-svg',
        semanticScenario: 'static-style-graph',
        entry: 'app',
        target: 'child-svg',
    }),
    scenario({
        id: 'admin-light',
        semanticScenario: 'theme-resources',
        entry: 'admin',
        target: 'admin-panel',
    }),
    scenario({
        id: 'admin-dark',
        semanticScenario: 'theme-resources',
        entry: 'admin',
        target: 'admin-panel',
        mode: 'dark',
        colorScheme: 'dark',
    }),
    scenario({
        id: 'hydration-app',
        semanticScenario: 'theme-resources',
        entry: 'app',
        target: 'static-board',
        mode: 'system',
        colorScheme: 'dark',
    }),
] as const satisfies readonly ScenarioDefinition[]

export function scenarioById(id: string): ScenarioDefinition {
    const found = scenarios.find((candidate) => candidate.id === id)
    if (!found) throw new Error(`Unknown scenario ${id}`)
    return found
}
