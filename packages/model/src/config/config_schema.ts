/**
 * The keys and values `tx.config.ts` may hold, per level, and the rules between them: an `entries` map, safe entry
 * ids, `include` required, invariants that cannot be weakened, and signing-key descriptors that must not widen or lose
 * their scope.
 */
import {
    BOOLEAN,
    BooleanOrObjectNode,
    type ConfigNode,
    type ConfigProblems,
    InvariantNode,
    isPlainObject,
    ListNode,
    NON_EMPTY_STRING_LIST,
    ObjectNode,
    oneOf,
    RecordNode,
    STRING,
    STRING_LIST,
} from './schema.ts'

const SAFE_ENTRY_ID = /^[A-Za-z0-9_.-]+$/u

/** Whether an entry id is one safe facade path segment (`@tailwind-x/core/entries/<id>`). */
export function isSafeEntryId(id: string): boolean {
    return id !== '.' && id !== '..' && SAFE_ENTRY_ID.test(id)
}

function checkEntryId(id: string, at: string, problems: ConfigProblems): void {
    if (!isSafeEntryId(id))
        problems.report(
            at,
            `invalid entry id ${JSON.stringify(id)}; entry ids must be one safe facade path segment`,
            'Name the entry with letters, digits, "_", "." or "-" only.'
        )
}

const ENTRY = new ObjectNode(
    {
        css: STRING,
        include: STRING_LIST,
        exclude: STRING_LIST,
        packages: STRING_LIST,
        cssCandidates: STRING_LIST,
        tailwindAutoSource: BOOLEAN,
        output: STRING,
        theme: STRING,
    },
    { required: ['css', 'include'] }
)

const STRICT = new ObjectNode({
    utilities: new InvariantNode(
        BOOLEAN,
        false,
        'cannot be disabled; unclassified utilities always require the direct utilities field',
        'Remove strict.utilities; it is always on.'
    ),
    variants: new InvariantNode(
        BOOLEAN,
        false,
        'cannot be disabled; variant capability metadata is always enforced',
        'Remove strict.variants; it is always on.'
    ),
    contracts: new InvariantNode(
        BOOLEAN,
        false,
        'cannot be disabled; Style Contract validation always runs',
        'Remove strict.contracts; it is always on.'
    ),
    duplicateTokenAuthority: new InvariantNode(
        oneOf(['allow', 'error']),
        'allow',
        'cannot be weakened; duplicate token authority is a build error',
        'Remove strict.duplicateTokenAuthority; duplicate token authority is always an error.'
    ),
    disableArbitraryLiteral: BOOLEAN,
})

const SIGNING_KEY = new ObjectNode(
    {
        algorithm: oneOf(['ed25519']),
        publicKey: STRING,
        packages: NON_EMPTY_STRING_LIST,
    },
    { required: ['publicKey'] }
)

const SHARED_FIELDS: Readonly<Record<string, ConfigNode>> = {
    presets: new ListNode(() => PRESET),
    strict: new BooleanOrObjectNode(STRICT),
    packages: STRING_LIST,
    packagesPolicy: new ObjectNode({
        signing: new ObjectNode(
            {
                algorithm: oneOf(['ed25519']),
                keyId: STRING,
                privateKeyFile: STRING,
            },
            { required: ['keyId', 'privateKeyFile'] }
        ),
    }),
    build: new ObjectNode({ minify: BOOLEAN }),
    typegen: new ObjectNode({
        output: STRING,
        splitByDomain: BOOLEAN,
        documentation: BOOLEAN,
    }),
    trust: new ObjectNode({
        builtIn: oneOf(['adapter-certified']),
        packages: oneOf([
            'adapter-only',
            'allow-signed-packages',
            'allow-listed-packages',
        ]),
        packageAllowlist: STRING_LIST,
        packageSigningKeys: new RecordNode(SIGNING_KEY),
    }),
    dynamicValues: new ObjectNode({
        mode: oneOf(['css-variable', 'forbid']),
        namespace: oneOf(['tx']),
    }),
}

/** `package`: the out-dir of each target `tx package` writes; the project's own, never a preset's. */
const PACKAGE = new ObjectNode(
    { linked: STRING, precompiled: STRING },
    {
        also: (value, path, problems) => {
            if (value.linked === undefined && value.precompiled === undefined)
                problems.report(
                    path,
                    `${path} names no target`,
                    `Add ${path}.linked (a TX package for TX apps), ${path}.precompiled (CSS and JavaScript for apps without TX), or both.`
                )
        },
    }
)

/** A preset: shared configuration only. */
const PRESET: ConfigNode = new ObjectNode(SHARED_FIELDS)

const ROOT = new ObjectNode(
    {
        ...SHARED_FIELDS,
        defaultEntry: STRING,
        entries: new RecordNode(ENTRY, checkEntryId),
        package: PACKAGE,
    },
    { required: ['entries'] }
)

/** Checks a whole config, reporting every problem in traversal order. */
export class ConfigSchema {
    check(raw: unknown, problems: ConfigProblems): void {
        if (!isPlainObject(raw)) {
            problems.report(
                '',
                'tx.config.ts must export a config object',
                'Export default defineConfig({ entries: { app: { css: "./src/app.css", include: ["src/**/*.{ts,tsx}"] } } }).'
            )
            return
        }
        ROOT.check(raw, '', problems)
        this.#form(raw, problems)
    }

    /** An `entries` map with at least one entry and a known `defaultEntry`. */
    #form(
        raw: Readonly<Record<string, unknown>>,
        problems: ConfigProblems
    ): void {
        if (!isPlainObject(raw.entries)) return
        const ids = Object.keys(raw.entries)
        if (ids.length === 0) {
            problems.report(
                'entries',
                'config contains no entries',
                'Add an entry: entries: { app: { css: "./app.css", include: ["src/**/*.{ts,tsx}"] } }.'
            )
            return
        }
        const defaultEntry =
            typeof raw.defaultEntry === 'string' && raw.defaultEntry !== ''
                ? raw.defaultEntry
                : undefined
        if (defaultEntry !== undefined && !ids.includes(defaultEntry))
            problems.report(
                'defaultEntry',
                `unknown default entry ${defaultEntry}`,
                `Use one of: ${ids.join(', ')}.`
            )
    }
}
