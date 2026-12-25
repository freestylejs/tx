// The design templates: typed tokens with light and dark values, and a small
// team workspace that uses most of the API together.
import { project } from './common.ts'
import type { Template } from './types.ts'

export const themes: Template = {
    id: 'themes',
    title: 'Tokens and themes',
    summary: 'Typed tokens with light and dark values.',
    open: 'src/design.ts',
    apis: [
        'tx.defineTokens',
        'tx.token',
        'tx.createTheme',
        'theme.attrs',
        'tx.create',
    ],
    probes: [
        {
            selector: 'section',
            property: 'backgroundColor',
            value: 'rgb(255, 255, 255)',
        },
        {
            selector: 'section',
            property: 'borderTopLeftRadius',
            value: '12px',
        },
    ],
    files: project({
        'src/design.ts': `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({
  color: {
    surface: tx.token(),
    foreground: tx.token(),
    accent: tx.token(),
  },
  radius: { panel: tx.token() },
})

export const theme = tx.createTheme(
  tokens,
  {
    color: {
      surface: ['#ffffff', '#111318'],
      foreground: ['#111318', '#f7f8fa'],
      accent: ['#315efb', '#8aa4ff'],
    },
    radius: { panel: '0.75rem' },
  },
  { defaultMode: 'system' }
)

export const styles = tx.create({
  panel: {
    display: 'grid',
    gap: 'gap-3',
    padding: 'p-6',
    margin: 'm-10',
    maxWidth: 'max-w-sm',
    borderRadius: tokens.radius.panel,
    backgroundColor: tokens.color.surface,
    color: tokens.color.foreground,
  },
  accent: { color: tokens.color.accent, fontWeight: 'font-semibold' },
})
`,
        'src/App.tsx': `import { useState } from 'react'
import { tx } from '@tailwind-x/core'
import { styles, theme } from './design'

export function App() {
  const [mode, setMode] = useState<'light' | 'dark'>('light')
  return (
    <main {...theme.attrs(mode)}>
      <section {...tx.props(styles.panel)}>
        <p>The same tokens, two themes.</p>
        <button type="button" {...tx.props(styles.accent)} onClick={() => setMode(mode === 'light' ? 'dark' : 'light')}>
          Switch to {mode === 'light' ? 'dark' : 'light'}
        </button>
      </section>
    </main>
  )
}
`,
    }),
}

const WORKSPACE_DESIGN = `import { tx } from '@tailwind-x/core'

// The contract names roles; the theme gives them values per mode.
export const tokens = tx.defineTokens({
  color: {
    canvas: tx.token(),
    surface: tx.token(),
    ink: tx.token(),
    muted: tx.token({ description: 'Secondary text' }),
    line: tx.token(),
    accent: tx.token({ description: 'Primary actions' }),
    accentInk: tx.token(),
    accentSoft: tx.token(),
  },
  radius: { card: tx.token(), control: tx.token() },
  spacing: { gutter: tx.token(), controlX: tx.token(), controlY: tx.token() },
})

// The builder form references other tokens and Tailwind's own palette.
export const theme = tx.createTheme(
  tokens,
  (t) => ({
    color: {
      canvas: [t.native.color('zinc-100'), t.native.color('zinc-950')],
      surface: ['#ffffff', '#18181b'],
      ink: [t.native.color('zinc-900'), t.native.color('zinc-100')],
      muted: [t.native.color('zinc-500'), t.native.color('zinc-400')],
      line: [t.native.color('zinc-200'), t.native.color('zinc-800')],
      accent: ['#4f46e5', '#818cf8'],
      accentInk: t.color.surface,
      accentSoft: ['#eef2ff', '#1e1b4b'],
    },
    radius: { card: '0.875rem', control: '0.5rem' },
    spacing: { gutter: '1.25rem', controlX: '0.875rem', controlY: '0.5rem' },
  }),
  { defaultMode: 'system' }
)

// A scoped partial theme: only the accent changes, and it follows the mode.
export const sunset = tx.createThemeOverride(theme, {
  color: { accent: ['#ea580c', '#fb923c'], accentSoft: ['#fff7ed', '#431407'] },
})
`

const WORKSPACE_UI = `import { tx } from '@tailwind-x/core'
import { tokens as t } from './design'

const button = tx.create({
  base: {
    display: 'inline-flex',
    alignItems: 'items-center',
    gap: 'gap-2',
    // Aim each token at one member of the padding family.
    padding: [tx.member('paddingInline', t.spacing.controlX), tx.member('paddingBlock', t.spacing.controlY)],
    borderRadius: t.radius.control,
    fontSize: 'text-sm',
    fontWeight: 'font-medium',
    cursor: 'cursor-pointer',
    transitionProperty: 'transition-colors',
    $focusVisible: { outlineWidth: 'outline-2', outlineColor: 'outline-accent', outlineOffset: 'outline-offset-2' },
    $disabled: { opacity: 'opacity-50', cursor: 'cursor-not-allowed' },
  },
  solid: { backgroundColor: t.color.accent, color: t.color.accentInk, $hover: { backgroundColor: 'bg-accent/90' } },
  soft: { backgroundColor: t.color.accentSoft, color: t.color.accent },
  quiet: { backgroundColor: 'bg-transparent', color: t.color.muted, $hover: { color: t.color.ink } },
  small: { padding: ['px-2.5', 'py-1'], fontSize: 'text-xs' },
  wide: { width: 'w-full', justifyContent: 'justify-center' },
})

export const buttonRecipe = tx.recipe({
  base: button.base,
  variants: {
    intent: { solid: button.solid, soft: button.soft, quiet: button.quiet },
    size: { sm: button.small, md: {} },
    wide: { true: button.wide, false: {} },
  },
  compoundVariants: [{ when: { intent: 'quiet', size: 'sm' }, use: tx.style({ padding: 'px-1' }) }],
  defaultVariants: { intent: 'solid', size: 'md', wide: false },
})

const card = tx.create({
  root: {
    display: 'grid',
    gap: 'gap-3',
    padding: 'p-gutter',
    backgroundColor: t.color.surface,
    color: t.color.ink,
    borderWidth: 'border',
    borderColor: t.color.line,
    borderRadius: t.radius.card,
  },
  title: { fontSize: 'text-sm', fontWeight: 'font-semibold' },
  hint: { fontSize: 'text-xs', color: t.color.muted },
  highlighted: { borderColor: t.color.accent, boxShadow: ['ring-4', 'ring-accent/15'] },
})

export const cardRecipe = tx.slotRecipe({
  slots: ['root', 'title', 'hint'],
  base: { root: card.root, title: card.title, hint: card.hint },
  variants: { highlighted: { true: { root: card.highlighted }, false: {} } },
  defaultVariants: { highlighted: false },
})

// What callers may change on a card: its width and its background.
export const cardXstyle = tx.defineStyleContract('workspace/Card.xstyle', {
  keys: ['width', 'backgroundColor'],
})
`

const WORKSPACE_APP = `import { useState } from 'react'
import { tx } from '@tailwind-x/core'
import { sunset, theme, tokens as t } from './design'
import { buttonRecipe, cardRecipe, cardXstyle } from './ui'

type Mode = 'light' | 'dark' | 'system'

// A runtime value: one static utility, the number travels in \`style\`.
const quota = tx.css.variable('width', { name: 'quota' })
// A custom condition: style every direct list item from the list.
const rows = tx.condition('[&>li]')

const styles = tx.create({
  page: {
    display: 'grid',
    gap: 'gap-4',
    minHeight: 'min-h-screen',
    alignContent: 'content-start',
    padding: 'p-6',
    backgroundColor: t.color.canvas,
    $md: { gridTemplateColumns: 'grid-cols-2', alignItems: 'items-start' },
  },
  toolbar: { display: 'flex', flexWrap: 'flex-wrap', gap: 'gap-2', $md: { gridColumn: 'col-span-2' } },
  members: {
    display: 'grid',
    [rows]: { display: 'flex', alignItems: 'items-center', gap: 'gap-3', padding: 'py-2' },
  },
  // \`group\` marks the row; the action reacts to hovering the whole row.
  member: { utilities: 'group', borderWidth: 'border-t', borderColor: t.color.line, $first: { borderWidth: 'border-t-0' } },
  name: { overflow: 'truncate', flex: 'flex-1', fontSize: 'text-sm' },
  invite: { opacity: 'opacity-0', $groupHover: { opacity: 'opacity-100' }, $focusVisible: { opacity: 'opacity-100' } },
  track: { height: 'h-2', width: 'w-40', overflow: 'overflow-hidden', borderRadius: 'rounded-full', backgroundColor: t.color.accentSoft },
  fill: { height: 'h-full', width: quota.ref, backgroundColor: t.color.accent, transitionProperty: 'transition-[width]' },
  full: { backgroundColor: 'bg-red-500' },
})

// The caller's style, built with the card's contract: a key it does not
// list fails the build.
const usageCard = cardXstyle.style({ $md: { width: 'w-full' } })

const PEOPLE = ['Ada Lovelace', 'Grace Hopper', 'Katherine Johnson', 'Margaret Hamilton']

export function App() {
  const [mode, setMode] = useState<Mode>('light')
  const [accent, setAccent] = useState(false)
  const [seats, setSeats] = useState(3)
  const members = cardRecipe()
  const usage = cardRecipe({ highlighted: seats >= 4 })
  return (
    <main {...theme.attrs(mode)} data-probe="root">
      <div {...(accent ? sunset.attrs() : {})} {...tx.props(styles.page)}>
        <div {...tx.props(styles.toolbar)}>
          {(['light', 'dark', 'system'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
              {...tx.props(buttonRecipe({ intent: mode === value ? 'soft' : 'quiet', size: 'sm' }))}
            >
              {value}
            </button>
          ))}
          <button type="button" onClick={() => setAccent(!accent)} {...tx.props(buttonRecipe({ intent: 'quiet', size: 'sm' }))}>
            {accent ? 'Default accent' : 'Sunset accent'}
          </button>
        </div>
        <section {...tx.props(members.root)} data-probe="card">
          <h2 {...tx.props(members.title)}>Members</h2>
          <ul {...tx.props(styles.members)}>
            {PEOPLE.slice(0, seats).map((name) => (
              <li key={name} {...tx.props(styles.member)}>
                <span {...tx.props(styles.name)} data-probe="name">{name}</span>
                <button type="button" {...tx.props(buttonRecipe({ intent: 'quiet', size: 'sm' }), styles.invite)}>
                  Resend
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            data-probe="add"
            disabled={seats >= PEOPLE.length}
            onClick={() => setSeats(seats + 1)}
            {...tx.props(buttonRecipe({ wide: true }))}
          >
            Add member
          </button>
        </section>
        <section {...tx.props(usage.root, usageCard)}>
          <h2 {...tx.props(usage.title)}>Seats</h2>
          <div {...tx.props(styles.track)}>
            <div data-probe="fill" {...tx.props(styles.fill, seats >= 4 && styles.full, quota.set(\`\${(seats / 4) * 100}%\`))} />
          </div>
          <p {...tx.props(usage.hint)}>{seats} of 4 seats used</p>
        </section>
      </div>
    </main>
  )
}
`

export const workspace: Template = {
    id: 'workspace',
    title: 'Team workspace',
    summary: 'A small app that uses most of the API together.',
    open: 'src/App.tsx',
    apis: [
        'tx.defineTokens',
        'tx.createTheme (builder)',
        't.native',
        'tx.createThemeOverride',
        'theme.attrs',
        'tx.create',
        'tx.style',
        'tx.recipe',
        'tx.slotRecipe',
        'tx.member',
        'tx.condition',
        'tx.defineStyleContract',
        'contract.style',
        'tx.css.variable',
        'utilities',
        '$groupHover',
        '$md',
    ],
    probes: [
        {
            selector: '[data-probe=card]',
            property: 'backgroundColor',
            value: 'rgb(255, 255, 255)',
        },
        {
            selector: '[data-probe=add]',
            property: 'backgroundColor',
            value: 'rgb(79, 70, 229)',
        },
        {
            selector: '[data-probe=add]',
            property: 'paddingLeft',
            value: '14px',
        },
        {
            selector: '[data-probe=fill]',
            property: 'width',
            value: '120px',
        },
        {
            selector: '[data-probe=name]',
            property: 'textOverflow',
            value: 'ellipsis',
        },
    ],
    files: project(
        { 'src/App.tsx': WORKSPACE_APP, 'src/ui.ts': WORKSPACE_UI },
        WORKSPACE_DESIGN
    ),
}
