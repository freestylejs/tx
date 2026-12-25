/**
 * What the pinned mdn-data release (`TX_CSS_PROPERTIES_SOURCE`) says of each property of the CSS property table
 * (`css_properties.ts`): its `status` and its `mdn_url`, vendored so `model` has no runtime dependency on mdn-data. A
 * row is written by what sets it apart: the table's properties are `standard` with the URL
 * `MDN_PROPERTY_PAGES` + name, except the ones listed here. A test pins every row of the table to the release, so the
 * listing cannot drift from it. Generated docs read it (the "Experimental (MDN)" mark and the `@see` link); no key,
 * class or merge decision does, so it is not part of the key model's digest.
 */

/** A property's status in mdn-data; `null` for a table addition the release does not list. */
export type MdnStatus = 'standard' | 'experimental' | 'obsolete'

export interface MdnPropertyDocs {
    readonly status: MdnStatus | null
    /** The release's `mdn_url`, or `null` where it has none. */
    readonly url: string | null
}

/** Where mdn-data 2.37.1 places a property's page. */
const MDN_PROPERTY_PAGES =
    'https://developer.mozilla.org/docs/Web/CSS/Reference/Properties/'

const EXPERIMENTAL: ReadonlySet<string> = new Set([
    'anchor-name',
    'anchor-scope',
    'animation-range',
    'animation-range-end',
    'animation-range-start',
    'animation-timeline',
    'field-sizing',
    'font-synthesis-position',
    'font-width',
    'image-resolution',
    'initial-letter-align',
    'interpolate-size',
    'line-height-step',
    'link-parameters',
    'margin-trim',
    'math-shift',
    'max-lines',
    'object-view-box',
    'overlay',
    'position-anchor',
    'position-area',
    'position-try',
    'position-try-fallbacks',
    'position-try-order',
    'position-visibility',
    'ruby-merge',
    'scroll-initial-target',
    'scroll-timeline',
    'scroll-timeline-axis',
    'scroll-timeline-name',
    'speak-as',
    'stroke-color',
    'text-decoration-skip',
    'text-size-adjust',
    'text-spacing-trim',
    'timeline-scope',
    'view-timeline',
    'view-timeline-axis',
    'view-timeline-inset',
    'view-timeline-name',
])

/** The table's additions (`TX_CSS_PROPERTY_ADDITIONS`) the release lists, as obsolete. */
const OBSOLETE: ReadonlySet<string> = new Set(['clip', 'font-stretch'])

/** The table's additions the release does not list: no status, no page. */
const UNLISTED: ReadonlySet<string> = new Set([
    '-moz-osx-font-smoothing',
    '-webkit-box-orient',
    '-webkit-font-smoothing',
])

/** Listed properties with no `mdn_url`. */
const NO_PAGE: ReadonlySet<string> = new Set([
    'anchor-scope',
    'baseline-shift',
    'caret',
    'caret-shape',
    'font-width',
    'initial-letter-align',
    'max-lines',
    'object-view-box',
    'ruby-merge',
    'ruby-overhang',
    'scroll-initial-target',
    'speak-as',
    'stroke-color',
    'text-box',
    'text-box-edge',
    'text-box-trim',
    'view-transition-class',
])

/** Listed properties whose page is another property's. */
const OTHER_PAGE: ReadonlyMap<string, string> = new Map([
    ['interest-delay', 'interest-delay-end'],
    ['word-wrap', 'overflow-wrap'],
])

/** mdn-data's status and page of a property of the table, in kebab case (`MdnPropertyDocs`). */
export function mdnPropertyDocs(property: string): MdnPropertyDocs {
    if (UNLISTED.has(property)) return { status: null, url: null }
    const status: MdnStatus = EXPERIMENTAL.has(property)
        ? 'experimental'
        : OBSOLETE.has(property)
          ? 'obsolete'
          : 'standard'
    const url = NO_PAGE.has(property)
        ? null
        : `${MDN_PROPERTY_PAGES}${OTHER_PAGE.get(property) ?? property}`
    return { status, url }
}
