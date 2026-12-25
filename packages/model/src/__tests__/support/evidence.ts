import type {
    CandidateRecord,
    CatalogueClass,
    TailwindEvidence,
} from '@tailwind-x/model'

/** `[property, value, path?]`; a trailing `!` on the value marks it important. */
export type Decl = readonly [
    property: string,
    value: string,
    path?: readonly string[],
]

/** A class's evidence: one AST entry, its parse inferred from its name unless given. */
export function cls(
    name: string,
    declarations: readonly Decl[],
    options: {
        readonly parse?: Partial<CandidateRecord> | null
        readonly order?: number
    } = {}
): CatalogueClass {
    const dash = name.indexOf('-')
    const slash = name.lastIndexOf('/')
    const inferred: CandidateRecord =
        dash < 0
            ? {
                  kind: 'static',
                  root: name,
                  hasValue: false,
                  modifier: null,
                  important: false,
                  negative: false,
              }
            : {
                  kind: 'functional',
                  root: name.slice(0, name.lastIndexOf('-')),
                  hasValue: true,
                  modifier: slash > 0 ? name.slice(slash + 1) : null,
                  important: false,
                  negative: false,
              }
    return {
        name,
        modifiers: null,
        order: options.order === undefined ? null : String(options.order),
        candidate:
            options.parse === null ? null : { ...inferred, ...options.parse },
        entries: [
            {
                top: 'rule',
                topSelector: null,
                declarations: declarations.map(([property, value, path]) => ({
                    property,
                    value: value.endsWith('!') ? value.slice(0, -1) : value,
                    important: value.endsWith('!'),
                    path: path ?? [],
                })),
            },
        ],
        properties: [],
        themeKeys: [],
        themeNamespaces: [],
    }
}

/** A Level 1 evidence of these classes, ranked in the given order. */
export function state(classes: readonly CatalogueClass[]): TailwindEvidence {
    return {
        tailwind: { version: '4.3.3', packageDigest: 'sha256:test' },
        prefix: null,
        important: false,
        predictable: true,
        utilities: [],
        catalogue: classes.map((evidence, index) => ({
            ...evidence,
            order: evidence.order ?? String(index),
        })),
        modifierLists: [],
        attempts: [],
        rootValues: [],
        variants: [],
        theme: [],
        namespaces: [],
        digest: 'sha256:test',
    }
}

const RING =
    'var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow)'

/** A small core catalogue, written as Tailwind 4.3 emits it. */
export const CORE: readonly CatalogueClass[] = [
    cls('place-items-center', [['place-items', 'center']]),
    cls('items-start', [['align-items', 'flex-start']]),
    cls('p-4', [['padding', 'calc(var(--spacing) * 4)']]),
    cls('pt-2', [['padding-top', 'calc(var(--spacing) * 2)']]),
    cls('size-4', [
        ['width', 'calc(var(--spacing) * 4)'],
        ['height', 'calc(var(--spacing) * 4)'],
    ]),
    cls('size-full', [
        ['width', '100%'],
        ['height', '100%'],
    ]),
    cls('w-8', [['width', 'calc(var(--spacing) * 8)']]),
    cls('truncate', [
        ['overflow', 'hidden'],
        ['text-overflow', 'ellipsis'],
        ['white-space', 'nowrap'],
    ]),
    cls('text-lg', [
        ['font-size', 'var(--text-lg)'],
        ['line-height', 'var(--tw-leading, var(--text-lg--line-height))'],
    ]),
    cls('text-sm', [
        ['font-size', 'var(--text-sm)'],
        ['line-height', 'var(--tw-leading, var(--text-sm--line-height))'],
    ]),
    cls('leading-7', [
        ['--tw-leading', 'calc(var(--spacing) * 7)'],
        ['line-height', 'calc(var(--spacing) * 7)'],
    ]),
    cls('shadow-sm', [
        ['--tw-shadow', '0 1px 3px 0 var(--tw-shadow-color, rgb(0 0 0 / 0.1))'],
        ['box-shadow', RING],
    ]),
    cls('ring-1', [
        [
            '--tw-ring-shadow',
            'var(--tw-ring-inset,) 0 0 0 calc(1px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor)',
        ],
        ['box-shadow', RING],
    ]),
    cls('ring-black', [['--tw-ring-color', 'var(--color-black)']]),
    cls('inset-shadow-xs', [
        [
            '--tw-inset-shadow',
            'inset 0 1px 1px var(--tw-inset-shadow-color, rgb(0 0 0 / 0.05))',
        ],
        ['box-shadow', RING],
    ]),
    cls('inset-ring-1', [
        [
            '--tw-inset-ring-shadow',
            'inset 0 0 0 1px var(--tw-inset-ring-color, currentcolor)',
        ],
        ['box-shadow', RING],
    ]),
    cls('ring-offset-2', [
        ['--tw-ring-offset-width', '2px'],
        [
            '--tw-ring-offset-shadow',
            'var(--tw-ring-inset,) 0 0 0 var(--tw-ring-offset-width) var(--tw-ring-offset-color)',
        ],
    ]),
    cls('space-x-4', [
        ['--tw-space-x-reverse', '0', [':where(& > :not(:last-child))']],
        [
            'margin-inline-start',
            'calc(calc(var(--spacing) * 4) * var(--tw-space-x-reverse))',
            [':where(& > :not(:last-child))'],
        ],
        [
            'margin-inline-end',
            'calc(calc(var(--spacing) * 4) * calc(1 - var(--tw-space-x-reverse)))',
            [':where(& > :not(:last-child))'],
        ],
    ]),
    cls('placeholder-gray-400', [
        ['color', 'var(--color-gray-400)', ['&::placeholder']],
    ]),
    cls('group', [], {
        parse: { kind: 'static', root: 'group', hasValue: false },
    }),
    cls(
        'hover:underline',
        [
            [
                'text-decoration-line',
                'underline',
                ['&:hover', '@media (hover: hover)'],
            ],
        ],
        {
            parse: { kind: 'static', root: 'underline', hasValue: false },
        }
    ),
    cls('transition', [
        ['transition-property', 'color, background-color'],
        [
            'transition-timing-function',
            'var(--tw-ease, var(--default-transition-timing-function))',
        ],
        [
            'transition-duration',
            'var(--tw-duration, var(--default-transition-duration))',
        ],
    ]),
    cls('duration-300', [
        ['--tw-duration', '300ms'],
        ['transition-duration', '300ms'],
    ]),
    cls('ease-in-out', [
        ['--tw-ease', 'var(--ease-in-out)'],
        ['transition-timing-function', 'var(--ease-in-out)'],
    ]),
]
