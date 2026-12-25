import {
    isBlocking,
    type ProvidedPackage,
    type TxDiagnostic,
} from '@tailwind-x/model'
import type { HostSupport } from '@tailwind-x/session'
import { diagnosticLines } from '../commands/init/init_report.ts'
import { portableText, relativeFile } from './portable.ts'

/** What `tx doctor` found. The environment is `null` when no session could start (the config failed). */
export interface DoctorFindings {
    readonly version: string
    readonly root: string
    readonly configFile: string
    readonly entries: readonly string[]
    readonly environment: {
        readonly tailwind: ProvidedPackage
        readonly oxide: ProvidedPackage
        readonly hosts: readonly HostSupport[]
    } | null
    /** A failed Tailwind or Oxide (TX1402, TX1404, TX1405), TX0009, or what stopped the session (TX0001). */
    readonly diagnostics: readonly TxDiagnostic[]
    /** Script-order advice; printed only when there is some. */
    readonly advice: readonly string[]
}

/** A diagnostic as `tx check --format json` writes it: project-relative, its fix and its `explain` command. */
export function portableDiagnostic(
    root: string,
    fallbackFile: string,
    diagnostic: TxDiagnostic
): Record<string, unknown> {
    return {
        code: diagnostic.code,
        severity: isBlocking(diagnostic) ? 'error' : 'warning',
        message: portableText(diagnostic.message, root),
        location: diagnostic.location
            ? {
                  file: relativeFile(root, diagnostic.location.file),
                  line: diagnostic.location.line,
                  column: diagnostic.location.column,
              }
            : { file: relativeFile(root, fallbackFile) },
        ...(diagnostic.suggestedResolution
            ? { fix: portableText(diagnostic.suggestedResolution, root) }
            : {}),
        explain: `tx explain ${diagnostic.code}`,
    }
}

const count = (value: number, noun: string) =>
    `${value} ${noun}${value === 1 ? '' : 's'}`

/** The doctor's report: the text lines (`line` and `pretty`) and the `json` document. */
export class DoctorReport {
    readonly #findings: DoctorFindings

    constructor(findings: DoctorFindings) {
        this.#findings = findings
    }

    /** 1 when something stops a build (TX0001, TX1402, TX1404, TX1405), else 0; TX0009 informs. */
    get exitCode(): number {
        return this.#findings.diagnostics.some(isBlocking) ? 1 : 0
    }

    lines(): string[] {
        const { root, configFile, entries, environment, diagnostics, advice } =
            this.#findings
        const lines: string[] = []
        if (environment !== null) {
            lines.push(
                this.#provided('tailwindcss', environment.tailwind),
                this.#provided('@tailwindcss/oxide', environment.oxide),
                `tx doctor: config ${relativeFile(root, configFile)}, entries ${entries.join(', ')}`,
                ...environment.hosts.map(
                    (host) =>
                        `tx doctor: ${host.name} ${host.installed === null ? '' : `${host.installed.version} `}${host.status} (${host.range})`
                )
            )
        }
        lines.push(
            ...diagnostics.flatMap((diagnostic) =>
                diagnosticLines(root, diagnostic, configFile)
            ),
            ...advice.map((line) => `tx: advice: ${line}`)
        )
        const errors = diagnostics.filter(isBlocking).length
        const warnings = diagnostics.length - errors
        lines.push(
            errors === 0 && warnings === 0
                ? 'tx: ok'
                : `tx: ${count(errors, 'error')}, ${count(warnings, 'warning')}`
        )
        return lines
    }

    /** The `json` document (format 1): project-relative paths, the diagnostics as `tx check --format json` writes them. */
    document(): Record<string, unknown> {
        const { version, root, configFile, entries, environment, advice } =
            this.#findings
        return {
            format: 1,
            tool: 'tailwind-x',
            version,
            command: 'doctor',
            ok: this.exitCode === 0,
            config: relativeFile(root, configFile),
            entries,
            tailwind: environment && this.#package(environment.tailwind),
            oxide: environment && this.#package(environment.oxide),
            hosts:
                environment?.hosts.map((host) => ({
                    name: host.name,
                    range: host.range,
                    version: host.installed?.version ?? null,
                    path: host.installed
                        ? relativeFile(root, host.installed.path)
                        : null,
                    status: host.status,
                })) ?? null,
            diagnostics: this.#findings.diagnostics.map((diagnostic) =>
                portableDiagnostic(root, configFile, diagnostic)
            ),
            ...(advice.length > 0 ? { advice } : {}),
        }
    }

    #provided(name: string, provided: ProvidedPackage): string {
        return provided.status === 'found'
            ? `tx doctor: ${name} ${provided.version} at ${relativeFile(this.#findings.root, provided.path)}`
            : `tx doctor: ${name} not loaded (${provided.failure.reason})`
    }

    #package(provided: ProvidedPackage): Record<string, unknown> {
        return provided.status === 'found'
            ? {
                  status: 'found',
                  version: provided.version,
                  path: relativeFile(this.#findings.root, provided.path),
              }
            : {
                  status: 'failed',
                  reason: provided.failure.reason,
                  message: portableText(
                      provided.failure.message,
                      this.#findings.root
                  ),
              }
    }
}
