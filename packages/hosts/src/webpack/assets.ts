import path from 'node:path'

/**
 * The webpack asset name of an entry's configured `output` (absolute): its path from the project root, with `/`
 * separators, so `output: './dist/app.css'` is emitted as `dist/app.css` under webpack's `output.path`.
 */
export function assetNameOf(root: string, output: string): string {
    return path.relative(root, output).split(path.sep).join('/')
}
