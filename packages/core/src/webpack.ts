/**
 * `@tailwind-x/core/webpack`: `new TailwindXWebpackPlugin({ config: './tx.config.ts' })` in `webpack.config`; the application
 * imports each configured CSS entry itself (integrations guide, "Webpack").
 */
export {
    TailwindXWebpackPlugin as default,
    type TxWebpackOptions,
} from '@tailwind-x/hosts/webpack'
