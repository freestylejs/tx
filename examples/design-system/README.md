# Example design system

A tailwind-x library: its own Token Contract and root Theme Family, and components built from recipes, slot recipes, Style Contracts and run-time variables. Its `tx.config.ts` names both package targets (`package: { linked: 'dist/tx', precompiled: 'dist/precompiled' }`), so one `tx package` writes them, and it ships declarations, so an application with tailwind-x links it (the [dashboard](../dashboard) does) and an application without it imports the precompiled modules.

| What | Where |
| --- | --- |
| Token Contract (colors, radii, spacing, shadows, easing) | `src/tokens.ts` |
| Root Theme Family: light and dark values, native Tailwind colors, structured shadows and easing | `src/theme.ts` |
| A CSS entry without preflight: the application owns the reset | `src/styles.css` |
| Recipe with variants, `tx.member` for per-direction padding | `src/button.tsx` |
| Slot recipe with boolean axes | `src/card.tsx` |
| Style Contracts (`xstyle`): what a caller may change | `src/button.tsx`, `src/card.tsx`, `src/field.tsx` |
| Run-time values (`tx.css.variable`) | `src/avatar.tsx`, `src/progress.tsx` |
| Conditions: `$hover`, `$focusVisible`, `$disabled`, `$placeholder`, `$backdrop`, `$ariaSelected` | `src/field.tsx`, `src/dialog.tsx`, `src/segmented.tsx` |
| The package surface | `src/index.ts` |

```bash
pnpm build && pnpm install                          # at the repository root, once: the packages, then the examples' tx
pnpm --filter @tx-examples/design-system build      # tx package (linked and precompiled) and the declarations
pnpm --filter @tx-examples/design-system dev        # tx package --watch and tsc -w, until Ctrl-C
pnpm --filter @tx-examples/design-system typecheck  # tx prepare and tsc
```

`dev` runs `tx package --watch` and `tsc -w -p tsconfig.build.json` side by side (`dev:package` and `dev:types`): each
edit under `src` rewrites both targets and the declarations. Run it beside the [dashboard](../dashboard)'s `dev`, and an
edit here, a theme value in `src/theme.ts` for one, reaches the running dashboard with no restart.

The build writes:

- `dist/tx/app.txm` (`txManifest`): the linked index that an application with tailwind-x compiles with its own Tailwind;
- `dist/precompiled` (`main`): residual modules and CSS for applications without tailwind-x;
- `dist/types` (`types`): the declarations from `tsc --emitDeclarationOnly`.
