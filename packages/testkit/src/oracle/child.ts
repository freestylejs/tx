/**
 * The oracle's child process: one request, one reply, then it ends when its parent, holding the reply, disconnects (an
 * exit of its own could reach the parent before the reply). Nothing it compiled outlives it.
 */
import { InstalledTailwind, type OracleDesignSystem } from './installed.ts'
import { heldWords } from './held_words.ts'
import { DesignSystemProbe } from './probe.ts'
import {
    isRequest,
    type OracleAnswers,
    type OracleReply,
    type OracleTask,
} from './protocol.ts'
import { valueReads } from './value_reads.ts'
import { VariantProbe } from './variant_probe.ts'

process.on('message', (message: unknown) => {
    void reply(message).then((result) => process.send?.(result))
})

async function reply(
    message: unknown
): Promise<OracleReply<OracleTask['kind']>> {
    try {
        if (!isRequest(message)) throw new Error('not an oracle request')
        const install = new InstalledTailwind(message.tailwind)
        const load = () => install.load(message.sheet)
        return { ok: true, answer: await answer(install, load, message.task) }
    } catch (error) {
        return {
            ok: false,
            error:
                error instanceof Error
                    ? (error.stack ?? error.message)
                    : String(error),
        }
    }
}

async function answer(
    install: InstalledTailwind,
    load: () => Promise<OracleDesignSystem>,
    task: OracleTask
): Promise<OracleAnswers[OracleTask['kind']]> {
    if (task.kind === 'variants')
        return new VariantProbe(load).answer(task.words)
    if (task.kind === 'held') return heldWords(install, load)
    if (task.kind === 'reads') return valueReads(install, load)
    const probe = new DesignSystemProbe(await load())
    switch (task.kind) {
        case 'registry':
            return probe.registry()
        case 'classes':
            return probe.classes(task.names, task.crosses)
        case 'css':
            return probe.css(task.candidates)
    }
}
