/**
 * The promises a release keeps, each with the tests that prove it. A witness is a test by its file and full name; the
 * check (`scripts/check-obligations.mjs`, in CI and before a release) reads the reports of the run and fails for a
 * witness that did not run, was skipped or did not pass, on any Tailwind edge it names. Deleting, renaming or skipping
 * a witness is therefore a change of this file, seen in review.
 */

/** The pinned Tailwind edges that `{edge}` stands for in a witness. */
const EDGES: readonly string[] = ['4.0.0', '4.3.5']

export interface Witness {
    /** The test file, from `packages/`. */
    readonly file: string
    /** Its full name: the describe titles and the test's, joined by spaces. `{edge}` asks for one test per pinned edge. */
    readonly test: string
}

export interface Obligation {
    readonly id: string
    readonly promise: string
    /** The document that states it, from the repository root. */
    readonly authority: string
    readonly witnesses: readonly Witness[]
}

const ARCHITECTURE = 'docs/contributing/architecture.md'
const KEYS = 'docs/reference/keys-and-merging.md'
const STYLING = 'docs/guides/styling.md'
const CONFIGURATION = 'docs/reference/configuration.md'
const INTEGRATIONS = 'docs/guides/integrations.md'

const witness = (file: string, ...tests: readonly string[]): Witness[] =>
    tests.map((test) => ({ file, test }))

const OFFERED = 'offered = accepted on Tailwind {edge}'
const OFFERED_PROJECT = 'offered = accepted in a project on Tailwind {edge}'

export const OBLIGATIONS: readonly Obligation[] = [
    {
        id: 'I1',
        promise:
            'An incremental result equals a one-shot one, for every edit and its undo.',
        authority: ARCHITECTURE,
        witnesses: [
            ...witness(
                'session/src/__tests__/session_live.test.ts',
                'session end to end on Tailwind {edge} build, residual, commit, a text edit, a structural edit; incremental equals a fresh session'
            ),
            ...witness(
                'session/src/__tests__/theme_edits_live.test.ts',
                'token edits on Tailwind {edge} value, add, remove, a user @theme duplicate and the undo of each: incremental equals one-shot'
            ),
            ...witness(
                'tailwind/src/__tests__/knowledge_live.test.ts',
                'incremental Level 2 equals from-scratch Level 2 tailwindcss {edge}, every edit kind and its undo',
                'under a theme prefix, incremental Level 2 equals from-scratch Level 2 tailwindcss {edge}, every theme edit'
            ),
            ...witness(
                'session/src/__tests__/offered_state_live.test.ts',
                'state identity on Tailwind {edge} stock entry: every store and every edit gives the same types and facts',
                'state identity on Tailwind {edge} prefixed entry: every store and every edit gives the same types and facts'
            ),
        ],
    },
    {
        id: 'I2-I3',
        promise:
            'A store hit equals a bypass, and one changed byte of any input misses.',
        authority: ARCHITECTURE,
        witnesses: [
            ...witness(
                'session/src/__tests__/level_one_store_live.test.ts',
                'Level 1 through the knowledge store on Tailwind {edge} bypass touches nothing; a cold run writes; a stored hit equals --no-cache',
                'Level 1 through the knowledge store on Tailwind {edge} one changed byte of the Tailwind package misses (I3)'
            ),
            ...witness(
                'session/src/__tests__/knowledge_store.test.ts',
                'knowledge store (architecture §7, I2, I3) a corrupt, truncated or mismatched record is deleted and misses'
            ),
            ...witness(
                'session/src/__tests__/dynamic_types_live.test.ts',
                'dynamicValues in the prepared types on Tailwind {edge} a utility no class lists that changes key renders its new forms on a warm store, and its undo the old',
                'dynamicValues in the prepared types on Tailwind {edge} a plugin that reads a variable for a class no class lists renders the forms it reads now on a warm store',
                'dynamicValues in the prepared types on Tailwind {edge} two entries whose plugins read a file for a class no class lists both build, each typed with its own key'
            ),
            ...witness(
                'session/src/__tests__/types_run.test.ts',
                'TypesRun a reload that knows a read its revision’s load did not (a cached plugin’s, made while classifying) is the same state',
                'TypesRun a reload whose stylesheet changed since its revision is TX0001, also when it knows more reads'
            ),
            ...witness(
                'session/src/__tests__/catalogue_cache.test.ts',
                'catalogue cache (architecture §7) a layer whose probes read more than its summary covers is kept nowhere: each ask renders it again',
                'catalogue cache (architecture §7) a layer kept nowhere is named by its answers as well: two states of one summary write a layer each'
            ),
        ],
    },
    {
        id: 'I4',
        promise: 'TX owns no Tailwind fact.',
        authority: ARCHITECTURE,
        witnesses: [
            ...witness(
                'testkit/src/__tests__/boundaries.test.ts',
                'architecture boundaries (architecture §5) only @tailwind-x/tailwind imports Tailwind or Oxide (I4)'
            ),
            ...witness(
                'tailwind/src/__tests__/model_tables_live.test.ts',
                'model holds no class-name tables (I4) against the classes and utility roots of Tailwind {edge}'
            ),
        ],
    },
    {
        id: 'I5-I6',
        promise: 'There is one merge and one class fact.',
        authority: ARCHITECTURE,
        witnesses: witness(
            'testkit/src/__tests__/architecture.test.ts',
            'one merge (I5, architecture §5) mergeAssignments is defined once, and the runtime, the static fold and the linker reach it',
            'one class fact (I6, architecture §5) keys, cells, flags and class facts are constructed only in model; other packages read flags'
        ),
    },
    {
        id: 'I7',
        promise: 'The browser computes what TX says, in both orders.',
        authority: ARCHITECTURE,
        witnesses: witness(
            'session/src/__tests__/witness_live.test.ts',
            'Chromium witnesses on Tailwind {edge} static create/props, dynamic compose by key in both orders, and the stable-key rule with tw-animate-css',
            'Chromium witnesses on Tailwind {edge} variable.set changes the computed style in place: one class, the value in style',
            'Chromium witnesses on Tailwind {edge} variant order as nested, whole replacement and certified narrowing, a recipe overridden on hover'
        ),
    },
    {
        id: 'I8',
        promise:
            'The types offer exactly the finite classes and variants Tailwind accepts, each under the key the compiler gives it.',
        authority: STYLING,
        witnesses: [
            ...witness(
                'session/src/__tests__/offered_accepted_live.test.ts',
                `${OFFERED} default`,
                `${OFFERED} prefix and important`
            ),
            ...witness(
                'session/src/__tests__/offered_projects_live.test.ts',
                ...[
                    'radius reset',
                    'global reset',
                    'inline redefinition under a prefix',
                    'new theme names',
                    'overlapping @utility',
                    '@plugin',
                    '@config',
                    'custom variant only',
                    'tokens only',
                ].map((fixture) => `${OFFERED_PROJECT} ${fixture}`)
            ),
            ...witness(
                'testkit/src/__tests__/oracle_forks_live.test.ts',
                'the universe oracle on forks of Tailwind {edge} names a table holds are in the universe: written, inherited by every object, assembled',
                'the universe oracle on forks of Tailwind {edge} names are in the universe however V8 holds them: joined, grown, cut, captured, in whatever holds them',
                'the universe oracle on forks of Tailwind {edge} a name a lookup joins to a beginning or an end is in the universe',
                'the universe oracle on forks of Tailwind {edge} names only a compile makes are in the universe: what the value is compared with or looked up among',
                'the universe oracle on forks of Tailwind {edge} a name a lookup spells otherwise is in the universe: a point, a percentage',
                'the universe oracle on forks of Tailwind {edge} a root that takes a value apart is told: its names are not only words',
                'the universe oracle on forks of Tailwind {edge} a variant is asked and watched as a utility is',
                'the universe oracle on forks of Tailwind {edge} a name taken by its whole spelling, prefix included, passes the prefilter',
                'the universe oracle on forks of Tailwind {edge} a name a lookup repeats is in the universe',
                'the universe oracle on forks of Tailwind {edge} a name a binding or assignment looks up is in the universe'
            ),
            ...witness(
                'testkit/src/__tests__/oracle_candidate_shape.test.ts',
                'a named spelling parsed otherwise passes the prefilter',
                'an alternate functional reading is tested by its own registration'
            ),
            ...witness(
                'typegen/src/__tests__/numeric_modifiers_live.test.ts',
                'a numeric-only utility with a named modifier types under its emitting key on Tailwind {edge}',
                'a color takes its opacity modifier under a key whose first class of the root is a number on Tailwind {edge}'
            ),
            ...witness(
                'session/src/__tests__/offered_forks_live.test.ts',
                'offered = accepted on forks of Tailwind {edge} a root that takes a value apart is a finding'
            ),
            ...witness(
                'testkit/src/__tests__/oracle_boundaries.test.ts',
                'the universe oracle is independent it imports no package of the workspace',
                'a completion list is read in one production file getClassList in tailwind/src/evidence/class_universe.ts'
            ),
            ...witness(
                'testkit/src/__tests__/oracle_live.test.ts',
                'the universe oracle on Tailwind {edge} it finds defaults, keywords, theme values of other namespaces, and companions',
                'the universe oracle on Tailwind {edge} a word in an unquoted key outside its callback is in the universe'
            ),
        ],
    },
    {
        id: 'I9',
        promise:
            'A transaction fault leaves every previous byte and mtime; linked indexes are replaced last; a post-commit lock release fault preserves the committed outcome.',
        authority: ARCHITECTURE,
        witnesses: [
            ...witness(
                'session/src/__tests__/output_transaction.test.ts',
                'transactional commit (architecture §9 D6, I9) a commit replaces every output; unchanged bytes keep their mtime',
                'transactional commit (architecture §9 D6, I9) a removal goes with the commit, and the directories it empties go after it',
                ...['stage', 'backup', 'replace'].flatMap((phase) =>
                    [0, 1, 2].map(
                        (at) =>
                            `transactional commit (architecture §9 D6, I9) a fault at ${phase} of output ${at} leaves every previous byte and mtime, and nothing new`
                    )
                ),
                ...[0, 1].map(
                    (at) =>
                        `transactional commit (architecture §9 D6, I9) cleanup failure ${at} restores all previous bytes and mtimes after any earlier backup deletion`
                ),
                ...['stage', 'backup', 'replace'].flatMap((phase) =>
                    (phase === 'stage' ? [0, 1] : [0, 1, 2]).map(
                        (at) =>
                            `transactional commit (architecture §9 D6, I9) with a removal, a fault at ${phase} of step ${at} leaves every previous byte and mtime`
                    )
                ),
                ...[1, 2].map(
                    (at) =>
                        `transactional commit on a filesystem without hard links a fault at replace of output ${at} restores every previous byte and mtime from the copies`
                ),
                'transactional commit on a filesystem without hard links a link output is backed up as a link and restored as one',
                'the commit point (a linked package index) goes last every other output is replaced first, then every commit point, then the removals'
            ),
            ...witness(
                'cli/src/__tests__/package_generation.test.ts',
                'a linked reader overlapping publication reselects one authenticated generation and unchanged index corruption is refused',
                'a killed scratch publisher leaves the authenticated old generation readable until the index swap',
                'caught cleanup rollback restores referenced payloads before the atomic old index and preserves bytes and mtimes',
                'competing publishers cannot enter the same output directory transaction',
                'a real post-commit lock release fault reports the committed generation and permits explicit recovery',
                'scratch reclamation enumerates a shared physical index directory once and preserves unrelated files'
            ),
        ],
    },
    {
        id: 'I10',
        promise:
            'A hanging, crashing or missing part of the project fails in time and publishes nothing.',
        authority: ARCHITECTURE,
        witnesses: witness(
            'cli/src/__tests__/containment_live.test.ts',
            'containment on Tailwind {edge} a plugin that never returns: TX1406 within the state-load deadline',
            'containment on Tailwind {edge} a plugin that crashes the host: TX1406 at once',
            'containment on Tailwind {edge} Tailwind uninstalled: TX1402'
        ),
    },
    {
        id: 'I11',
        promise: 'Two absolute roots give identical package bytes.',
        authority: ARCHITECTURE,
        witnesses: witness(
            'cli/src/__tests__/package_targets_live.test.ts',
            'tx package on Tailwind {edge} both targets: two absolute roots give identical bytes (I11)'
        ),
    },
    {
        id: 'I12',
        promise: 'A proposal changes nothing it does not own.',
        authority: ARCHITECTURE,
        witnesses: witness(
            'session/src/__tests__/proposals_live.test.ts',
            'proposals on Tailwind {edge} C6.1/C6.2: equal to apply and to a one-shot build; the session untouched'
        ),
    },
    {
        id: 'I13',
        promise: 'The runtime stays within its byte budget.',
        authority: ARCHITECTURE,
        witnesses: witness(
            'runtime/src/__tests__/size_budget.test.ts',
            'the runtime bundles stay within the gzip budget without a TextEncoder'
        ),
    },
    {
        id: 'I14',
        promise: 'The editor answers within its gate, on TypeScript and tsgo.',
        authority: ARCHITECTURE,
        witnesses: witness(
            'typegen/src/__tests__/editor_gate.test.ts',
            'Tailwind 4.0.0 the reference entry each request creates no more checker types than its gate (obligation 3)',
            'Tailwind 4.0.0 the reference entry completion parity on tsgo: every key, every $variant and utilities; every value once',
            'Tailwind 4.3.3 the reference entry each request creates no more checker types than its gate (obligation 3)',
            'Tailwind 4.3.3 the reference entry completion parity on tsgo: every key, every $variant and utilities; every value once'
        ),
    },
    {
        id: 'stable-key',
        promise: 'A Tailwind class keeps Tailwind’s key in every project.',
        authority: KEYS,
        witnesses: [
            ...witness(
                'tailwind/src/__tests__/knowledge_live.test.ts',
                'the stable-key rule on real projects shadcn (tw-animate-css 1.4.0): Tailwind classes keep Tailwind keys; animate-in is animation'
            ),
            ...witness(
                'tailwind/src/__tests__/prefix_live.test.ts',
                'theme prefix on {edge} a prefix changes no class but its name: the same classes, each under the same key'
            ),
        ],
    },
    {
        id: 'unlisted-class',
        promise:
            'A class that compiles and that no type lists is a warning that names the raw form.',
        authority: STYLING,
        witnesses: witness(
            'session/src/__tests__/recovery_live.test.ts',
            'recovery on Tailwind {edge} a class no type lists builds with a warning; raw silences it; the types are the same'
        ),
    },
    {
        id: 'wrong-class-fix',
        promise:
            'A wrong class, variant, style member or string of classes names the fix in the author’s own spelling.',
        authority: STYLING,
        witnesses: witness(
            'session/src/__tests__/recovery_live.test.ts',
            'recovery on Tailwind {edge} the theme prefix belongs to the base',
            'recovery on Tailwind {edge} a typo, an unknown variant and a string of several classes each name the fix'
        ),
    },
    {
        id: 'former-outputs',
        promise:
            'A CSS file an entry no longer writes goes with the next build; a file TX does not own stays.',
        authority: CONFIGURATION,
        witnesses: [
            ...witness(
                'cli/src/__tests__/former_outputs_live.test.ts',
                ...[
                    'a renamed output removes the old file, a removed entry its CSS, with the directories left empty',
                    'a file changed since, one behind a symbolic link and files TX did not write stay',
                    'a failed build, tx check and tx prepare remove nothing; the next successful build does',
                    'two configs that share a directory keep each other’s files, also one moved between them',
                    'a config that computes its output from the environment keeps every set of one text',
                    'a former output the entry’s own stylesheet imports stays, and goes once it does not',
                    'a former output a module imports for a bundler stays, also with a query, as `.pcss`, from the project root or through the bundler’s config, and goes once it does not',
                    'what another config imports stays, whatever its extension, for every set that config publishes or a bundler serves',
                    'a config in a directory below leaves CSS the config above still publishes',
                    'a package run that fails keeps the former output; one that succeeds removes it',
                ].map((test) => `former CSS outputs on Tailwind {edge} ${test}`)
            ),
            ...witness(
                'cli/src/__tests__/bundled_stylesheets_live.test.ts',
                'stylesheets a bundler reads on Tailwind {edge} a former output a stylesheet or a page leads a bundler to stays, and goes once none does'
            ),
            ...witness(
                'session/src/__tests__/output_ownership.test.ts',
                'former CSS outputs a record that is malformed, or names a path outside the project, removes nothing',
                'former CSS outputs a commit that fails leaves the former output and the record',
                'former CSS outputs what a project of the same repository loads stays, whatever its name; the next build of both without it ends that',
                'former CSS outputs what a project of the same repository loads stays, with every former output, while that project or this one imports a stylesheet only its bundler resolves; an import its module dropped holds until that project builds again',
                'former CSS outputs what a project of the same repository loads stays for every output still published: a build in another environment forgets no other',
                'former CSS outputs what a project of the same repository loads stays for an entry a bundler serves, in every environment of one config text',
                'former CSS outputs a project in a directory below keeps what it published, and so does a config renamed since',
                'former CSS outputs an output in a `node_modules` stays: no record names what loads it there',
                'former CSS outputs a file whose bytes were there before the config first published it is no output TX wrote: it stays',
                'former CSS outputs two projects whose configs share a generated root and a name have a record each'
            ),
            ...witness(
                'session/src/__tests__/installed_packages.test.ts',
                'an installed package leads an import to every stylesheet its manifest names that is there, whichever condition a bundler sets',
                'an installed package is one installed from a registry: a workspace package linked into a `node_modules` is not'
            ),
            ...witness(
                'session/src/__tests__/record_lock.test.ts',
                ...[
                    'two builds of one config at once both keep what they load',
                    'a removal that comes first fails the build of another config that loaded the file',
                    'a claim that comes first keeps the file another config no longer writes',
                    'every build of a repository or workspace takes one lock file, whatever its temporary directory',
                    'a lock is held in each place a build can make one, and only the first lets it remove: a read-only `.git` or cache fails no build',
                    'a permission that changes during a publication splits no lock: the next build waits, and no claim is lost',
                    'a claim on a file of another workspace takes that workspace’s lock: a project above waits for a removal below',
                    'builds of one config in no repository or workspace meet at its record, also when one claims a file of another workspace',
                ].map(
                    (test) =>
                        `a record is read, merged and written by one publication at a time ${test}`
                )
            ),
        ],
    },
    {
        id: 'unshipped-classes',
        promise:
            'Every package target warns of the listed classes it does not ship.',
        authority: INTEGRATIONS,
        witnesses: witness(
            'cli/src/__tests__/unshipped_classes_live.test.ts',
            'TX1908 for cssCandidates on Tailwind {edge} every target warns once, naming those no module applies',
            'TX1908 for @source inline() on Tailwind 4.1.10 every target names the inline classes no module applies; a class listed both ways is named once',
            'TX1908 for @source inline() on Tailwind 4.3.5 every target names the inline classes no module applies; a class listed both ways is named once'
        ),
    },
    {
        id: 'css-error-location',
        promise: 'A CSS error is located in the stylesheet it is in.',
        authority: INTEGRATIONS,
        witnesses: witness(
            'cli/src/__tests__/stylesheet_errors_live.test.ts',
            'CSS errors on Tailwind {edge} an unclosed block in the entry is located in it',
            'CSS errors on Tailwind {edge} an error in an imported file is located there, with a plugin in the entry too',
            'CSS errors on Tailwind {edge} an error Tailwind finds after it parsed, and an import it cannot find',
            'CSS errors on Tailwind {edge} of two stylesheets in one directory, the one that brings in what is missing, however it does, where it does',
            'CSS errors on Tailwind {edge} of one plugin brought in twice, the statement whose options fail is located',
            'CSS errors on Tailwind {edge} of one plugin brought in across stylesheets, the statement whose options fail is located'
        ),
    },
]

/** One test of a run. */
export interface TestOutcome {
    /** Absolute, or relative to any directory that holds `packages/`. */
    readonly file: string
    readonly name: string
    readonly status: string
}

const expanded = (test: string): readonly string[] =>
    test.includes('{edge}')
        ? EDGES.map((edge) => test.replaceAll('{edge}', edge))
        : [test]

const packagePath = (file: string): string => {
    const unix = file.replaceAll('\\', '/')
    const at = unix.lastIndexOf('/packages/')
    return at < 0 ? unix.replace(/^packages\//u, '') : unix.slice(at + 10)
}

/** The witnesses the outcomes do not prove, one line each; none means every promise was witnessed. */
export function unproven(
    obligations: readonly Obligation[],
    outcomes: Iterable<TestOutcome>
): string[] {
    const statuses = new Map<string, string[]>()
    for (const { file, name, status } of outcomes) {
        const id = `${packagePath(file)}\u0000${name}`
        statuses.set(id, [...(statuses.get(id) ?? []), status])
    }
    return obligations.flatMap(({ id, witnesses }) =>
        witnesses.length === 0
            ? [`${id}: no witness`]
            : witnesses.flatMap(({ file, test }) =>
                  expanded(test).flatMap((name) => {
                      const seen = statuses.get(`${file}\u0000${name}`) ?? []
                      if (
                          seen.length > 0 &&
                          seen.every((status) => status === 'passed')
                      )
                          return []
                      return [
                          `${id}: ${file}: "${name}" ${seen.length === 0 ? 'did not run' : `is ${[...new Set(seen)].join(', ')}`}`,
                      ]
                  })
              )
    )
}
