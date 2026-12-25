import type {
    AnswerMessage,
    ResolveAnswer,
    ResolutionRead,
} from './protocol.ts'

type AnswerReference = AnswerMessage['answers'][number]

/** Validate a batch's wire tables and reconstruct each shared metadata list once. */
export class ResolverReplyDecoder {
    decode(
        message: AnswerMessage,
        expectedCount: number
    ): ResolveAnswer[] | string {
        if (!Array.isArray(message.answers))
            return 'the resolver child sent invalid answers'
        if (message.answers.length !== expectedCount)
            return `the resolver child answered ${message.answers.length} of ${expectedCount}`

        const reads = message.reads
        if (!Array.isArray(reads) || reads.some((read) => !this.#isRead(read)))
            return 'the resolver child sent invalid metadata'
        if (!Array.isArray(message.groups))
            return 'the resolver child sent invalid metadata groups'

        const groups: ResolutionRead[][] = []
        for (const indices of message.groups) {
            if (!Array.isArray(indices))
                return 'the resolver child sent invalid metadata references'
            const metadata: ResolutionRead[] = []
            for (const index of indices) {
                if (!this.#isIndex(index, reads.length))
                    return 'the resolver child sent invalid metadata references'
                const read = reads[index]
                if (read === undefined)
                    return 'the resolver child sent invalid metadata references'
                metadata.push(read)
            }
            groups.push(metadata)
        }

        const answers: ResolveAnswer[] = []
        for (const answer of message.answers) {
            if (!this.#isAnswer(answer))
                return 'the resolver child sent invalid answer record'
            if (!this.#isIndex(answer.metadata, groups.length))
                return 'the resolver child sent invalid metadata group'
            const metadata = groups[answer.metadata]
            if (metadata === undefined)
                return 'the resolver child sent invalid metadata group'
            answers.push(
                answer.status === 'resolved'
                    ? {
                          status: 'resolved',
                          path: answer.path,
                          packageJsonPath: answer.packageJsonPath,
                          metadata,
                      }
                    : {
                          status: 'not-found',
                          message: answer.message,
                          metadata,
                      }
            )
        }
        return answers
    }

    #isIndex(value: unknown, length: number): value is number {
        return (
            typeof value === 'number' &&
            Number.isSafeInteger(value) &&
            value >= 0 &&
            value < length
        )
    }

    #isRecord(value: unknown): value is Record<string, unknown> {
        return (
            typeof value === 'object' && value !== null && !Array.isArray(value)
        )
    }

    #isRead(value: unknown): value is ResolutionRead {
        return (
            this.#isRecord(value) &&
            typeof value.path === 'string' &&
            (value.kind === 'tsconfig' || value.kind === 'package-manifest') &&
            typeof value.missing === 'boolean' &&
            (value.digest === null || typeof value.digest === 'string')
        )
    }

    #isAnswer(value: unknown): value is AnswerReference {
        return (
            this.#isRecord(value) &&
            typeof value.metadata === 'number' &&
            ((value.status === 'resolved' &&
                typeof value.path === 'string' &&
                (value.packageJsonPath === null ||
                    typeof value.packageJsonPath === 'string')) ||
                (value.status === 'not-found' &&
                    typeof value.message === 'string'))
        )
    }
}
