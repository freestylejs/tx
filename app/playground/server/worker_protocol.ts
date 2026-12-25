// What the broker asks of a session worker over the IPC link, and the check
// the worker makes before acting on it.
import type { FileChange } from '../shared/protocol.ts'
import { readChange, readProjectFile } from '../shared/protocol_read.ts'
import { ReadError, Reader } from '../shared/reader.ts'

export type WorkerRequest =
    | { readonly type: 'files.patch'; readonly changes: readonly FileChange[] }
    | { readonly type: 'css.get'; readonly entryId: string }
    | { readonly type: 'module.get'; readonly file: string }

export type WorkerCommand = WorkerRequest | { readonly type: 'close' }

export function readWorkerCommand(value: unknown): WorkerCommand {
    const reader = Reader.of(value, 'command')
    switch (reader.tag()) {
        case 'close':
            return { type: 'close' }
        case 'files.patch':
            return {
                type: 'files.patch',
                changes: reader.child('changes').asArray(readChange),
            }
        case 'css.get':
            return { type: 'css.get', entryId: reader.string('entryId') }
        case 'module.get':
            return { type: 'module.get', file: readProjectFile(reader, 'file') }
        default:
            throw new ReadError('command.type is not a worker command')
    }
}
