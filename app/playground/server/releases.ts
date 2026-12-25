// The Tailwind releases a session can run on. The list is every stable
// `tailwindcss` release from 4.0.0 up, read from the npm registry; the roles
// say why a release is worth choosing (the floor, the newest, or one the
// repository tests). Nothing is hard-coded here: the tested releases are the
// `tw-*` directories of the test kit's edge installs.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { Reader } from '../shared/reader.ts'
import type {
    ReleaseRole,
    ReleaseSource,
    TailwindRelease,
} from '../shared/protocol.ts'
import { APP_DIRECTORY, REPOSITORY } from './paths.ts'

const STABLE = /^(\d+)\.(\d+)\.(\d+)$/u
const REGISTRY = 'https://registry.npmjs.org/tailwindcss'

/** The first release a session can run on. */
export const FLOOR = '4.0.0'

/** `major.minor.patch` of a stable version; anything else is an error. */
function parts(version: string): [number, number, number] {
    const match = STABLE.exec(version)
    if (!match) throw new Error(`${version} is not a stable version`)
    return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function compareVersions(left: string, right: string): number {
    const [a, b] = [parts(left), parts(right)]
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

/** The releases the repository tests, ascending: one `tw-<version>` directory per edge install. */
export function testedReleases(
    edgesDirectory: string = path.join(
        REPOSITORY,
        'packages',
        'testkit',
        'edges'
    )
): readonly string[] {
    if (!existsSync(edgesDirectory)) return []
    return readdirSync(edgesDirectory, { withFileTypes: true })
        .flatMap((entry) => {
            const version = /^tw-(.+)$/u.exec(entry.name)?.[1]
            return entry.isDirectory() && version && STABLE.test(version)
                ? [version]
                : []
        })
        .sort(compareVersions)
}

/** Stable releases from the floor up, ascending, from the registry's document for `tailwindcss`. */
export function stableReleases(document: unknown): readonly string[] {
    const versions = Object.keys(
        Reader.of(document, 'registry')
            .child('versions')
            .asRecord((version) => version)
    )
    return versions
        .filter(
            (version) =>
                STABLE.test(version) && compareVersions(version, FLOOR) >= 0
        )
        .sort(compareVersions)
}

export class ReleaseCatalogue {
    readonly releases: readonly TailwindRelease[]
    readonly source: ReleaseSource
    /** The newest tested release: the one a new session starts on. */
    readonly defaultTailwind: string

    constructor(
        all: readonly string[],
        tested: readonly string[],
        source: ReleaseSource
    ) {
        const newest = all.at(-1)
        const newestTested = tested.at(-1)
        if (newest === undefined || newestTested === undefined)
            throw new Error(
                'no tested Tailwind release: packages/testkit/edges has no tw-<version> directory'
            )
        this.source = source
        this.defaultTailwind = newestTested
        this.releases = all.toReversed().map((version) => {
            const roles: ReleaseRole[] = []
            if (version === newest && source === 'registry')
                roles.push('latest')
            if (version === FLOOR) roles.push('floor')
            if (tested.includes(version)) roles.push('tested')
            return { version, roles }
        })
    }

    has(version: string): boolean {
        return this.releases.some((release) => release.version === version)
    }

    /**
     * The registry's list, or (offline, or `TX_PLAYGROUND_OFFLINE=1`) the
     * tested releases alone; `source` says which.
     */
    static async load(
        log: (line: string) => void,
        env: Readonly<Record<string, string | undefined>> = process.env
    ): Promise<ReleaseCatalogue> {
        const tested = testedReleases()
        if (env.TX_PLAYGROUND_OFFLINE !== '1') {
            try {
                const response = await fetch(REGISTRY, {
                    headers: {
                        accept: 'application/vnd.npm.install-v1+json',
                    },
                    signal: AbortSignal.timeout(10_000),
                })
                if (!response.ok) throw new Error(`HTTP ${response.status}`)
                const stable = stableReleases(await response.json())
                return new ReleaseCatalogue(
                    [...new Set([...stable, ...tested])].sort(compareVersions),
                    tested,
                    'registry'
                )
            } catch (error) {
                // An unreachable registry is a known state the UI shows; a registry answer
                // that is not a package document is reported as what it is.
                log(
                    `the npm registry list is not available (${error instanceof Error ? error.message : String(error)})`
                )
            }
            log('listing the tested releases only')
        }
        return new ReleaseCatalogue(tested, tested, 'tested-only')
    }
}

/** The versions every cell pins beside the Tailwind release, read from the playground's own manifest. */
export interface CellPins {
    readonly vite: string
    readonly pluginReact: string
    readonly react: string
    readonly reactDom: string
    readonly typesReact: string
    readonly typesReactDom: string
}

export function cellPins(
    manifestFile: string = path.join(APP_DIRECTORY, 'package.json')
): CellPins {
    const manifest = Reader.json(
        readFileSync(manifestFile, 'utf8'),
        manifestFile
    )
    const all = {
        ...manifest.optionalChild('dependencies')?.stringRecord(),
        ...manifest.optionalChild('devDependencies')?.stringRecord(),
    }
    const pin = (name: string): string => {
        const version = all[name]
        if (version === undefined || !STABLE.test(version))
            throw new Error(`${manifestFile} pins no exact version of ${name}`)
        return version
    }
    return {
        vite: pin('vite'),
        pluginReact: pin('@vitejs/plugin-react'),
        react: pin('react'),
        reactDom: pin('react-dom'),
        typesReact: pin('@types/react'),
        typesReactDom: pin('@types/react-dom'),
    }
}
