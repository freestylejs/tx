# @tailwind-x/core

Write Tailwind classes in typed TypeScript styles. Tailwind-X compiles them with your own Tailwind installation at
build time, so production ships plain CSS and static styles add no JavaScript.

## Requirements

- Node.js `^22.18.0`, `^24.11.0` or `>=26.0.0`, on Linux, macOS or Windows.
- Tailwind CSS 4.x and `@tailwindcss/oxide` 4.x, installed in your project.
- A build host that compiles your modules: Vite 8, webpack 5, or Next.js 16 in webpack mode.
- TypeScript 5.0 or later to type-check against the generated types.

## Start

```bash
pnpm add -D @tailwind-x/core tailwindcss @tailwindcss/oxide vite
pnpm add @tailwind-x/runtime
npx tx init
npx tx prepare
```

```ts
// vite.config.ts
import tx from "@tailwind-x/core/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tx()] });
```

```tsx
import { tx } from "@tailwind-x/core";

const styles = tx.create({
  button: { padding: "p-4", borderRadius: "rounded-lg", $hover: { backgroundColor: "bg-blue-600" } },
});

export const Button = () => <button {...tx.props(styles.button)}>Save</button>;
```

Import the stylesheet `tx init` created once from your application entry (`import "./styles.css";` in
`src/main.tsx`), then run `npx vite` while you work and `npx vite build` for production. `tx build` writes the CSS and
types only; the modules that call `tx` need the host plugin.

## Documentation

- [Getting started](https://github.com/freestylejs/tx/blob/main/docs/getting-started.md)
- [Integrations: Vite, webpack, Next.js, PostCSS and the CLI](https://github.com/freestylejs/tx/blob/main/docs/guides/integrations.md)
- [Configuration](https://github.com/freestylejs/tx/blob/main/docs/reference/configuration.md),
  [keys](https://github.com/freestylejs/tx/blob/main/docs/reference/keys.md),
  [diagnostics](https://github.com/freestylejs/tx/blob/main/docs/reference/diagnostics.md)

MIT licensed. The licenses of the third-party code bundled into the command-line interface are in
`dist/THIRD_PARTY_NOTICES.txt`.
