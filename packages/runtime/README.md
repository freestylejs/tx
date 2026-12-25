# @tailwind-x/runtime

The small runtime of [tailwind-x](https://www.npmjs.com/package/@tailwind-x/core): the merge, recipe and theme kernels that
compiled applications import for their dynamic styles. Install it as a dependency of the application; the compiler
writes the imports, so application code never imports it itself, and a module with only static styles imports nothing.

```bash
pnpm add @tailwind-x/runtime
```

Setup and documentation: [tailwind-x](https://github.com/freestylejs/tx/blob/main/docs/getting-started.md).

MIT licensed.
