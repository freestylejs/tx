/**
 * Runtime placeholder for `@tailwind-x/core/entries/<id>` imports. The build integration compiles every `tx` use away and
 * removes the import, so a compiled module never loads this file; an uncompiled one reaches it and fails closed with
 * TX1804. Its types come from the `.tx/types/entries.d.ts` that `tx prepare` writes.
 */
import { TxAuthoringError } from './authoring.ts'
import type { TxApi } from './types/api.ts'
import type { TxSchema } from './types/project.ts'

export const tx: TxApi<TxSchema, string> = new Proxy(
    {},
    {
        get() {
            throw new TxAuthoringError(
                'TX1804',
                '@tailwind-x/core/entries/<id> ran without the TX build integration, which compiles tx away before runtime',
                {
                    suggestedResolution:
                        'Build this module with the TX integration for your host (Vite, webpack, Next, PostCSS or the tx CLI).',
                }
            )
        },
    }
) as TxApi<TxSchema, string>
