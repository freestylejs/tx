# Live showcase

A React and Vite app with two independent tailwind-x entries, each with its own CSS entry, sources and root Theme Family: the **app** entry (`index.html`) and the **admin** entry (`admin.html`). Every page renders a scenario catalogue of 52 cases, each reachable as `/?scenario=<id>` (app) or `/admin.html?scenario=<id>`.

| What | Where |
| --- | --- |
| Two entries, one root `@tailwind-x/core` import typed to `app`, `@tailwind-x/core/entries/admin` for admin | `tx.config.ts`, `src/admin/theme.ts` |
| Shared configuration (`presets`) | `src/shared/tx.preset.ts` |
| Token Contract with most Tailwind namespaces; root Theme Family with derived tokens, native colors, structured values and animations | `src/app/design/tokens.ts`, `src/app/design/theme.ts` |
| Theme override (`tx.createThemeOverride`) | `src/app/design/brand.theme.ts` |
| The admin Token Contract and theme | `src/admin/theme.ts` |
| Project utilities and theme values in the CSS entry | `src/app/styles.css`, `src/admin/styles.css` |
| Recipe with compound variants | `src/app/styles/button.ts`, `src/app/components/Button.tsx` |
| Slot recipe with compound variants | `src/app/styles/card.ts`, `src/app/components/Card.tsx` |
| Style Contract and `xstyle` | `src/app/contracts/control.contract.ts`, `src/app/components/Input.tsx` |
| A shared style spread into others | `src/app/styles/shared.ts`, `src/app/contracts/control.contract.ts` |
| Conditions (`tx.condition`): `peer-checked`, `data-open`, child selectors | `src/app/styles/field.ts`, `variants.ts`, `modal.ts`, `icon.ts` |
| Run-time values (`tx.css.variable`) | `src/app/components/Progress.tsx` |
| `tx.css.raw`, explicit properties and bundles | `src/app/styles/utility.ts` |
| Composition (`tx.compose`, `tx.props`, `tx.className`) | `src/app/components/Stack.tsx`, `Badge.tsx`, `Tooltip.tsx` |
| Theme attributes | `src/app/components/ThemeToggle.tsx`, `src/app/Scenarios.tsx` |
| The scenario catalogue and the pages that render it | `src/scenarios/catalog.ts`, `src/app/Scenarios.tsx`, `src/admin/Scenarios.tsx`, `src/*/playground/` |
| Live reload lab: edit the marked value and the page updates in place | `src/app/playground/live-reload.style.ts`, `LiveReloadLab.tsx` |

```bash
pnpm build && pnpm install                      # at the repository root, once: the packages, then the examples' tx
pnpm --filter @tx-examples/react dev            # Vite dev server: open / and /admin.html
pnpm --filter @tx-examples/react build          # both pages in dist/
pnpm --filter @tx-examples/react preview        # serve dist/
pnpm --filter @tx-examples/react typecheck      # tx prepare and tsc
```
