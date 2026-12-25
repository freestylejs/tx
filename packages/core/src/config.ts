/**
 * `@tailwind-x/core/config`: the helper `tx.config.ts` exports its configuration through. It changes nothing at run time;
 * its parameter type lets the editor underline a misspelt key or a wrong value. The session normalizes the evaluated
 * config and reports every problem as TX0001.
 */
import type { TxConfigInput } from '@tailwind-x/model'

export type {
    TxBuildConfig,
    TxConfig,
    TxConfigInput,
    TxDynamicValuesConfig,
    TxEntryConfig,
    TxEntryInput,
    TxPackageConfig,
    TxPackageSigningKeyConfig,
    TxPackagesPolicyConfig,
    TxPackageTrustPolicy,
    TxPresetInput,
    TxProjectConfig,
    TxSharedConfig,
    TxStrictConfig,
    TxTrustConfig,
    TxTypegenConfig,
} from '@tailwind-x/model'

/** The config as written: an identity whose parameter type checks every key and value in the editor. */
export function defineConfig(config: TxConfigInput): TxConfigInput {
    return config
}
