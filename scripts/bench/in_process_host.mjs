// A bench-only TailwindHost that runs the user-code host's service in the bench's own process, so one `--cpu-prof`
// profile holds the host's work (a child is killed on dispose before it could write its own). No IPC, no validation:
// a profile of the host's computation, not a measurement of the product's round trips.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { REPO } from './env.mjs'

const child = path.join(REPO, 'packages/tailwind/src/child')
const { ReadRecorder } = await import(
    pathToFileURL(path.join(child, 'recorder.ts')).href
)
const { HostService } = await import(
    pathToFileURL(path.join(child, 'service.ts')).href
)

export class InProcessHost {
    #recorder
    #service

    constructor() {
        this.#recorder = new ReadRecorder(path.dirname(child))
        this.#recorder.install()
        this.#service = new HostService(this.#recorder)
        this.#recorder.start()
    }

    async #reply(request) {
        const started = performance.now()
        const result = await this.#service.answer({ id: 0, ...request })
        const ms = performance.now() - started
        return {
            result,
            readSetDigest: this.#service.readSet().digest,
            computeMs: ms,
            totalMs: ms,
        }
    }

    loadState(root, entry) {
        return this.#reply({ kind: 'loadState', root, entry })
    }

    level1(root, options = {}) {
        return this.#reply({
            kind: 'level1',
            root,
            stored: options.stored ?? null,
            prefix: options.prefix ?? null,
            summary: options.summary ?? false,
        })
    }

    level2(options) {
        return this.#reply({ kind: 'level2', summary: options === undefined })
    }

    themeValues(values) {
        return this.#reply({ kind: 'themeValues', values })
    }

    facts(candidates, { bundles = [], suggest = false } = {}) {
        return this.#reply({ kind: 'facts', candidates, bundles, suggest })
    }

    candidateForms(candidates) {
        return this.#reply({ kind: 'candidateForms', candidates })
    }

    build(candidates) {
        return this.#reply({ kind: 'build', candidates })
    }

    buildExact(candidates, inline) {
        return this.#reply({ kind: 'buildExact', candidates, inline })
    }

    authoredCss(foundation) {
        return this.#reply({ kind: 'authoredCss', foundation })
    }

    environment(root, packages) {
        return this.#reply({ kind: 'environment', root, packages })
    }

    stateReads() {
        return this.#reply({ kind: 'stateReads' })
    }

    scan(root, files, contents) {
        return this.#reply({ kind: 'scan', root, files, contents })
    }

    files(root, sources, auto) {
        return this.#reply({ kind: 'files', root, sources, auto })
    }

    evidence() {
        return this.#reply({ kind: 'evidence' })
    }

    config(root, file) {
        return this.#reply({ kind: 'config', root, path: file })
    }

    readSet() {
        return this.#reply({ kind: 'readSet' })
    }

    reset() {
        return this.#reply({ kind: 'reset' })
    }

    async dispose() {}
}
