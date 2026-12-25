# Northwind Billing

A billing dashboard written the tailwind-x way. It links the [example design system](../design-system) (`@tx-examples/design-system`) and re-themes it.

| What | Where |
| --- | --- |
| Application Token Contract and root Theme Family (light, dark, system) | `src/design/tokens.ts`, `src/design/theme.ts` |
| Applying the mode to `<html>`, and the stored mode before the first frame | `src/theme-mode.ts`, `index.html` |
| Re-theming the library's tokens per workspace (`tx.packageTokens`, `tx.createThemeOverride`) | `src/design/accents.ts`, `src/App.tsx` |
| Slot recipe with a boolean axis (active navigation item) | `src/components/Shell.tsx` |
| Responsive variants (`$sm`, `$md`, `$lg`, `$xl`) | `Shell.tsx`, `src/pages/Overview.tsx` |
| Conditional and composed styles (`cond && style`, `tx.compose`) | `src/components/InvoiceTable.tsx` |
| Run-time values (`tx.css.variable`) for the chart bars | `src/components/RevenueChart.tsx` |
| A style built with the library's contract (`inputXstyle.style`) | `src/pages/Settings.tsx`, `src/App.tsx` |
| Linking a package (`packages`, `trust`) | `tx.config.ts` |
| Library recipes, slot recipes, contracts, variables and the native `<dialog>` | `../design-system/src` |

```bash
pnpm build && pnpm install                          # at the repository root, once: the packages, then the examples' tx
pnpm --filter @tx-examples/design-system build      # the design system this app links
pnpm --filter @tx-examples/dashboard dev            # Vite dev server with HMR
pnpm --filter @tx-examples/dashboard build          # production bundle in dist/
pnpm --filter @tx-examples/dashboard typecheck      # tx prepare and tsc
```

To work on the design system and see it in the app, run both dev scripts, each in its own terminal:

```bash
pnpm --filter @tx-examples/design-system dev        # tx package --watch and tsc -w
pnpm --filter @tx-examples/dashboard dev            # Vite dev server with HMR
```

An edit in `../design-system/src` (a component, or a theme value in `src/theme.ts`) is packaged again, and the
dashboard's dev server sees the new linked index and updates the page, with no restart.

`tx.config.ts` links the package (`packages`, `trust`), and the build ships only the library rules of the components `src` imports. The application compiles the library's classes with its own Tailwind and theme; the library's precompiled CSS is not loaded.
