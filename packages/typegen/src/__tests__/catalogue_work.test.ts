import { keyClassGroups, keyRoots } from '@tailwind-x/model'
import { expect, test, vi } from 'vitest'
import { Catalogue } from '../catalogue.ts'
import { ContractRenderer } from '../contract_renderer.ts'
import { KeyFormTable } from '../key_forms.ts'
import { leadOf } from '../text.ts'
import { ThemeRenderer } from '../tokens.ts'
import { Typegen } from '../typegen.ts'
import { ValueSetPool } from '../value_sets.ts'
import {
    EDGES,
    recordedAnswers,
    referenceTheme,
    summaryOf,
} from './support/fixtures.ts'

test('planning and rendering classify each catalogue class only once', () => {
    const summary = summaryOf('4.0.0')
    const theme = referenceTheme('4.0.0')
    const typegen = new Typegen()
    const classify = vi.spyOn(Catalogue.prototype, 'formOf')
    try {
        typegen.plan(summary, theme)
        typegen.catalogue(summary, recordedAnswers('4.0.0'), theme)
        const names = new Set(
            summary.classes
                .filter((entry) => entry.key !== null)
                .map((entry) => entry.name)
        )
        const classified = classify.mock.calls
            .map(([name]) => name)
            .filter((name) => names.has(name))
        expect(classified.length).toBe(names.size)
    } finally {
        classify.mockRestore()
    }
})

test('a planned catalogue never retains another render’s probe answers', () => {
    const summary = summaryOf('4.0.0')
    const theme = referenceTheme('4.0.0')
    const answers = recordedAnswers('4.0.0')
    const typegen = new Typegen()
    typegen.plan(summary, theme)
    const first = typegen.catalogue(summary, answers, theme)
    const rejected = { ...answers, key: () => null, admission: () => null }
    typegen.plan(summary, theme)
    const next = typegen.catalogue(summary, rejected, theme)
    expect(next).toEqual(new Typegen().catalogue(summary, rejected, theme))
    expect(next.files).not.toEqual(first.files)
    expect(typegen.catalogue(summary, answers, theme)).toEqual(first)
})

test('form planning does not ask the provider for a known catalogue spelling', () => {
    const summary = summaryOf('4.3.3')
    const catalogue = new Catalogue(summary)
    const forms = new KeyFormTable(catalogue)
    expect(catalogue.hasClass('w-1/2')).toBe(true)
    expect(forms.probes().filter((name) => catalogue.hasClass(name))).toEqual(
        []
    )
    const answerKey = recordedAnswers('4.3.3').key
    const keys = vi.fn<typeof answerKey>(answerKey)
    forms.answer(keys)
    expect(keys.mock.calls.some(([name]) => name === 'w-1/2')).toBe(false)
})

test('the contract renderer reads each probe admission once', () => {
    const summary = summaryOf('4.0.0')
    const theme = referenceTheme('4.0.0')
    const answers = recordedAnswers('4.0.0')
    const admission = vi.fn<typeof answers.admission>(answers.admission)
    const typegen = new Typegen()
    typegen.plan(summary, theme)
    typegen.catalogue(summary, { ...answers, admission }, theme)
    const names = admission.mock.calls.map(([name]) => name)
    expect(names.length).toBeGreaterThan(0)
    expect(names.length).toBe(new Set(names).size)
})

test('the catalogue render reads each form probe key once', () => {
    const summary = summaryOf('4.3.3')
    const theme = referenceTheme('4.3.3')
    const answers = recordedAnswers('4.3.3')
    const key = vi.fn<typeof answers.key>(answers.key)
    const typegen = new Typegen()
    typegen.plan(summary, theme)
    typegen.catalogue(summary, { ...answers, key }, theme)
    const names = key.mock.calls.map(([name]) => name)
    expect(names.length).toBeGreaterThan(0)
    expect(names.length).toBe(new Set(names).size)
})

test('form planning classifies each shared modifier list once', () => {
    const summary = summaryOf('4.3.3')
    const list = [...summary.modifierLists].sort(
        (left, right) => right.length - left.length
    )[0]
    if (list === undefined || list.length < 2)
        throw new Error('Expected a shared modifier list')
    let reads = 0
    const tracked = new Proxy(list, {
        get(target, property, receiver) {
            if (typeof property === 'string' && /^[1-9]\d*$/u.test(property))
                reads++
            return Reflect.get(target, property, receiver)
        },
    })
    const forms = new KeyFormTable(
        new Catalogue({
            ...summary,
            modifierLists: summary.modifierLists.map((modifiers) =>
                modifiers === list ? tracked : modifiers
            ),
        })
    )
    expect(forms.modifierFamilies.length).toBeGreaterThan(0)
    expect(reads).toBe(list.length - 1)
})

test('modifier domains share one inventory of their finite bases', () => {
    const catalogue = new Catalogue(summaryOf('4.3.3'))
    const answers = recordedAnswers('4.3.3')
    const forms = new KeyFormTable(catalogue).answer(answers.key)
    const family = forms.modifierFamilies.find(
        (entry) => entry.namedForms.length > 5 && entry.members.length > 1
    )
    if (family === undefined)
        throw new Error('Expected a named modifier family')
    const members = family.members
    let visits = 0
    Object.defineProperty(family, 'members', {
        value: new Proxy(members, {
            get(target, property, receiver) {
                if (typeof property === 'string' && /^\d+$/u.test(property))
                    visits++
                return Reflect.get(target, property, receiver)
            },
        }),
    })
    const renderer = new ContractRenderer(
        catalogue,
        forms,
        answers,
        [],
        new ThemeRenderer(referenceTheme('4.3.3').surface, false),
        { splitByDomain: false, documentation: false, arbitrary: true },
        new ValueSetPool()
    )
    expect(renderer.render([], (key) => key)).toContain('type TxModifierBase')
    expect(visits).toBe(members.length)
})

/** Independently enumerate every spelling boundary, not just the longest root. */
function expectedRoots(catalogue: Catalogue, name: string): string[] {
    const bare = name.slice(leadOf(catalogue.summary.prefix).length)
    const roots: string[] = []
    for (let at = 1; at <= bare.length; at++) {
        if (at < bare.length && bare[at] !== '-' && bare[at] !== '/') continue
        const root = bare.slice(0, at)
        if (catalogue.roots.has(root)) roots.push(root)
    }
    return roots
}

test.each(EDGES)(
    'known roots match every catalogue and probe spelling on %s',
    (edge) => {
        const summary = summaryOf(edge)
        for (const prefix of [null, 'tw']) {
            const lead = leadOf(prefix)
            const catalogue = new Catalogue({
                ...summary,
                prefix,
                classes: summary.classes.map((entry) => ({
                    ...entry,
                    name: lead + entry.name,
                })),
            })
            const mismatches = []
            for (const item of catalogue.classes) {
                const actual = catalogue.matchingRoots(item.name, item.form)
                const expected = expectedRoots(catalogue, item.name)
                if (actual.join('\u0000') !== expected.join('\u0000'))
                    mismatches.push(item.name)
            }
            for (const name of new KeyFormTable(catalogue).probes()) {
                const actual = catalogue.matchingRoots(
                    name,
                    catalogue.formOf(name)
                )
                const expected = expectedRoots(catalogue, name)
                if (actual.join('\u0000') !== expected.join('\u0000'))
                    mismatches.push(name)
            }
            expect(mismatches).toEqual([])
        }
    }
)

test.each(EDGES)('shared class roots preserve model grouping on %s', (edge) => {
    const summary = summaryOf(edge)
    for (const prefix of [null, 'tw']) {
        const lead = leadOf(prefix)
        const input = {
            ...summary,
            prefix,
            classes: summary.classes.map((entry) => ({
                ...entry,
                name: lead + entry.name,
            })),
        }
        const catalogue = new Catalogue(input)
        expect(catalogue.keyRoots).toEqual(keyRoots(input))
        const groups = keyClassGroups(input)
        for (const [key, expected] of groups)
            expect(catalogue.groupsOf(key)).toEqual(expected)
    }
})

test('catalogue classes without modifiers share an immutable empty list', () => {
    const summary = summaryOf('4.0.0')
    const name = summary.classes.find(
        (entry) => entry.key !== null && entry.modifiers === null
    )?.name
    expect(name).toBeDefined()
    const catalogue = new Catalogue(summary)
    const item = catalogue.classes.find((entry) => entry.name === name)
    expect(item?.modifiers).toEqual([])
    expect(Object.isFrozen(item?.modifiers)).toBe(true)
})

test('observations do not index classes that cannot match an open form', () => {
    const summary = summaryOf('4.0.0')
    const catalogue = new Catalogue(summary)
    const closed = new Set(
        catalogue.classes
            .filter(
                ({ name, form }) =>
                    !name.includes('/') &&
                    form?.value !== null &&
                    !/^\d+(?:\.\d+)?%?$/u.test(form?.value ?? '')
            )
            .map(({ name }) => name)
    )
    expect(closed.size).toBeGreaterThan(1000)
    const index = vi.spyOn(Catalogue.prototype, 'matchingRoots')
    try {
        const typegen = new Typegen()
        typegen.plan(summary, referenceTheme('4.0.0'))
        typegen.catalogue(
            summary,
            recordedAnswers('4.0.0'),
            referenceTheme('4.0.0')
        )
        expect(
            index.mock.calls.filter(([name]) => closed.has(name))
        ).toHaveLength(0)
    } finally {
        index.mockRestore()
    }
})

test('overlapping modifier bases and longer roots remain observations', () => {
    const catalogue = new Catalogue({
        ...summaryOf('4.0.0'),
        classes: [],
        namespaces: ['foo', 'foo-bar', 'foo-bar/x', 'foo-bar/x-y', '-foo'].map(
            (root) => ({
                root,
                groups: [],
                paired: true,
            })
        ),
    })
    for (const name of ['foo/bar', 'foo-bar/50', 'foo-bar/x-y-1', '-foo-3/4']) {
        expect(catalogue.matchingRoots(name, catalogue.formOf(name))).toEqual(
            expectedRoots(catalogue, name)
        )
    }
})
