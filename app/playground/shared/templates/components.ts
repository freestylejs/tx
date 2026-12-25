// The component templates: a recipe, a slot recipe, a style contract and
// styles passed around as values.
import { project } from './common.ts'
import type { Template } from './types.ts'

export const recipe: Template = {
    id: 'recipe',
    title: 'Recipe',
    summary: 'Variants, compound variants and defaults for a button.',
    open: 'src/button.ts',
    apis: [
        'tx.create',
        'tx.recipe',
        'compoundVariants',
        'defaultVariants',
        'tx.className',
    ],
    probes: [
        {
            selector: '[data-probe=default]',
            property: 'paddingLeft',
            value: '10px',
        },
        {
            selector: '[data-probe=large]',
            property: 'paddingLeft',
            value: '20px',
        },
        {
            selector: '[data-probe=large]',
            property: 'fontSize',
            value: '16px',
        },
    ],
    files: project({
        'src/button.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({
  base: {
    display: 'inline-flex',
    alignItems: 'items-center',
    gap: 'gap-2',
    borderRadius: 'rounded-md',
    fontWeight: 'font-medium',
    transitionProperty: 'transition-colors',
  },
  solid: { backgroundColor: 'bg-slate-900', color: 'text-white', $hover: { backgroundColor: 'bg-slate-700' } },
  outline: { borderWidth: 'border', borderColor: 'border-slate-300', color: 'text-slate-900', $hover: { backgroundColor: 'bg-slate-50' } },
  small: { padding: ['px-2.5', 'py-1'], fontSize: 'text-sm' },
  large: { padding: ['px-5', 'py-2.5'], fontSize: 'text-base' },
  loud: { boxShadow: 'shadow-md' },
})

export const button = tx.recipe({
  base: styles.base,
  variants: {
    tone: { solid: styles.solid, outline: styles.outline },
    size: { sm: styles.small, lg: styles.large },
  },
  compoundVariants: [{ when: { tone: 'solid', size: 'lg' }, use: styles.loud }],
  defaultVariants: { tone: 'solid', size: 'sm' },
})
`,
        'src/App.tsx': `import { tx } from '@tailwind-x/core'
import { button } from './button'

const layout = tx.create({ row: { display: 'flex', flexWrap: 'flex-wrap', gap: 'gap-3', padding: 'p-10' } })

export function App() {
  return (
    <div {...tx.props(layout.row)}>
      <button type="button" data-probe="default" className={tx.className(button())}>Default</button>
      <button type="button" data-probe="large" className={tx.className(button({ size: 'lg' }))}>Large solid</button>
      <button type="button" className={tx.className(button({ tone: 'outline', size: 'lg' }))}>Outline</button>
    </div>
  )
}
`,
    }),
}

export const slots: Template = {
    id: 'slots',
    title: 'Slot recipe',
    summary: 'One recipe styling several elements of a component.',
    open: 'src/card.ts',
    apis: ['tx.create', 'tx.slotRecipe', 'tx.props', 'defaultVariants'],
    probes: [
        {
            selector: '[data-probe=plain]',
            property: 'paddingTop',
            value: '20px',
        },
        {
            selector: '[data-probe=featured] h2',
            property: 'fontWeight',
            value: '600',
        },
    ],
    files: project({
        'src/card.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({
  root: { display: 'grid', gap: 'gap-2', padding: 'p-5', borderRadius: 'rounded-xl', borderWidth: 'border', borderColor: 'border-slate-200' },
  title: { fontWeight: 'font-semibold', color: 'text-slate-900' },
  meta: { fontSize: 'text-sm', color: 'text-slate-500' },
  featuredRoot: { borderColor: 'border-indigo-400', backgroundColor: 'bg-indigo-50' },
  featuredTitle: { color: 'text-indigo-900' },
})

export const card = tx.slotRecipe({
  slots: ['root', 'title', 'meta'],
  base: { root: styles.root, title: styles.title, meta: styles.meta },
  variants: {
    emphasis: {
      plain: {},
      featured: { root: styles.featuredRoot, title: styles.featuredTitle },
    },
  },
  defaultVariants: { emphasis: 'plain' },
})
`,
        'src/App.tsx': `import { tx } from '@tailwind-x/core'
import { card } from './card'

const layout = tx.create({ stack: { display: 'grid', maxWidth: 'max-w-md', gap: 'gap-4', padding: 'p-10' } })

function Card({ title, meta, featured = false }: { title: string; meta: string; featured?: boolean }) {
  const slots = card({ emphasis: featured ? 'featured' : 'plain' })
  return (
    <article data-probe={featured ? 'featured' : 'plain'} {...tx.props(slots.root)}>
      <h2 {...tx.props(slots.title)}>{title}</h2>
      <p {...tx.props(slots.meta)}>{meta}</p>
    </article>
  )
}

export function App() {
  return (
    <div {...tx.props(layout.stack)}>
      <Card title="Plain" meta="Default variant" />
      <Card title="Featured" meta="Two slots change together" featured />
    </div>
  )
}
`,
    }),
}

export const contracts: Template = {
    id: 'contracts',
    title: 'Style contracts',
    summary: 'A component that accepts only the keys it allows.',
    open: 'src/field.tsx',
    apis: [
        'tx.create',
        'tx.defineStyleContract',
        'contract.style',
        'tx.Infer',
        '$focusVisible',
        '$md',
    ],
    probes: [
        {
            selector: '[data-probe=default]',
            property: 'width',
            value: '448px',
        },
        {
            selector: '[data-probe=narrow]',
            property: 'width',
            value: '256px',
        },
        {
            selector: '[data-probe=danger]',
            property: 'paddingLeft',
            value: '12px',
        },
    ],
    files: project({
        'src/field.tsx': `import type { InputHTMLAttributes } from 'react'
import { tx } from '@tailwind-x/core'

// A component's extension point: callers may recolor the input and set its
// width, and nothing else. Spacing, type and focus stay the component's.
export const fieldXstyle = tx.defineStyleContract('contracts/Field.xstyle', {
  keys: ['backgroundColor', 'borderColor', 'color', 'width'],
})

export type FieldXstyle = tx.Infer<typeof fieldXstyle>

const styles = tx.create({
  input: {
    display: 'block',
    width: 'w-full',
    padding: ['px-3', 'py-2'],
    borderWidth: 'border',
    borderColor: 'border-slate-300',
    borderRadius: 'rounded-md',
    fontSize: 'text-sm',
    $focusVisible: { outlineWidth: 'outline-2', outlineColor: 'outline-sky-500' },
  },
})

export function Field({ xstyle, ...rest }: { readonly xstyle?: FieldXstyle } & InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} {...tx.props(styles.input, xstyle)} />
}
`,
        'src/App.tsx': `import { tx } from '@tailwind-x/core'
import { Field, fieldXstyle } from './field'

// \`style\` builds a value against the contract. Add a key the contract does
// not list, such as \`padding: 'p-8'\`, and the build fails with its location.
const narrow = fieldXstyle.style({ width: 'w-48', $md: { width: 'w-64' } })
const danger = fieldXstyle.style({ borderColor: 'border-red-500', backgroundColor: 'bg-red-50' })

const layout = tx.create({ form: { display: 'grid', gap: 'gap-3', maxWidth: 'max-w-md', margin: 'm-10' } })

export function App() {
  return (
    <form {...tx.props(layout.form)}>
      <Field aria-label="Default" placeholder="Default field" data-probe="default" />
      <Field aria-label="Narrow" placeholder="Narrow field" xstyle={narrow} data-probe="narrow" />
      <Field aria-label="Invalid" placeholder="Invalid field" xstyle={danger} data-probe="danger" />
    </form>
  )
}
`,
    }),
}

export const composition: Template = {
    id: 'composition',
    title: 'Composition',
    summary: 'Styles as values: props, helpers, group and peer.',
    open: 'src/App.tsx',
    apis: [
        'TxStyleHandle props',
        'tx.create',
        'tx.compose',
        'tx.style',
        'tx.className',
        'utilities',
        '$peerChecked',
        '$groupHover',
    ],
    probes: [
        {
            selector: '[data-probe=task-1]',
            property: 'borderTopColor',
            value: 'oklch(0.828 0.189 84.429)',
        },
        {
            selector: '[data-probe=task-2]',
            property: 'borderTopColor',
            value: 'oklch(0.929 0.013 255.508)',
        },
        {
            selector: '[data-probe=classname]',
            property: 'fontSize',
            value: '12px',
        },
    ],
    files: project({
        'src/styles.ts': `import { tx } from '@tailwind-x/core'

export const list = tx.create({
  root: { display: 'grid', gap: 'gap-2', maxWidth: 'max-w-md', margin: 'm-10' },
  item: {
    // \`group\` marks the item, \`peer\` the checkbox: siblings and children
    // react to their state without JavaScript.
    utilities: 'group',
    display: 'flex',
    alignItems: 'items-center',
    gap: 'gap-3',
    padding: ['px-3', 'py-2'],
    borderRadius: 'rounded-lg',
    borderWidth: 'border',
    borderColor: 'border-slate-200',
    $hover: { backgroundColor: 'bg-slate-50' },
  },
  check: { utilities: 'peer' },
  label: {
    flex: 'flex-1',
    fontSize: 'text-sm',
    $peerChecked: { color: 'text-slate-400', textDecorationLine: 'line-through' },
  },
  note: { lineClamp: 'line-clamp-1', fontSize: 'text-xs', color: 'text-slate-500' },
  remove: { opacity: 'opacity-0', color: 'text-red-600', fontSize: 'text-xs', $groupHover: { opacity: 'opacity-100' } },
  urgent: { borderColor: 'border-amber-400', backgroundColor: 'bg-amber-50' },
  done: { opacity: 'opacity-60' },
})

// A helper returns a style; callers branch on data, not on class strings.
export function tone(priority: 'normal' | 'urgent') {
  return priority === 'urgent' ? list.urgent : null
}
`,
        'src/App.tsx': `import { useState } from 'react'
import { type TxStyleHandle, tx } from '@tailwind-x/core'
import { list, tone } from './styles'

type Task = { id: number; title: string; note: string; priority: 'normal' | 'urgent' }

const TASKS: Task[] = [
  { id: 1, title: 'Ship the release notes', note: 'Draft is in the shared folder, waiting on two reviews.', priority: 'urgent' },
  { id: 2, title: 'Rotate the API keys', note: 'Calendar reminder for the first of the month.', priority: 'normal' },
  { id: 3, title: 'Book the offsite', note: 'Three venues shortlisted.', priority: 'normal' },
]

// A style is a value: a component takes one as a prop and merges it last.
function Row({ task, xstyle }: { task: Task; xstyle?: TxStyleHandle }) {
  const [done, setDone] = useState(false)
  return (
    <li data-probe={\`task-\${task.id}\`} {...tx.props(list.item, tone(task.priority), done && list.done, xstyle)}>
      <input type="checkbox" aria-label={task.title} checked={done} onChange={() => setDone(!done)} {...tx.props(list.check)} />
      <div {...tx.props(list.label)}>
        {task.title}
        <p {...tx.props(list.note)}>{task.note}</p>
      </div>
      <button type="button" {...tx.props(list.remove)}>Remove</button>
    </li>
  )
}

// Composition resolves once; \`tx.className\` gives a plain string for APIs
// that want one.
const lifted = tx.style({ boxShadow: 'shadow-md' })
const highlighted = tx.compose(list.urgent, lifted)

export function App() {
  return (
    <ul {...tx.props(list.root)}>
      {TASKS.map((task) => (
        <Row key={task.id} task={task} xstyle={task.id === 3 ? highlighted : undefined} />
      ))}
      <li data-probe="classname" className={tx.className(list.note)}>
        {tx.className(highlighted)}
      </li>
    </ul>
  )
}
`,
    }),
}
