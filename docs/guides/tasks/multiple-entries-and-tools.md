# Several entries, and the CLI loop

Use several entries when parts of one project ship separate stylesheets with their own Tailwind theme, such as an app and an admin. Use the CLI to check, build and explain without a bundler.

## Example

```ts file=tx.config.ts
import { defineConfig } from "@tailwind-x/core/config";

export default defineConfig({
  defaultEntry: "app",
  entries: {
    app: { css: "./src/app/styles.css", include: ["./src/app/**/*.{ts,tsx}"], output: "./dist/app.css" },
    admin: { css: "./src/admin/styles.css", include: ["./src/admin/**/*.{ts,tsx}"], output: "./dist/admin.css" },
  },
});
```

```css file=src/app/styles.css
@import "tailwindcss" source(none);
```

```css file=src/admin/styles.css
@import "tailwindcss" source(none);
@theme {
  --color-admin: #7c3aed;
}
```

```tsx file=src/app/Home.tsx css=p-6
import { tx } from "@tailwind-x/core";

const styles = tx.create({ home: { padding: "p-6" } });

export const Home = () => <main {...tx.props(styles.home)} />;
```

```tsx file=src/admin/Banner.tsx css=bg-admin,text-white
import { tx } from "@tailwind-x/core/entries/admin";

const styles = tx.create({ banner: { backgroundColor: "bg-admin", color: "text-white" } });

export const Banner = () => <div {...tx.props(styles.banner)} />;
```

## The rule to remember

**Match each entry's source patterns and its authoring facade: `@tailwind-x/core` is typed to the default entry, `@tailwind-x/core/entries/<id>` to another.**

- Configured `include` patterns select compilation membership. An explicit entry facade prevents another entry from compiling the file; a facade-free importer of another entry's TX values is foreign too. The root facade does not override source membership, so use the matching entry facade for correct editor types.
- Each entry is typed and compiled against its own CSS entry: `bg-admin` exists in `admin` only.
- A handle of one entry never composes with another's.
- `tx prepare` types every entry; the generated `.tx/env.d.ts` must be in your tsconfig `include`.

## The CLI loop

```bash run=tx
tx check                       # every entry; exit 1 on any error
tx check --entry admin         # only admin; other entries' files untouched
tx check --format json         # one JSON document (schema: @tailwind-x/core/diagnostics.schema.json)
tx check --explain bg-admin    # whether and why a class is in each entry's CSS
tx explain TX1202              # what a code means and how to fix it
tx build                       # write every entry's outputs
```

- `tx check --watch` keeps one session and reports the whole current state on every change, until you stop it.
- `--format line` prints one line per diagnostic, `file:line:col: error TXnnnn: …`, then a `tx: fix TXnnnn: …` line. It is the default when the output is not a terminal. Exit codes: 0 ok, 1 diagnostics, 2 a command line tx refuses.
- `--entry` can be repeated. An entry outside the run that was never prepared is reported as not prepared; run `tx prepare`.

## Common failures

A class another entry's CSS defines is unknown here (TX1202):

```tsx file=src/app/Wrong.tsx project=wrong expect=TX1202
import { tx } from "@tailwind-x/core";

export const wrong = tx.style({ backgroundColor: "bg-admin" });
```

```ts file=tx.config.ts project=wrong
import { defineConfig } from "@tailwind-x/core/config";

export default defineConfig({
  defaultEntry: "app",
  entries: {
    app: { css: "./src/app/styles.css", include: ["./src/app/**/*.{ts,tsx}"], output: "./dist/app.css" },
    admin: { css: "./src/admin/styles.css", include: ["./src/admin/**/*.{ts,tsx}"], output: "./dist/admin.css" },
  },
});
```

```css file=src/app/styles.css project=wrong
@import "tailwindcss" source(none);
```

```css file=src/admin/styles.css project=wrong
@import "tailwindcss" source(none);
@theme {
  --color-admin: #7c3aed;
}
```

| Code | Cause | Fix |
| --- | --- | --- |
| TX0001 | An unknown entry id (`--entry adminn`) or a config error. | The message lists the known entries and the nearest one. |
| TX0009 | The tsconfig does not include `.tx/env.d.ts`. | Add it to `include`. |
| TX0010 | An `include` pattern matches no file. | Fix the pattern. |
| TX1006 | A module takes TX values from two entries. | Split it so each part reads one entry. |

More: [Multiple entries](../../getting-started.md#multiple-entries), the [CLI](../integrations.md#cli) and the [diagnostics reference](../../reference/diagnostics.md).
