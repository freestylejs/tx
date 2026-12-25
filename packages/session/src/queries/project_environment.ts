/**
 * `tx doctor`'s view of a project: its Tailwind and Oxide as the user-code host loads them for a
 * build, and each supported host package (`model`'s support table) with its installed version and status. Every
 * answer comes from the host, which never sees `NODE_PATH`, so doctor and the hosts agree on what they find.
 */
import {
    type InstalledPackage,
    type ProvidedPackage,
    SUPPORTED_HOSTS,
    type SupportStatus,
    supportStatusOf,
    type TailwindHost,
} from '@tailwind-x/model'

/** One supported host package as installed in the project. */
export interface HostSupport {
    readonly name: string
    /** The supported range, as the facade's `peerDependencies` state it. */
    readonly range: string
    /** Its version and real directory, `null` when it does not resolve from the project root. */
    readonly installed: InstalledPackage | null
    readonly status: SupportStatus
}

export interface ProjectEnvironment {
    readonly tailwind: ProvidedPackage
    readonly oxide: ProvidedPackage
    /** In the support table's order. */
    readonly hosts: readonly HostSupport[]
}

export class EnvironmentQuery {
    readonly #root: string
    readonly #host: TailwindHost

    constructor(root: string, host: TailwindHost) {
        this.#root = root
        this.#host = host
    }

    async environment(): Promise<ProjectEnvironment> {
        const { result } = await this.#host.environment(
            this.#root,
            SUPPORTED_HOSTS.map((host) => host.name)
        )
        return {
            tailwind: result.tailwind,
            oxide: result.oxide,
            hosts: SUPPORTED_HOSTS.map((host) => {
                const installed = result.packages[host.name] ?? null
                return {
                    name: host.name,
                    range: host.range.text,
                    installed,
                    status: supportStatusOf(host, installed?.version ?? null),
                }
            }),
        }
    }
}
