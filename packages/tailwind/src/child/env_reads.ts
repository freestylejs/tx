/**
 * How user code reads the environment, reported to a sink (architecture §6 reload). `process.env` goes behind a proxy that
 * reports each variable read with its value as the host was spawned with it (the environment when the hooks install,
 * before any user code, its names matched as the platform matches them): what the child's own code writes, a `.env`
 * loader filling `process.env`, is the child's state, not an input. Node's own loader, `process.loadEnvFile`, reads
 * its file natively, outside the `node:fs` functions `fs_reads.ts` wraps, so the file it is given is reported as read.
 */
import { EnvironmentSnapshot } from '../host/process.ts'

/** What the hooks report; each method decides itself whether to record. */
export interface EnvReadSink {
    /** A read of variable `name`: `value` is what the host was spawned with (`undefined`: unset then). */
    variable(name: string, value: string | undefined): void
    /** A file `process.loadEnvFile` is about to read (its argument, `.env` by default). */
    envFile(file: unknown): void
}

/** Installs the environment proxy and the `process.loadEnvFile` hook. Call once, at host start. */
export function installEnvReads(sink: EnvReadSink): void {
    const env = process.env
    const spawned = new EnvironmentSnapshot(env)
    const report = (name: string | symbol): void => {
        if (typeof name === 'string') sink.variable(name, spawned.get(name))
    }
    process.env = new Proxy(env, {
        get(target, name) {
            report(name)
            return Reflect.get(target, name)
        },
        has(target, name) {
            report(name)
            return Reflect.has(target, name)
        },
    })
    const load = process.loadEnvFile
    if (typeof load !== 'function') return
    process.loadEnvFile = (file?: string | URL | Buffer): void => {
        sink.envFile(file ?? '.env')
        load.call(process, file)
    }
}
