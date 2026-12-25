import type { RecordType } from '@tailwind-x/model'
import type { KnowledgeStore } from './knowledge_store.ts'

/** The pipeline's store port: serialized queries peek for their entire lifetime, including retained state reads. */
export class QueryStore implements KnowledgeStore {
    readonly #reader: KnowledgeStore
    #current: KnowledgeStore

    constructor(writer: KnowledgeStore, reader: KnowledgeStore) {
        this.#current = writer
        this.#reader = reader
    }

    /** Called only inside the session's queue; a failed query restores the previous store as well. */
    async peek<T>(work: () => Promise<T>): Promise<T> {
        const previous = this.#current
        this.#current = this.#reader
        try {
            return await work()
        } finally {
            this.#current = previous
        }
    }

    get writable(): boolean {
        return this.#current.writable
    }

    read<T>(type: RecordType<T>, key: unknown): Promise<T | undefined> {
        return this.#current.read(type, key)
    }

    write<T>(type: RecordType<T>, key: unknown, value: T): Promise<void> {
        return this.#current.write(type, key, value)
    }

    locate(type: RecordType<unknown>, key: unknown) {
        return this.#current.locate(type, key)
    }

    adopt(
        type: RecordType<unknown>,
        key: unknown,
        staged: string
    ): Promise<void> {
        return this.#current.adopt(type, key, staged)
    }

    touch(type: RecordType<unknown>, key: unknown): Promise<void> {
        return this.#current.touch(type, key)
    }

    discard(type: RecordType<unknown>, key: unknown): Promise<void> {
        return this.#current.discard(type, key)
    }
}
