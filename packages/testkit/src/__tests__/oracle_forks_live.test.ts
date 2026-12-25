/**
 * The universe oracle on Tailwinds that hide a class from their completion list in shapes no release has used yet. Each
 * fork adds a branch to `filter` that takes the names of a table at the top of the bundle.
 */
import fs from 'node:fs'
import { describe, expect, test } from 'vitest'
import { type Edge, edgePackage, tempProject } from '../edge_project.ts'
import { type Fork, forkedTailwind } from '../forked_tailwind.ts'
import { InstalledTailwind, UniverseOracle } from '../oracle/index.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const SCOPE = { kind: 'roots', roots: ['filter'] } as const

const forked = (directory: string, fork: Fork): InstalledTailwind =>
    new InstalledTailwind(forkedTailwind(directory, fork))

const sheetOf = (install: InstalledTailwind, css: string) => ({
    base: install.directory,
    css,
})

/** A table of the names an expression gives. */
const tableOf = (names: string): string =>
    `Object.fromEntries(${names}.map((name)=>[name,1]))`

for (const edge of EDGES)
    describe(
        `the universe oracle on forks of Tailwind ${edge}`,
        { timeout: 240_000 },
        () => {
            const directory = edgePackage(edge, 'tailwindcss')
            const stock = new InstalledTailwind(directory)

            test('names a table holds are in the universe: written, inherited by every object, assembled', async () => {
                const install = forked(directory, {
                    table: `var FRESH=new Map([["fork-literal",1],["constructor",2],...["matte","gloss"].map((finish)=>[["bleach",finish].join("-"),3])]);`,
                    takes: 'FRESH.has(value)',
                })
                const { classes } = await new UniverseOracle(install).classes(
                    sheetOf(install, '@import "tailwindcss";\n'),
                    SCOPE
                )
                expect(classes.get('filter-fork-literal')?.sources).toEqual([
                    'bundle',
                ])
                expect(classes.get('filter-constructor')?.sources).toContain(
                    'bundle'
                )
                for (const name of [
                    'filter-bleach-matte',
                    'filter-bleach-gloss',
                ])
                    expect(classes.get(name)?.sources).toEqual(['held'])
                const { classes: plain } = await new UniverseOracle(
                    stock
                ).classes(sheetOf(stock, '@import "tailwindcss";\n'), SCOPE)
                for (const name of [
                    'filter-fork-literal',
                    'filter-constructor',
                    'filter-bleach-matte',
                ])
                    expect(plain.has(name)).toBe(false)
            })

            test('names are in the universe however V8 holds them: joined, grown, cut, captured, in whatever holds them', async () => {
                const install = forked(directory, {
                    table: [
                        'import { basename as FRESH_BASE } from "node:path";',
                        'var FRESH_CUT=(text)=>text.slice(2);',
                        'var FRESH=[...["gallery","studio"].map((finish)=>({slug:"oxidized-coating-"+finish})),',
                        '{slug:["grown"].reduce((name)=>{for(let at=0;at<30;at++)name+="-"+at;return name},"grown")},',
                        '{slug:FRESH_CUT("//weathered-patina-finish")},',
                        '{slug:"first:burnished-copper-tone".split(":")[1]},',
                        '{slug:/([a-z-]+)$/u.exec("0:hammered-pewter-look")[1]},',
                        '{slug:/\\/(?<slug>[a-z-]+)\\.css$/u.exec("./tone/patina-overcast-walnut.css").groups.slug},',
                        '{slug:FRESH_BASE("./tone/limewashed-cedar-plank.css",".css")},',
                        '{slug:"lacquered-"+FRESH_CUT("//mahogany-veneer")},',
                        '{slug:"~brushed-titanium-sheen".replace("~","")}];',
                        'var FRESH_MAP=new Map([[FRESH_CUT("//in-a-map-as-a-key"),FRESH_CUT("//in-a-map-as-a-value")]]);',
                        'var FRESH_SET=new Set([FRESH_CUT("//in-a-set-as-an-item")]);',
                        'var FRESH_NAME=FRESH_CUT("//in-a-variable-alone");',
                        'var FRESH_PRIVATE=new (class{#name=FRESH_CUT("//in-a-private-field");is(value){return this.#name===value}})();',
                        'var FRESH_HAS=((name)=>(value)=>name===value)(FRESH_CUT("//in-a-closure-of-its-own"));',
                    ].join('\n'),
                    takes: 'FRESH.some((preset)=>preset.slug===value)||FRESH_MAP.has(value)||[...FRESH_MAP.values()].includes(value)||FRESH_SET.has(value)||FRESH_NAME===value||FRESH_PRIVATE.is(value)||FRESH_HAS(value)',
                })
                const { classes } = await new UniverseOracle(install).classes(
                    sheetOf(install, '@import "tailwindcss";\n'),
                    SCOPE
                )
                const grown = Array.from({ length: 30 }, (_, at) => `-${at}`)
                const missing = [
                    'oxidized-coating-gallery',
                    'oxidized-coating-studio',
                    `grown${grown.join('')}`,
                    'weathered-patina-finish',
                    'burnished-copper-tone',
                    'hammered-pewter-look',
                    'patina-overcast-walnut',
                    'limewashed-cedar-plank',
                    'lacquered-mahogany-veneer',
                    'brushed-titanium-sheen',
                    'in-a-map-as-a-key',
                    'in-a-map-as-a-value',
                    'in-a-set-as-an-item',
                    'in-a-variable-alone',
                    'in-a-private-field',
                    'in-a-closure-of-its-own',
                ].filter(
                    (name) =>
                        classes
                            .get(`filter-${name}`)
                            ?.sources.includes('held') !== true
                )
                expect(missing).toEqual([])
            })

            test('a table built on first use is in the universe', async () => {
                const install = forked(directory, {
                    table: `var FRESH=null;`,
                    takes: `(FRESH??=new Set(["one","two"].map((part)=>["lazy",part].join("-")))).has(value)`,
                })
                const { classes } = await new UniverseOracle(install).classes(
                    sheetOf(install, '@import "tailwindcss";\n'),
                    SCOPE
                )
                expect(classes.get('filter-lazy-two')?.sources).toEqual([
                    'held',
                ])
            })

            test('a name a lookup joins to a beginning or an end is in the universe', async () => {
                const install = forked(directory, {
                    table: `var FRESH={"preset-smoked-glass":1,"aged-copper-finish":2};var FILLED=new Map();`,
                    // Also names a compile makes, behind a test of the length that only a short question gets through.
                    takes: [
                        'Object.hasOwn(FRESH,"preset-"+value)||Object.hasOwn(FRESH,`${value}-finish`)',
                        'value.length<=12&&new Set([["gel","amber"],["film","violet"]].map((parts)=>"filter-"+parts.join("-"))).has("filter-"+value)',
                        '[["cel","rose"],["foil","teal"]].map((parts)=>parts.join("-")).some((name)=>value.length===name.length&&`tone.${name}`===`tone.${value}`)',
                        // A table filled on its first miss, then looked in again.
                        'value.length<=12&&(FILLED.get("filter-"+value)??(FILLED.size===0&&[["sun","dial"],["moon","dust"]].forEach((parts)=>FILLED.set("filter-"+parts.join("-"),1)),FILLED.get("filter-"+value)))===1',
                    ].join('||'),
                })
                const { classes } = await new UniverseOracle(install).classes(
                    sheetOf(install, '@import "tailwindcss";\n'),
                    SCOPE
                )
                const missing = [
                    'smoked-glass',
                    'aged-copper',
                    'gel-amber',
                    'film-violet',
                    'cel-rose',
                    'foil-teal',
                    'sun-dial',
                    'moon-dust',
                ].filter((name) => !classes.has(`filter-${name}`))
                expect(missing).toEqual([])
            })

            test('names only a compile makes are in the universe: what the value is compared with or looked up among', async () => {
                /** Each way to look the value up, among names of its own. */
                const ways = [
                    (names: string) => `${names}.some((name)=>name===value)`,
                    (names: string) => `${names}.some((name)=>!(value!==name))`,
                    (names: string) => `${names}.includes(value)`,
                    (names: string) => `new Set(${names}).has(value)`,
                    (names: string) =>
                        `new Map(${names}.map((name)=>[name,1])).get(value)===1`,
                    (names: string) => `${tableOf(names)}[value]===1`,
                    (names: string) => `(value in ${tableOf(names)})`,
                    (names: string) => `Object.hasOwn(${tableOf(names)},value)`,
                    (names: string) =>
                        `${names}.some((name)=>{switch(value){case"none":return false;case name:return true}return false})`,
                    (names: string) =>
                        `Object.assign(Object.create(null),${tableOf(names)})[value]===1`,
                    (names: string) =>
                        `({table:Object.assign(Object.create(null),${tableOf(names)})})?.table?.[value]===1`,
                    (names: string) =>
                        `${names}.map((name)=>"preset."+name+"!").includes(\`preset.\${value}!\`)`,
                    // Behind a test of the length: the value asked about of each length gets through.
                    (names: string) =>
                        `${names}.some((name)=>value.length===name.length&&name===value)`,
                    (names: string) =>
                        `value.length<20&&new Set(${names}).has(value)`,
                ]
                const install = forked(directory, {
                    table: 'var FRESH=[["glass",["smoked","clear"]],["copper",["patina"]]];',
                    takes: ways
                        .map((way, at) =>
                            way(
                                `FRESH.flatMap(([family,kinds])=>kinds.map((kind)=>\`\${family}-\${kind}-way${at}\`))`
                            )
                        )
                        .join('||'),
                })
                const { classes } = await new UniverseOracle(install).classes(
                    sheetOf(install, '@import "tailwindcss";\n'),
                    SCOPE
                )
                const missing = ways.flatMap((_, at) =>
                    ['glass-smoked', 'glass-clear', 'copper-patina']
                        .map((name) => `filter-${name}-way${at}`)
                        .filter((name) => !classes.has(name))
                )
                expect(missing).toEqual([])
            })

            test('a name a lookup spells otherwise is in the universe: a point, a percentage', async () => {
                for (const [table, takes, end = ''] of [
                    [
                        'var FRESH={"optics-1_5":1,"optics-2_5":1};',
                        'value.includes(".")&&FRESH[value.replaceAll(".","_")]===1',
                    ],
                    [
                        'var FRESH=[["optics",["1","2"]]];',
                        'new Set(FRESH.flatMap(([family,kinds])=>kinds.map((kind)=>`--${family}-${kind}_5`))).has(`--${value.replaceAll(".","_")}`)',
                    ],
                    [
                        'var FRESH=[["optics",["1.5","2.5"]]];',
                        'value[value.length-1]==="%"&&FRESH.some(([family,kinds])=>kinds.some((kind)=>`${family}-${kind}`===value.slice(0,-1)))',
                        '%',
                    ],
                ] as const) {
                    const install = forked(directory, { table, takes })
                    const oracle = new UniverseOracle(install)
                    const sheet = sheetOf(install, '@import "tailwindcss";\n')
                    expect(await oracle.reads(sheet)).toEqual([])
                    const { classes } = await oracle.classes(sheet, SCOPE)
                    const missing = [
                        `filter-optics-1.5${end}`,
                        `filter-optics-2.5${end}`,
                    ].filter((name) => !classes.has(name))
                    expect({ takes, missing }).toEqual({ takes, missing: [] })
                }
            })

            test('a name a lookup repeats is in the universe', async () => {
                const install = forked(directory, {
                    table: 'var FRESH=new Map([["silver-haze/silver-haze",1],["copper-glint/copper-glint",1],["silver-haze/copper-glint",1]]);',
                    takes: 'FRESH.get(`${value}/${candidate.modifier?.value??value}`)===1',
                })
                const { classes } = await new UniverseOracle(install).classes(
                    sheetOf(install, '@import "tailwindcss";\n'),
                    SCOPE
                )
                expect(classes.has('filter-silver-haze')).toBe(true)
                expect(classes.has('filter-copper-glint')).toBe(true)
            })

            test('a name a binding or assignment looks up is in the universe', async () => {
                const install = forked(directory, {
                    table: 'var FRESH=[["gel",["amber","violet"]]];',
                    takes: [
                        `(()=>{let {[value]:preset}=${tableOf('FRESH.flatMap(([family,kinds])=>kinds.map((kind)=>`${family}-${kind}-binding`))')};return preset===1})()`,
                        `(()=>{let preset;({[value]:preset}=${tableOf('FRESH.flatMap(([family,kinds])=>kinds.map((kind)=>`${family}-${kind}-assignment`))')});return preset===1})()`,
                    ].join('||'),
                })
                const { classes } = await new UniverseOracle(install).classes(
                    sheetOf(install, '@import "tailwindcss";\n'),
                    SCOPE
                )
                for (const kind of ['binding', 'assignment'])
                    for (const finish of ['amber', 'violet'])
                        expect(
                            classes.get(`filter-gel-${finish}-${kind}`)?.sources
                        ).toEqual(['held'])
            })

            test('a root that takes a value apart is told: its names are not only words', async () => {
                const table =
                    'var FRESH={glass:{smoked:1,clear:1},copper:{patina:1}};'
                for (const [takes, read] of [
                    [
                        '((parts)=>FRESH[parts[0]]?.[parts[1]]===1)(value.split("-"))',
                        'value.split("-")',
                    ],
                    [
                        '/^(?:glass-(?:smoked|clear)|copper-patina)$/.test(value)',
                        '/^(?:glass-(?:smoked|clear)|copper-patina)$/.test(value)',
                    ],
                    [
                        'value.startsWith("glass-")&&FRESH.glass[value.slice(6)]===1',
                        'value.startsWith("glass-")',
                    ],
                    [
                        '"glass copper".includes(value)',
                        '"glass copper".includes(value)',
                    ],
                    ['value[0]==="g"&&value.length===12', 'value[index]'],
                    [
                        'value[value.length-1]==="x"&&FRESH[value.slice(0,-2)]!==undefined',
                        'value[last]==="x"',
                    ],
                    [
                        '((end)=>end==="%"||["x","y"].includes(end))(value[value.length-1])&&FRESH[value.slice(0,-2)]!==undefined',
                        'value[last]',
                    ],
                    [
                        '((end)=>{switch(end){case"x":return FRESH[value.slice(0,-2)]!==undefined}return false})(value[value.length-1])',
                        'value[last]==="x"',
                    ],
                    [
                        'FRESH[value.slice(0,-1)]!==undefined',
                        'value.slice(0,-1)',
                    ],
                    [
                        'value.endsWith("%")&&FRESH[value.slice(0,-1).split("-")[0]]!==undefined',
                        'value.split("-")',
                    ],
                    [
                        '[...value].filter((part)=>part==="-").length===1&&FRESH[String(value)]===1',
                        'value.[Symbol.iterator]()',
                    ],
                    [
                        '((ratio)=>(ratio===1.25||ratio===1.75)&&value===`${ratio}x`)(parseFloat(value))',
                        'number(value)===1.25',
                    ],
                    [
                        '((count)=>{switch(count){case 2:return value==="2x"}return false})(Number.parseInt(value,10))',
                        'number(value)===2',
                    ],
                    [
                        // Scaled before it is compared: the number asked about is no longer itself.
                        '((scaled)=>{switch(scaled){case 125:case 175:return value===`${scaled/100}x`}return false})(Math.round(parseFloat(value)*100))',
                        'number(value)===125',
                    ],
                    [
                        // Clamped first: nothing of the number asked about is left, but it was read off the value's front.
                        '((scaled)=>{switch(scaled){case 125:case 175:return value===`${scaled/100}x`}return false})(Math.round(Math.min(parseFloat(value),2)*100))',
                        'parseFloat(value)',
                    ],
                    [
                        // Parsed only when short: the long number asked about never reaches the parse.
                        'value.length<=6&&((scaled)=>{switch(scaled){case 125:case 175:return value===`${scaled/100}x`}return false})(Math.round(Math.min(parseFloat(value),2)*100))',
                        'parseFloat(value)',
                    ],
                    [
                        // Parsed only when short and holding a point: the short values asked about hold none, and get one.
                        'value.length<=6&&value.includes(".")&&((scaled)=>{switch(scaled){case 125:case 175:return value===`${scaled/100}x`}return false})(Math.round(Math.min(parseFloat(value),2)*100))',
                        'parseFloat(value)',
                    ],
                    [
                        // Parsed only at one length, holding a point: a point put in over a character keeps the length.
                        'value.length===5&&value.includes(".")&&((scaled)=>{switch(scaled){case 125:case 175:return value===`${scaled/100}x`}return false})(Math.round(Math.min(parseFloat(value),2)*100))',
                        'parseFloat(value)',
                    ],
                    [
                        // A number's spelling checked whole, then the number bounded: Tailwind's own pattern lets a percentage through.
                        String.raw`/^[+-]?\d*\.?\d+(?:[eE][+-]?\d+)?%$/.test(value)&&((percent)=>{switch(percent){case 125:case 175:return value===` +
                            '`${percent/10}%`}return false})(Math.round(Math.min(parseFloat(value),20)*10))',
                        'Math.min(number(value))',
                    ],
                    [
                        '((count)=>count===2&&value==="x")(Math.max(-parseFloat(value),1))',
                        'Math.max(number(value))',
                    ],
                    [
                        // Four searches no read reports, one after the other: past what the probe follows, and said so.
                        'value.includes("/")&&value.includes("+")&&value.includes("*")&&value.includes("~")&&Number.isNaN(parseFloat(value))&&value==="x"',
                        'value searched past the probe',
                    ],
                    [
                        // A unit at the end of a value of one length: the unit goes in after characters are dropped.
                        'value.length===6&&value.endsWith("px")&&((scaled)=>{switch(scaled){case 125:return value==="1.25px"}return false})(Math.round(Math.min(parseFloat(value),2)*100))',
                        'parseFloat(value)',
                    ],
                    [
                        // A point at one place of one length.
                        'value.length===6&&value.indexOf(".")===2&&((scaled)=>{switch(scaled){case 125:return value==="11.25x"}return false})(Math.round(Math.min(parseFloat(value),2)*100))',
                        'parseFloat(value)',
                    ],
                    [
                        // Two searches no read reports, one after the other (a mark no finite value holds, then a point), then the parse.
                        'value.length<=7&&value.includes("/")&&value.includes(".")&&((scaled)=>{switch(scaled){case 125:return value==="1.25/x"}return false})(Math.round(Math.min(parseFloat(value),2)*100))',
                        'parseFloat(value)',
                    ],
                    [
                        '(value.length===3||value.length===4)&&((pair)=>({3:{2:1},4:{3:1}})[pair[0]]?.[pair[1]]===1)(value.split("x"))',
                        'value.split("x")',
                    ],
                    [
                        'value.length<5&&((pair)=>({3:{2:1},4:{3:1}})[pair[0]]?.[pair[1]]===1)(value.split("x"))',
                        'value.split("x")',
                    ],
                    [
                        'value.length===20&&FRESH.glass[value.slice(6)]===1',
                        'value.length===20',
                    ],
                ] as const) {
                    const install = forked(directory, { table, takes })
                    const reads = await new UniverseOracle(install).reads(
                        sheetOf(install, '@import "tailwindcss";\n')
                    )
                    expect(reads).toContainEqual({
                        root: 'filter',
                        read,
                    })
                    expect(new Set(reads.map(({ root }) => root))).toEqual(
                        new Set(['filter'])
                    )
                }
                expect(
                    await new UniverseOracle(stock).reads(
                        sheetOf(stock, '@import "tailwindcss";\n')
                    )
                ).toEqual([])
            })

            test('a variant is asked and watched as a utility is', async () => {
                const table =
                    'var FRESH=[["glass",["smoked"]],["copper",["patina"]]];'
                const whole = forked(directory, {
                    of: 'variant',
                    table,
                    takes: 'FRESH.some(([family,kinds])=>kinds.some((kind)=>`${family}-${kind}`===value))',
                })
                const sheet = sheetOf(whole, '@import "tailwindcss";\n')
                const oracle = new UniverseOracle(whole)
                const { segments } = await oracle.variants(
                    sheet,
                    await oracle.registry(sheet),
                    true
                )
                const live = segments.filter((segment) => segment.live)
                expect(live.map(({ segment }) => segment)).toEqual(
                    expect.arrayContaining([
                        'nth-last-glass-smoked',
                        'nth-last-copper-patina',
                    ])
                )
                const apart = forked(directory, {
                    of: 'variant',
                    table,
                    takes: '((parts)=>FRESH.some(([family,kinds])=>family===parts[0]&&kinds.includes(parts[1])))(value.split("-"))',
                })
                expect(
                    await new UniverseOracle(apart).reads(
                        sheetOf(apart, '@import "tailwindcss";\n')
                    )
                ).toEqual([{ root: 'nth-last:', read: 'value.split("-")' }])
            })

            test('a name taken by its whole spelling, prefix included, passes the prefilter', async () => {
                const install = forked(directory, {
                    table: `var FRESH=new Map([["fork-glaze",1]]);`,
                    takes: `FRESH.has(value)&&candidate.raw.startsWith("tw:")`,
                })
                const { classes } = await new UniverseOracle(install).classes(
                    sheetOf(install, '@import "tailwindcss" prefix(tw);\n'),
                    SCOPE
                )
                expect(classes.has('filter-fork-glaze')).toBe(true)
            })
        }
    )

const PLUGIN = `export default ({ matchUtilities }) => {
    matchUtilities(
        { stripe: (value) => ({ 'stroke-width': value }) },
        { values: { DEFAULT: '1px', wide: '2px' } }
    )
    matchUtilities(
        { named: (value) => ({ 'stroke-width': value }) },
        { values: { DEFAULT: '1px', constructor: '3px' } }
    )
}
`

for (const edge of EDGES)
    test(`a plugin's values on Tailwind ${edge}: what every object inherits is no class, what the table names is one`, async () => {
        const base = fs.realpathSync(
            tempProject({ 'plugin.mjs': PLUGIN }, 'tx-oracle-plugin-')
        )
        const oracle = new UniverseOracle(
            new InstalledTailwind(edgePackage(edge, 'tailwindcss'))
        )
        const sheet = {
            base,
            css: '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
        }
        const { classes } = await oracle.classes(sheet, {
            kind: 'roots',
            roots: ['stripe', 'named'],
        })
        const found = [...classes.keys()].sort()
        expect(found).toContain('stripe-wide')
        expect(found).toContain('named-constructor')
        for (const artefact of [
            'stripe-constructor',
            'stripe-toString',
            'stripe-DEFAULT',
            'named-DEFAULT',
        ])
            expect(found).not.toContain(artefact)
    }, 240_000)

test('4.0.0 prints CSS for what every object inherits: the exemption has something to exempt', async () => {
    const base = fs.realpathSync(
        tempProject({ 'plugin.mjs': PLUGIN }, 'tx-oracle-plugin-')
    )
    const css = await new UniverseOracle(
        new InstalledTailwind(edgePackage('4.0.0', 'tailwindcss'))
    ).css(
        {
            base,
            css: '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
        },
        ['stripe-constructor']
    )
    expect(css).not.toEqual([null])
}, 240_000)
