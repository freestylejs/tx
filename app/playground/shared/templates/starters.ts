// The small templates: one style object, variants, a runtime value, plain
// Tailwind without tokens, and a build that is rejected on purpose.
import { project } from './common.ts'
import type { Template } from './types.ts'

export const hello: Template = {
    id: 'hello',
    title: 'Hello',
    summary: 'One style object, compiled to Tailwind classes.',
    open: 'src/App.tsx',
    apis: [
        'tx.create',
        'tx.props',
        'tx.defineTokens',
        'tx.createTheme',
        'theme.attrs',
    ],
    probes: [
        { selector: 'article', property: 'paddingTop', value: '24px' },
        { selector: 'h1', property: 'color', value: 'rgb(49, 94, 251)' },
    ],
    files: project({
        'src/App.tsx': `import { tx } from '@tailwind-x/core'
import { theme, tokens } from './design'

const styles = tx.create({
  card: {
    display: 'grid',
    gap: 'gap-2',
    maxWidth: 'max-w-sm',
    margin: 'm-10',
    padding: 'p-6',
    borderRadius: tokens.radius.panel,
    backgroundColor: tokens.color.surface,
    color: tokens.color.foreground,
    boxShadow: 'shadow-lg',
  },
  title: { fontSize: 'text-xl', fontWeight: 'font-semibold', color: tokens.color.accent },
  body: { opacity: 'opacity-80' },
})

export function App() {
  return (
    <main {...theme.attrs('system')}>
      <article {...tx.props(styles.card)}>
        <h1 {...tx.props(styles.title)}>Hello, tailwind-x</h1>
        <p {...tx.props(styles.body)}>
          Edit a value and watch the Pipeline tab: the CSS entry is replaced without a reload.
        </p>
      </article>
    </main>
  )
}
`,
    }),
}

export const variants: Template = {
    id: 'variants',
    title: 'Variants',
    summary: 'Hover, breakpoints and custom conditions as typed keys.',
    open: 'src/App.tsx',
    apis: ['tx.create', 'tx.props', 'tx.condition', '$hover', '$md'],
    probes: [
        { selector: 'li', property: 'paddingTop', value: '16px' },
        { selector: 'li', property: 'borderTopLeftRadius', value: '8px' },
    ],
    files: project({
        'src/App.tsx': `import { tx } from '@tailwind-x/core'

const children = tx.condition('[&>li]')

const styles = tx.create({
  list: {
    display: 'grid',
    gap: 'gap-3',
    padding: 'p-8',
    $md: { gridTemplateColumns: 'grid-cols-3' },
    [children]: {
      padding: 'p-4',
      borderRadius: 'rounded-lg',
      backgroundColor: 'bg-slate-100',
    },
  },
  item: {
    $hover: { backgroundColor: 'bg-sky-100', color: 'text-sky-900' },
    $md: { $hover: { backgroundColor: 'bg-sky-200' } },
  },
})

export function App() {
  return (
    <ul {...tx.props(styles.list)}>
      {['Hover me', 'Resize the preview', 'Variants nest'].map((label) => (
        <li key={label} {...tx.props(styles.item)}>
          {label}
        </li>
      ))}
    </ul>
  )
}
`,
    }),
}

export const dynamic: Template = {
    id: 'dynamic',
    title: 'Dynamic values',
    summary: 'Conditional merging and a runtime CSS variable.',
    open: 'src/App.tsx',
    apis: ['tx.create', 'tx.props', 'tx.css.variable', 'variable.set'],
    probes: [
        {
            selector: '[data-probe=fill]',
            property: 'width',
            value: '156.797px',
        },
    ],
    files: project({
        'src/App.tsx': `import { useState } from 'react'
import { tx } from '@tailwind-x/core'

const width = tx.css.variable('width', { name: 'meter' })

const styles = tx.create({
  panel: { display: 'grid', gap: 'gap-4', maxWidth: 'max-w-md', margin: 'm-10' },
  track: { height: 'h-3', borderRadius: 'rounded-full', backgroundColor: 'bg-slate-200', overflow: 'overflow-hidden' },
  fill: { height: 'h-full', width: width.ref, backgroundColor: 'bg-emerald-500' },
  warning: { backgroundColor: 'bg-amber-500' },
  button: { padding: ['px-3', 'py-1.5'], borderRadius: 'rounded-md', backgroundColor: 'bg-slate-900', color: 'text-white' },
})

export function App() {
  const [value, setValue] = useState(35)
  const fill = tx.props(styles.fill, value > 70 && styles.warning, width.set(\`\${value}%\`))
  return (
    <section {...tx.props(styles.panel)}>
      <div {...tx.props(styles.track)}>
        <div data-probe="fill" {...fill} />
      </div>
      <button type="button" {...tx.props(styles.button)} onClick={() => setValue((value + 20) % 120)}>
        {value}%
      </button>
    </section>
  )
}
`,
    }),
}

export const tokenless: Template = {
    id: 'tokenless',
    title: 'No tokens',
    summary: 'Typed Tailwind without a token contract.',
    open: 'src/App.tsx',
    apis: ['tx.create', 'tx.props', '$dark', '$hover'],
    probes: [
        {
            selector: '[data-probe=card]',
            property: 'backgroundColor',
            value: 'rgb(255, 255, 255)',
        },
        {
            selector: '[data-probe=card]',
            property: 'borderTopLeftRadius',
            value: '16px',
        },
    ],
    files: project(
        {
            'src/App.tsx': `import { tx } from '@tailwind-x/core'

// No tokens and no theme: the entry is plain Tailwind, typed. \`$dark\` is
// Tailwind's own \`dark:\` variant, which follows the system color scheme.
const styles = tx.create({
  card: {
    display: 'grid',
    gap: 'gap-2',
    maxWidth: 'max-w-sm',
    margin: 'm-10',
    padding: 'p-6',
    borderRadius: 'rounded-2xl',
    backgroundColor: 'bg-white',
    color: 'text-slate-900',
    boxShadow: ['shadow-sm', 'ring-1', 'ring-slate-900/5'],
    $dark: { backgroundColor: 'bg-slate-900', color: 'text-slate-100' },
  },
  title: { fontSize: 'text-lg', fontWeight: 'font-semibold', letterSpacing: 'tracking-tight' },
  body: { fontSize: 'text-sm', color: 'text-slate-600', $dark: { color: 'text-slate-400' } },
  link: { color: 'text-sky-600', textDecorationLine: 'underline', textUnderlineOffset: 'underline-offset-4', $hover: { color: 'text-sky-500' } },
})

export function App() {
  return (
    <article data-probe="card" {...tx.props(styles.card)}>
      <h1 {...tx.props(styles.title)}>No tokens required</h1>
      <p {...tx.props(styles.body)}>
        Start with <code>tx.create</code> and Tailwind classes. Add a token contract when the design needs one.
      </p>
      <a href="#tokens" {...tx.props(styles.link)}>
        Tokens and themes
      </a>
    </article>
  )
}
`,
        },
        null
    ),
}

export const boundary: Template = {
    id: 'boundary',
    title: 'Diagnostics',
    summary:
        'A class under the wrong key, reported at its source. Fix it to recover.',
    open: 'src/App.tsx',
    apis: ['tx.create', 'tx.props', 'TX1203'],
    probes: [],
    files: project({
        'src/App.tsx': `import { tx } from '@tailwind-x/core'

// \`color\` holds text-color classes. The engine rejects this build, keeps the
// last good CSS, and names the key the class belongs to. Change it to 'text-red-600'.
const styles = tx.create({
  alert: { padding: 'p-6', margin: 'm-10', color: 'bg-red-600' },
})

export function App() {
  return <p {...tx.props(styles.alert)}>Contracts are checked at build time.</p>
}
`,
    }),
}
