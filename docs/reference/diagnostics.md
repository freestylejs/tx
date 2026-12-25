# Diagnostics reference

Every Tailwind-X error and warning carries a stable `TXnnnn` code. Run `tx explain <code>` to print an entry from this catalog in the terminal, or pass `--format json` to read it as structured data. This page is generated from `packages/model/src/diagnostics` by `pnpm docs:diagnostics`.

## TX0xxx — Configuration, files, and build state

### TX0001: Invalid configuration or entry

The TX configuration file, a selected entry ID, or a CLI/bundler invocation is invalid or out of sync with the files on disk.

**Common causes:**

- tx.config.ts is missing, does not default-export a config object, or contains an unknown option.
- An entry ID passed to --entry or defaultEntry does not exist in entries, or uses invalid path characters.
- A CLI inspection command (tx inspect, tx inspect-token, tx inspect-theme) was called without a required query or with an unknown handle ID.
- A source file changed on disk while a build or Webpack loader was reading it, or tx init was run where tx.config.ts already exists.
- An entry's theme locator ("<module>#<export>") does not name a tx.createTheme() Theme Family exported by one of that entry's sources.
- tx package was run with a config whose package names no target (package.linked or package.precompiled).
- A configured Vite CSS entry is not a supported global stylesheet filename, for example a CSS Modules filename (.module.css or .module.pcss).

**How to fix:** Check tx.config.ts against the configuration reference, pass a known entry ID to --entry, or run tx init in a project without an existing config.

**Example:**

```ts
// Wrong
export default defineConfig({
  entries: {
    app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'], ouput: './dist/styles.css' },
  },
})

// Right
export default defineConfig({
  entries: {
    app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'], output: './dist/styles.css' },
  },
})
```

**Guide:** [`docs/guides/integrations.md#cli`](../guides/integrations.md#cli)

### TX0004: Path outside project boundary or invalid file

A source, CSS output, typegen output, package output or signing key path points outside the project root, overlaps another output or traverses a symlink, or a path TX writes cannot be written.

**Common causes:**

- A configured path (include, output, typegen.output, package.linked, package.precompiled, or privateKeyFile) or CSS @source pattern resolves outside the project directory.
- Two entries write CSS to the same output path, or an entry CSS output overlaps the generated .tx directory.
- A source file, directory, or cache entry is a symbolic link or special filesystem node instead of a regular file.
- The knowledge store node_modules/.cache/tailwind-x is not writable, or a file exists where it belongs.

**How to fix:** Keep all include, @source, output, and signing-key paths inside the project root as regular files, keep node_modules/.cache/tailwind-x writable, or build external monorepo packages with "tx package" and link them via "packages" and "trust.packageAllowlist" in tx.config.ts.

**Example:**

```ts
// Wrong
export default defineConfig({
  entries: {
    app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'], output: '../outside/styles.css' },
  },
})

// Right
export default defineConfig({
  entries: {
    app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'], output: './dist/styles.css' },
  },
})
```

**Guide:** [`docs/guides/integrations.md#generated-project-environment`](../guides/integrations.md#generated-project-environment)

### TX0009: Generated types not included by tsconfig

The project tsconfig does not include the generated .tx/env.d.ts file, so TypeScript and your editor read tailwind-x without your project types. This is a warning: it fails no install, tx init or tx prepare.

**Common causes:**

- .tx/env.d.ts is missing from the include array of tsconfig.app.json or tsconfig.json.
- The tsconfig inherits its include through extends, so tx init left it unchanged and printed the line to add to the config that declares it.
- An "exclude" pattern such as ".tx" or "**/.*" removes .tx/env.d.ts from every include line, so tx init left the tsconfig unchanged and printed the "files" line to add: TypeScript does not filter "files" by "exclude".
- typegen.output was changed in tx.config.ts without updating tsconfig.json to include the new <typegen.output>/env.d.ts path.
- A wildcard such as "**/*", or one a framework such as Next.js generates, was expected to match .tx/env.d.ts, but TypeScript skips dot-directories unless explicitly named.

**How to fix:** Add ".tx/env.d.ts" (or your configured "<typegen.output>/env.d.ts") to the "include" array of the tsconfig that covers your source files. When its "exclude" removes the path, list it in "files" instead, which "exclude" does not filter.

**Example:**

```ts
// Wrong
{
  "include": ["src"]
}

// Right
{
  "include": ["src", ".tx/env.d.ts"]
}
```

**Guide:** [`docs/guides/integrations.md#generated-project-environment`](../guides/integrations.md#generated-project-environment)

### TX0010: Include pattern matches no file

An entry include glob in tx.config.ts did not match any source file on disk.

**Common causes:**

- The include pattern has a typo in its directory name or file extension list.
- The directory named by the pattern has no matching source files yet or all matching files were excluded by exclude.

**How to fix:** Update the entry include pattern in tx.config.ts so it matches your source files, or remove the unused pattern.

**Example:**

```ts
// Wrong
export default defineConfig({
  entries: { app: { css: './src/styles.css', include: ['./scr/**/*.{ts,tsx}'] } },
})

// Right
export default defineConfig({
  entries: { app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'] } },
})
```

**Guide:** [`docs/guides/integrations.md#cli`](../guides/integrations.md#cli)

## TX10xx — Static authoring rules

### TX1001: Dynamic utility value

A compile-time TX declaration received a runtime expression, an empty array, or an invalid argument shape instead of a static value.

**Common causes:**

- A style property or utilities array uses a function parameter, runtime variable, or template string interpolation.
- A key's value names a const that holds classes (const ring = ['ring-2'] as const, then boxShadow: ring): a key's value is written in place; share classes through a style spread into the others.
- A property candidate array or utilities array is empty.
- A leaf in tx.defineTokens({...}) holds a string or number value instead of tx.token().
- A dynamic variable binding (variable.set(...)) was passed to tx.compose() or tx.className() instead of tx.props().
- tx.defineStyleContract, tx.css.variable, tx.css.raw, or tx.member was called with missing or non-static arguments.

**How to fix:** Use static string literals in style and token declarations. For runtime values such as percentages or coordinates, declare a variable with tx.css.variable() and bind it in tx.props().

**Example:**

```ts
// Wrong
const styles = tx.create({
  bar: { width: `w-[${percent}%]` },
})

// Right
const progress = tx.css.variable('width', { name: 'progress' })
const styles = tx.create({
  bar: { width: progress.ref },
})
// <div {...tx.props(styles.bar, progress.set(`${percent}%`))} />
```

**Guide:** [`docs/guides/styling.md#dynamic-values`](../guides/styling.md#dynamic-values)

### TX1002: Unsupported spread

A style object spread a value that is not a style written as an object (tx.style, a tx.create member, contract.style) of this project, or a TX call received a spread argument.

**Common causes:**

- A style object spread a tx.compose() result, a recipe call, a whole tx.create() result, or a style of a linked package ({ ...tx.compose(a, b) }).
- A style object spread a plain object, `as const` or not, or a run-time value: only a style written with tx.style({...}), a tx.create member or contract.style({...}) is read at build time.
- A spread argument (...args) was passed to a compile-time TX method call, or tx.create() spread a value among its named styles.

**How to fix:** To share fields, write them once with tx.style({...}) (or a tx.create member, or contract.style) and spread that style where they belong, at any path: tx.style({ ...base, color: '…' }) or { $hover: { ...base } }; a key written after the spread replaces the spread one. To combine finished styles, or a linked package's styles, pass them to tx.props(a, b), tx.className(a, b) or tx.compose(a, b).

**Example:**

```ts
// Wrong
const base = { padding: 'p-4' } as const
const card = tx.style({ ...base, color: 'text-gray-900' })

// Right
const base = tx.style({ padding: 'p-4' })
const card = tx.style({ ...base, color: 'text-gray-900' })
```

**Guide:** [`docs/guides/styling.md#sharing-styles`](../guides/styling.md#sharing-styles)

### TX1003: Non-module-scope TX marker

A compile-time TX declaration (such as tx.create, tx.style, tx.recipe, tx.defineTokens, tx.createTheme, or contract.style) was not declared as a top-level named const, or ran in a file no entry compiles.

**Common causes:**

- tx.create(), tx.style(), tx.recipe(), tx.defineTokens(), tx.createTheme(), or contract.style() was called inside a component, function, or JSX expression.
- A TX declaration was default-exported (export default tx.create(...)) or destructured (const { a } = tx.create(...)) instead of bound to a top-level const.
- A Style Contract was passed around as a runtime value, accessed through a namespace import, or called inline inside tx.props(contract.style({...})).
- tx.css.raw() or tx.member() was written outside a key's value (export const brand = tx.css.raw('bg-[#123]')), or tx.token() or a theme helper outside a token tree or theme values.
- A file that imports and calls tailwind-x is not matched by any entry include pattern in tx.config.ts.

**How to fix:** Bind every compile-time TX declaration to a top-level const (and use named exports), and ensure the file is matched by your entry include patterns in tx.config.ts.

**Example:**

```ts
// Wrong
export function Button() {
  const button = tx.style({ padding: 'p-4' })
  return <button {...tx.props(button)} />
}

// Right
const button = tx.style({ padding: 'p-4' })

export function Button() {
  return <button {...tx.props(button)} />
}
```

**Guide:** [`docs/guides/styling.md#what-a-contract-allows`](../guides/styling.md#what-a-contract-allows)

### TX1004: Unsupported computed property or unknown key

A style, token, or theme object used an unsupported computed property key, or accessed a property or token path that does not exist.

**Common causes:**

- A computed property key [expr] in a style object is not a tx.condition(...) marker.
- A style or theme referenced a token path or namespace that does not exist on the Token Contract (such as tokens.color.missing).
- Code accessed a style handle name that does not exist on a tx.create() sheet.
- t.native.<namespace>["name"] bracket lookup was used instead of the function call form t.native.<namespace>("name").

**How to fix:** Use static property names for style, token, and theme keys, use tx.condition("...") for custom variant keys, and check that referenced token and style names exist.

**Example:**

```ts
// Wrong
const styles = tx.create({
  card: {
    ['&:hover']: { opacity: 'opacity-80' },
  },
})

// Right
const onHover = tx.condition('[&:hover]')
const styles = tx.create({
  card: {
    [onHover]: { opacity: 'opacity-80' },
  },
})
```

**Guide:** [`docs/guides/styling.md#variants`](../guides/styling.md#variants)

### TX1005: Cyclic static dependency

Two or more static declarations, enums, or source modules that TX evaluates at build time depend on each other in a cycle.

**Common causes:**

- Module A imports a TX declaration from module B while module B imports a TX declaration from module A.
- A top-level const or enum used inside a TX declaration references itself directly or through another const.
- A style spreads itself, directly or through another style it spreads (const a = tx.style({ ...b }) with const b = tx.style({ ...a })).

**How to fix:** Break the cycle by moving shared tokens or styles into a separate module that neither side imports back, and by spreading a shared style into the others, never back.

**Guide:** [`docs/guides/styling.md#passing-styles-around`](../guides/styling.md#passing-styles-around)

### TX1006: Unsupported TX binding or argument

The tx facade or a Style Contract was imported or called in an unsupported way, or a recipe or tx.compose() call received a plain object instead of a style handle.

**Common causes:**

- A recipe variant or base was written as a plain style object ({ color: "text-white" }) instead of wrapped in tx.style({ color: "text-white" }).
- tx was imported as a default or namespace import, re-exported, or had a method extracted (const { style } = tx) instead of called as tx.style(...).
- An unknown method was called on tx or on a Style Contract (which only exposes .style()).
- A module imported TX values from two different entries, or tried to compose an uncertified value imported from a linked package.

**How to fix:** Import { tx } by name from "@tailwind-x/core" (or "@tailwind-x/core/entries/<id>"), call tx.<method>(...) directly, and wrap inline recipe styles in tx.style({...}).

**Example:**

```ts
// Wrong
const badge = tx.recipe({
  variants: {
    tone: {
      info: { backgroundColor: 'bg-blue-600' },
    },
  },
})

// Right
const badge = tx.recipe({
  variants: {
    tone: {
      info: tx.style({ backgroundColor: 'bg-blue-600' }),
    },
  },
})
```

**Guide:** [`docs/guides/styling.md#recipes-and-slots`](../guides/styling.md#recipes-and-slots)

### TX1007: Arbitrary function call

A compile-time TX declaration called a JavaScript function or tagged template that cannot be evaluated at build time.

**Common causes:**

- A helper function call was placed inside tx.create(), tx.style(), tx.defineTokens(), or tx.createTheme().
- A tagged template other than tx.css.cssValue`...` was used inside a TX declaration.
- The second argument to tx.createTheme(tokens, (t) => ({...})) is not a synchronous single-parameter arrow function returning an object literal.

**How to fix:** Keep compile-time TX declarations free of runtime function calls. Compute dynamic values outside TX declarations and pass them through tx.css.variable() or recipe arguments.

**Example:**

```ts
// Wrong
const styles = tx.create({
  box: { padding: getPadding() },
})

// Right
const styles = tx.create({
  box: { padding: 'p-4' },
})
```

**Guide:** [`docs/guides/styling.md#typed-styles`](../guides/styling.md#typed-styles)

## TX11xx — Variants and conditions

### TX1101: Unknown variant

A variant key (such as $hover) or tx.condition() segment is not recognized by your project Tailwind installation or conflicts with an existing variant.

**Common causes:**

- A variant key in a style object has a typo (for example $hovr instead of $hover) or is not defined in your CSS entry.
- A selector or variant segment passed to tx.condition("...") is not valid in your installed Tailwind version.

**How to fix:** Use a generated variant key such as $hover, $focusVisible, $md, or $dark, pass a valid single Tailwind variant segment to tx.condition("..."), or declare the custom variant in your CSS entry.

**Example:**

```ts
// Wrong
const box = tx.style({
  $hovr: { opacity: 'opacity-80' },
})

// Right
const box = tx.style({
  $hover: { opacity: 'opacity-80' },
})
```

**Guide:** [`docs/guides/styling.md#variants`](../guides/styling.md#variants)

### TX1102: Multiple segments passed to tx.condition

tx.condition() was called with an empty string, multiple arguments, or a compound variant containing a top-level colon.

**Common causes:**

- A compound variant path such as "md:hover" was passed to a single tx.condition("md:hover") call.
- tx.condition() was called with an empty string "" or with zero or more than one argument.

**How to fix:** Pass a single non-empty variant segment to each tx.condition() call, and nest objects when combining multiple conditions.

**Example:**

```ts
// Wrong
const cond = tx.condition('md:hover')
const box = tx.style({ [cond]: { opacity: 'opacity-80' } })

// Right
const box = tx.style({
  $md: {
    $hover: { opacity: 'opacity-80' },
  },
})
```

**Guide:** [`docs/guides/styling.md#variants`](../guides/styling.md#variants)

### TX1103: Invalid variant composition

A nested combination of variants cannot be composed into a valid Tailwind rule.

> **Reserved:** Reserved in the TX110x variant range; variant and candidate rejections report TX1101 or TX1201.

**Common causes:**

- Variants were nested in an order or combination that Tailwind rejects when building the composed candidate.

**How to fix:** Nest variants in the order Tailwind expects (for example breakpoint outside state: $md: { $hover: ... }).

**Guide:** [`docs/guides/styling.md#variants`](../guides/styling.md#variants)

### TX1104: Missing target capability metadata

A variant has no target-element metadata to prove which element it styles.

> **Reserved:** Reserved in the TX110x variant range; uncertified contract variants report TX1105.

**Common causes:**

- A custom variant was used in a context that requires knowing whether the variant styles the element itself or another element.

**How to fix:** Use a built-in Tailwind variant or one your CSS entry declares with @custom-variant.

**Guide:** [`docs/guides/styling.md#variants`](../guides/styling.md#variants)

### TX1105: Opaque variant rejected by contract

A Style Contract value used a variant whose target element cannot be verified by the compiler.

**Common causes:**

- A contract.style({...}) call used a custom or arbitrary variant whose selector effect is opaque or global.

**How to fix:** Use standard state, responsive, media, container, or theme variants ($hover, $focusVisible, $md, $dark) in contract.style({...}), or move the custom selector into the component implementation.

**Guide:** [`docs/guides/styling.md#what-a-contract-allows`](../guides/styling.md#what-a-contract-allows)

### TX1106: Generated dark condition mismatch

The dark-mode variant condition in the compiled entry does not match the condition generated for its root Theme Family.

> **Reserved:** Reserved in the TX110x variant range; dark-condition drift is reported as TX1268 or TX1706.

**Common causes:**

- The entry dark variant selector drifted from the root Theme Family mode selector.

**How to fix:** Run tx prepare or rebuild the entry so the theme projection and dark variant condition are generated together.

**Guide:** [`docs/guides/tokens-and-themes.md#generated-projection`](../guides/tokens-and-themes.md#generated-projection)

### TX1107: Whitespace in tx.condition segment

tx.condition() received a variant segment containing whitespace, which splits the emitted HTML class attribute into separate tokens so the rule never matches.

**Common causes:**

- An arbitrary variant passed to tx.condition("...") used a literal space inside brackets (for example "[& .child::after]") instead of Tailwind underscore spacing.
- A condition segment had leading, trailing, or embedded whitespace characters.

**How to fix:** Write Tailwind underscore spacing (_) for spaces inside arbitrary variants (for example "[&_.child::after]") and remove leading or trailing whitespace.

**Example:**

```ts
// Wrong
const after = tx.condition('[& .prop-token::after]')
const box = tx.style({ [after]: { opacity: 'opacity-80' } })

// Right
const after = tx.condition('[&_.prop-token::after]')
const box = tx.style({ [after]: { opacity: 'opacity-80' } })
```

**Guide:** [`docs/guides/styling.md#variants`](../guides/styling.md#variants)

## TX12xx — Utilities, authoring keys, tokens, and themes

### TX1201: Unknown utility

A style value contains multiple space-separated classes in one string, is empty, or is not a valid Tailwind utility.

**Common causes:**

- Multiple classes were written in one string with spaces (such as padding: "px-4 py-2" or display: "flex items-center").
- tx.css.raw("") was called with an empty string.
- A candidate in utilities or tx.css.raw() was rejected by the Tailwind parser.
- A plain CSS value such as "1rem" was used instead of a class, or a class omitted the prefix configured in the CSS entry.

**How to fix:** Write Tailwind utilities instead of plain CSS values (padding: "p-4" or "p-[1rem]"). Include the configured prefix, such as "tw:p-4" for prefix(tw). Put each utility under its key, or pass an array of single utilities: padding: ["px-4", "py-2"].

**Example:**

```ts
// Wrong
const box = tx.style({
  padding: 'px-4 py-2',
})

// Right
const box = tx.style({
  padding: ['px-4', 'py-2'],
})
```

**Guide:** [`docs/guides/styling.md#property-candidate-bundles`](../guides/styling.md#property-candidate-bundles)

### TX1202: Utility unavailable in entry

A utility has a valid Tailwind class shape, but your entry Tailwind configuration and theme emit no CSS for it.

**Common causes:**

- The utility has a typo in its scale or theme name (such as "p-banana" or "bg-nonexistent").
- The utility references a custom token or @theme variable that is defined in another entry or not yet declared.
- tx.css.variable() was called with an empty variable name.

**How to fix:** Use a utility name from your entry Tailwind catalog (check the suggested nearest class), or declare the missing token in tx.defineTokens() or @theme in the entry CSS.

**Example:**

```ts
// Wrong
const box = tx.style({
  backgroundColor: 'bg-brand-999',
})

// Right
const box = tx.style({
  backgroundColor: 'bg-blue-600',
})
```

**Guide:** [`docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities`](../guides/styling.md#explicit-property-candidates-and-unclassified-utilities)

### TX1203: Class written under the wrong key

A Tailwind class, token, tx.css.variable() or tx.member() value was written under a key it does not belong to. Every class has exactly one key: a native CSS property in CSS-in-JS spelling, with any direction kept in the class. A class that sets one property has that key; one that sets several has the shorthand that covers them, or else its first property (the first one its value sets, for a class with a value).

**Common causes:**

- A class was written under the key of another property: "border-2" sets border-width and belongs to borderWidth, not border; "items-center" belongs to alignItems, not placeItems; "ring-2" sets box-shadow and belongs to boxShadow.
- A class that sets several properties was written under one that is not its key: "size-4" sets width and height and belongs to width, its first property, not height.
- A class that styles another element was written under another key: "placeholder-gray-400" sets color on ::placeholder and belongs to color; "space-x-4" sets the children's margin and belongs to margin; "divide-y" belongs to borderWidth.
- A token, tx.css.variable() or tx.member() value materialized a class that lands in another key.
- tx.member(property, value) named a property that is not a directional property of the key it is written under (such as paddingTop under margin), or named the key itself.

**How to fix:** Write the class under the key the message names: "size-4 sets width and height; its key is its first property: write it under width", "ring-2 sets box-shadow; write it under boxShadow", "placeholder-gray-400 sets color on ::placeholder; write it under color", "border-2 sets border-width; write it under borderWidth". Aim tx.member() at a directional property of the enclosing key, such as paddingInline under padding.

**Example:**

```ts
// Wrong
const icon = tx.style({
  height: 'size-4',
  border: 'border-2',
})

// Right
const icon = tx.style({
  width: 'size-4',
  borderWidth: 'border-2',
})
```

**Guide:** [`docs/guides/styling.md#keys`](../guides/styling.md#keys)

### TX1204: Class belongs to a key, or key has no variable template

A class whose key is not utilities was written under utilities, or a tx.css.variable() was written under a key no root of which takes a dynamic value. The utilities field holds only the group and peer markers and the classes that set no CSS property, such as [--card-gap:12px] where nothing reads --card-gap.

**Common causes:**

- A class with a key was written in utilities: "p-4" belongs to padding, "size-4" to width, "truncate" to overflow, "sr-only" to position, "antialiased" to WebkitFontSmoothing, and "space-x-4" to margin.
- tx.css.variable() was written under a key whose utility has no dynamic template, so no class can carry the variable.

**How to fix:** Write the class under the key the message names (padding: "p-4", width: "size-4", overflow: "truncate", WebkitFontSmoothing: "antialiased"), and keep utilities for group and peer markers and classes that set no CSS property. Give tx.css.variable() a key one of whose utility roots takes a value.

**Example:**

```ts
// Wrong
const box = tx.style({
  utilities: ['p-4', 'truncate'],
})

// Right
const box = tx.style({
  padding: 'p-4',
  overflow: 'truncate',
})
```

**Guide:** [`docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities`](../guides/styling.md#explicit-property-candidates-and-unclassified-utilities)

### TX1205: Group or peer marker under a variant

A group or peer marker ("group", "peer", "group/name", "peer/name") was placed inside a variant block or given a variant prefix.

**Common causes:**

- A marker such as "group" or "peer" was written inside $hover, $md, or another variant object.
- A variant prefix was attached to a marker string (such as "hover:group").

**How to fix:** Place "group" and "peer" markers in utilities at the top level of the parent style, and use $groupHover or $peerFocus on the target element.

**Example:**

```ts
// Wrong
const parent = tx.style({
  $hover: { utilities: 'group' },
})

// Right
const parent = tx.style({
  utilities: 'group',
})
```

**Guide:** [`docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities`](../guides/styling.md#explicit-property-candidates-and-unclassified-utilities)

### TX1206: Inconsistent key metadata from the Tailwind install

The knowledge TX derived from the resolved Tailwind install is inconsistent: a class it lists has no key, or a key names a property the class does not set. TX derives this knowledge itself, so the install changed while TX was reading it.

**Common causes:**

- tailwindcss, a plugin or a file it reads changed in node_modules while TX was reading it.

**How to fix:** Run the command again: TX reloads Tailwind when its files change. If it persists, run tx build --no-cache and report it with the Tailwind version.

### TX1208: Direct arbitrary literal disabled

An arbitrary Tailwind value, property, or modifier (such as "p-[1rem]" or "bg-[#fff]") was used while strict.disableArbitraryLiteral is enabled.

**Common causes:**

- strict.disableArbitraryLiteral is set to true in tx.config.ts and a style used a bracketed arbitrary utility directly.

**How to fix:** Replace the arbitrary literal with a design token or catalog utility, wrap intentional one-off escapes in tx.css.raw("..."), or set strict.disableArbitraryLiteral: false in tx.config.ts.

**Example:**

```ts
// Wrong
const box = tx.style({
  backgroundColor: 'bg-[#123456]',
})

// Right
const box = tx.style({
  backgroundColor: tx.css.raw('bg-[#123456]'),
})
```

**Guide:** [`docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities`](../guides/styling.md#explicit-property-candidates-and-unclassified-utilities)

### TX1209: Not an authoring key

A property name in a style object or in a Style Contract's keys is not a key. The keys are the native CSS properties in CSS-in-JS spelling, with each directional property folded into its direction group, and utilities. There are no Tailwind-made keys.

**Common causes:**

- A directional property was used as a key, such as paddingTop, top or borderTop. Direction stays in the class, under the direction group: padding: "pt-2", inset: "top-0", border for the side shorthands.
- A name that is no CSS property was used as a key, such as marginX (write margin: "mx-4"), or a name of no CSS property such as shadow, ring, size, space, divideWidth, placeholderColor or fontSmoothing (write boxShadow: "shadow-sm", width: "size-4", margin: "space-x-4", borderWidth: "divide-y", color: "placeholder-gray-400", WebkitFontSmoothing: "antialiased").
- A key name has a typo (such as paddng instead of padding), or a variant name was written without its leading $.

**How to fix:** For a directional property, use the key the message names ("paddingTop" is not a key: write its classes under padding). For a name of no CSS property, use the property the class sets. The class keeps its direction: padding: "pt-2", margin: "mx-4", inset: "top-0".

**Example:**

```ts
// Wrong
const box = tx.style({
  paddingTop: 'pt-2',
  marginX: 'mx-4',
})

// Right
const box = tx.style({
  padding: 'pt-2',
  margin: 'mx-4',
})
```

**Guide:** [`docs/guides/styling.md#keys`](../guides/styling.md#keys)

### TX1211: Bundle sets a longhand twice

Two classes of one array value (a bundle) set the same CSS longhand to different values. A bundle is one unordered write, so its result would depend on an order it does not have. Only a bundle is checked: the fields of one style apply in the order they are written and never collide.

**Common causes:**

- A bundle holds two classes that compete on one longhand, such as padding: ["p-4", "p-2"] or padding: ["ps-4", "pl-2"].
- A bundle refines a shorthand with a narrower class that cannot win the cascade, such as padding: ["p-4!", "pt-2"].
- A utilities array holds two classes that set one longhand to different values.

**How to fix:** Keep one of the two classes, or refine a shorthand with a narrower class that wins the cascade, such as padding: ["p-4", "pt-2"]. To let one class replace another, write it in a later style: a later write wins (tx.props(base, override)).

**Example:**

```ts
// Wrong
const box = tx.style({
  padding: ['p-4', 'p-2'],
})

// Right
const box = tx.style({
  padding: ['p-4', 'pt-2'],
})
```

**Guide:** [`docs/guides/styling.md#property-candidate-bundles`](../guides/styling.md#property-candidate-bundles)

### TX1212: Field has no effect

A field written in a style object is removed entirely by a later field of the same object: the fields of one style apply in the order they are written, and the later one sets everything the earlier one sets. This is an information note; it never fails a build.

**Common causes:**

- A field is followed by a field whose class also sets every property it sets, such as alignItems: "items-start" followed by placeItems: "place-items-center", or height: "h-2" followed by width: "size-4".
- A field is followed by fields that together remove everything it sets, such as width: "size-4" followed by height: "h-2" and width: "w-8".

**How to fix:** Remove the field the message names, or write it after the later field it names if it should win there. Fields of a spread style are overridden silently and never reported: a style is spread to be overridden.

**Example:**

```ts
// Wrong
const row = tx.style({
  alignItems: 'items-start',
  placeItems: 'place-items-center',
})

// Right
const row = tx.style({
  placeItems: 'place-items-center',
  alignItems: 'items-start',
})
```

**Guide:** [`docs/guides/styling.md#composition`](../guides/styling.md#composition)

### TX1213: Narrowing not certified

A later class only narrows an earlier one, but the installed Tailwind's stylesheet order is not certified to let the later class win for that pair, so the earlier class is removed whole instead of kept beside it. The message names both classes. This is an information note; it never fails a build.

**Common causes:**

- The installed Tailwind's order does not place the later class after every catalog class of another key that covers it, or does not place the earlier class before every catalog class of another key that it covers, as can happen with a project @utility or a plugin utility.

**How to fix:** Nothing is required: the later class applies and the earlier one is removed, as for any shared write. To keep what the earlier class set beside the later class, write those properties under their own keys instead, such as justifyItems: "justify-items-center" with alignItems: "items-start" in place of placeItems: "place-items-center".

**Guide:** [`docs/guides/styling.md#composition`](../guides/styling.md#composition)

### TX1214: Class not in the generated types

A class written as a plain string compiles under its key, but it cannot be listed from your Tailwind, so it is in no generated type: editors do not complete it and TypeScript rejects the string. The message names the class and the key. This is a warning; it never fails a build.

**Common causes:**

- A plugin or config registers the class in a way that cannot be listed, such as a matchUtilities() value that is not an enumerable property.

**How to fix:** Write the class as tx.css.raw("..."): it has the same type under every key, and the compiler still checks the class, its key and any Style Contract. Or register the value so that it can be listed (an enumerable property), and run tx prepare.

**Example:**

```ts
// Wrong
const card = tx.style({
  filter: 'filter-haze',
})

// Right
const card = tx.style({
  filter: tx.css.raw('filter-haze'),
})
```

**Guide:** [`docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities`](../guides/styling.md#explicit-property-candidates-and-unclassified-utilities)

### TX1251: Unsupported Tailwind theme namespace

tx.defineTokens() or a linked package used a top-level token namespace that your installed Tailwind version does not expose, or a namespace group is not an object.

**Common causes:**

- A top-level key in tx.defineTokens() is plural or misspelled (such as colors instead of color, or space instead of spacing).
- A token namespace branch in tx.defineTokens() was assigned a primitive instead of a nested token object.

**How to fix:** Use a Tailwind v4 theme namespace supported by your installation (such as color, spacing, radius, font, text, fontWeight, tracking, leading, shadow, insetShadow, dropShadow, blur, ease, animate, breakpoint, container).

**Example:**

```ts
// Wrong
export const tokens = tx.defineTokens({
  colors: { surface: tx.token() },
})

// Right
export const tokens = tx.defineTokens({
  color: { surface: tx.token() },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#token-contracts-define-shape-not-values`](../guides/tokens-and-themes.md#token-contracts-define-shape-not-values)

### TX1252: Incomplete theme

A Theme Family created with tx.createTheme() is missing one or more tokens from its Token Contract, or a token/theme declaration is empty or missing required arguments.

**Common causes:**

- A token added to tx.defineTokens() was not given a value in tx.createTheme().
- A Token Contract exists in the entry with no complete tx.createTheme() implementation.
- tx.defineTokens(), a nested token group, or tx.createThemeOverride() was given an empty object {}.
- tx.createThemeOverride() was given a Token Contract instead of the Theme Family tx.createTheme() returned (or tx.packageTokens(...) for a library's tokens).

**How to fix:** Provide a value for every token leaf of the Token Contract in tx.createTheme(), or use tx.createThemeOverride() when intentionally overriding only a subset of tokens.

**Example:**

```ts
// Wrong
const tokens = tx.defineTokens({
  color: { surface: tx.token(), text: tx.token() },
})
export const theme = tx.createTheme(tokens, {
  color: { surface: '#ffffff' },
})

// Right
const tokens = tx.defineTokens({
  color: { surface: tx.token(), text: tx.token() },
})
export const theme = tx.createTheme(tokens, {
  color: { surface: '#ffffff', text: '#111827' },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector`](../guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector)

### TX1253: Unknown theme token

tx.createTheme() or tx.createThemeOverride() assigned a token key or namespace that is not declared in its Token Contract.

**Common causes:**

- A key in the theme values object has a typo (such as color.forground instead of color.foreground).
- A token was added to tx.createTheme() without first declaring it with tx.token() in tx.defineTokens().

**How to fix:** Rename the key to match the Token Contract (check the suggested nearest token name) or declare the new token in tx.defineTokens().

**Example:**

```ts
// Wrong
export const theme = tx.createTheme(tokens, {
  color: { surface: '#ffffff', forground: '#111827' },
})

// Right
export const theme = tx.createTheme(tokens, {
  color: { surface: '#ffffff', foreground: '#111827' },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector`](../guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector)

### TX1254: Build-static token cannot depend on color mode

A token in a build-static or resource namespace (such as breakpoint, container, or animate) was assigned a [light, dark] mode tuple or derived from a mode-dependent token.

**Common causes:**

- A breakpoint, container, or animate token was given a [light, dark] array in tx.createTheme().
- A build-static token referenced another token whose value changes between light and dark modes.

**How to fix:** Assign a single mode-independent scalar value to breakpoint, container, and animate tokens.

**Example:**

```ts
// Wrong
export const theme = tx.createTheme(tokens, {
  breakpoint: { md: ['48rem', '52rem'] },
})

// Right
export const theme = tx.createTheme(tokens, {
  breakpoint: { md: '48rem' },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector`](../guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector)

### TX1255: Invalid light/dark tuple

A token value array in tx.createTheme() or tx.createThemeOverride() does not have exactly two elements [light, dark].

**Common causes:**

- An array with one element or three or more elements was assigned to a token.
- An array of font families or shadow layers was passed directly instead of wrapped in { family: [...] } or tx.css.shadow([...]).

**How to fix:** Pass either a single shared value or a two-element [light, dark] tuple. For multi-layer shadows or font stacks, wrap them in tx.css.shadow([...]) or { family: [...] }.

**Example:**

```ts
// Wrong
export const theme = tx.createTheme(tokens, {
  color: { surface: ['#ffffff'] },
})

// Right
export const theme = tx.createTheme(tokens, {
  color: { surface: ['#ffffff', '#111827'] },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector`](../guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector)

### TX1256: Token path normalization collision

Two token keys normalize to the same Tailwind CSS variable name, a token path starts with DEFAULT, or two Token Contracts share the same declaration identity.

**Common causes:**

- CamelCase and kebab-case sibling keys (such as controlX and control-x) normalize to the same --<namespace>-control-x variable.
- DEFAULT was used at the top level of a namespace (such as color.DEFAULT) instead of under a group (color.brand.DEFAULT).
- A token key contains only punctuation or characters that strip to an empty segment.

**How to fix:** Give each token a distinct normalized name (for example keep controlX and remove control-x) and use DEFAULT only inside a nested token group.

**Example:**

```ts
// Wrong
export const tokens = tx.defineTokens({
  spacing: {
    controlX: tx.token(),
    'control-x': tx.token(),
  },
})

// Right
export const tokens = tx.defineTokens({
  spacing: {
    controlX: tx.token(),
  },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#token-contracts-define-shape-not-values`](../guides/tokens-and-themes.md#token-contracts-define-shape-not-values)

### TX1257: Duplicate token authority

A CSS variable defined in your CSS @theme block has the same name as a token declared in tx.defineTokens().

**Common causes:**

- Both src/styles.css (@theme { --color-surface: ... }) and tx.defineTokens({ color: { surface: tx.token() } }) define the same --color-surface variable.

**How to fix:** Keep each design token in one place: remove the duplicate variable from the CSS @theme block and assign its value in tx.createTheme(), or remove it from tx.defineTokens().

**Guide:** [`docs/guides/tokens-and-themes.md#generated-projection`](../guides/tokens-and-themes.md#generated-projection)

### TX1258: Cyclic token dependency

Two or more derived tokens in tx.createTheme(tokens, (t) => ...) reference each other in a cycle in light or dark mode.

**Common causes:**

- Token A references t.<namespace>.B while token B references t.<namespace>.A in the same color mode.

**How to fix:** Break the cycle by giving one of the tokens a concrete CSS value or native primitive reference.

**Example:**

```ts
// Wrong
export const theme = tx.createTheme(tokens, (t) => ({
  color: {
    surface: t.color.panel,
    panel: t.color.surface,
  },
}))

// Right
export const theme = tx.createTheme(tokens, (t) => ({
  color: {
    surface: '#ffffff',
    panel: t.color.surface,
  },
}))
```

**Guide:** [`docs/guides/tokens-and-themes.md#derived-tokens`](../guides/tokens-and-themes.md#derived-tokens)

### TX1259: Missing token reference

A style, derived theme value, theme override, or CLI inspection command referenced a token, Token Contract, or Theme Family that does not exist in the entry.

**Common causes:**

- A derived token or tx.css.cssValue`...` template referenced a token that is not part of the entry Token Contract.
- tx.createThemeOverride() or tx inspect-theme / tx inspect-token named a Theme Family or token path that does not exist in the entry.
- An entry defines a Theme Family or Theme Override whose Token Contract is not included in the entry.

**How to fix:** Reference a token declared in the entry Token Contract, ensure both the Token Contract and Theme Family are included in the entry, or check the token/theme name passed to tx inspect-token / tx inspect-theme.

**Guide:** [`docs/guides/tokens-and-themes.md#derived-tokens`](../guides/tokens-and-themes.md#derived-tokens)

### TX1260: Missing or multiple root Theme Families

An entry that defines a Token Contract does not have a single unambiguous root Theme Family.

**Common causes:**

- tx.defineTokens() was declared in the entry, but no tx.createTheme() call creates a root Theme Family for it.
- More than one complete root Theme Family exists in the entry without a theme locator in tx.config.ts, or two complete Theme Families target the same Token Contract.

**How to fix:** Create one root Theme Family with tx.createTheme(tokens, ...). If an entry intentionally has a second complete family for another contract, pass { root: false } on the non-root family or set theme: "./path/to/theme.ts#exportName" in tx.config.ts.

**Example:**

```ts
// Wrong
export const first = tx.createTheme(tokens, { color: { surface: '#fff' } })
export const second = tx.createTheme(tokens, { color: { surface: '#000' } })

// Right
export const rootTheme = tx.createTheme(tokens, { color: { surface: ['#fff', '#000'] } })
export const altTheme = tx.createThemeOverride(rootTheme, { color: { surface: '#f5f5f5' } })
```

**Guide:** [`docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector`](../guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector)

### TX1261: Theme value type mismatch

A token value in tx.createTheme() or tx.createThemeOverride(), a structured CSS helper, or a theme mode argument has an invalid type or format.

**Common causes:**

- A token value is empty, contains CSS declaration delimiters (; or {}), or does not match its namespace type (for example a negative line-height, a font weight outside 1..1000, or cubic-bezier x coordinates outside 0..1).
- tx.css.shadow() was called with an empty array, or tx.css.cubicBezier() was not given four finite numbers.
- appTheme.attrs(mode), defaultMode, or tx inspect-theme --mode was passed a string other than "light", "dark", or "system".
- tx.createThemeOverride() attempted to override a build-static token namespace such as breakpoint or container.

**How to fix:** Provide a valid CSS value for the token namespace (use tx.css.shadow([...]) for multi-layer shadows, tx.css.cubicBezier(x1, y1, x2, y2) with x in 0..1, and "light" | "dark" | "system" for theme modes).

**Example:**

```ts
// Wrong
export const theme = tx.createTheme(tokens, {
  ease: { snappy: tx.css.cubicBezier(1.4, 0, 0.2, 1) },
})

// Right
export const theme = tx.createTheme(tokens, {
  ease: { snappy: tx.css.cubicBezier(0.4, 0, 0.2, 1) },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#structured-values`](../guides/tokens-and-themes.md#structured-values)

### TX1262: Invalid animation resource

An animate token in tx.createTheme() did not use tx.css.animation({ value, keyframes }) or has invalid keyframe rules.

**Common causes:**

- An animate token was assigned a plain string instead of tx.css.animation({ value, keyframes }).
- keyframes in tx.css.animation() is empty, uses an invalid selector (not from, to, or a percentage), or has empty/invalid CSS declarations.

**How to fix:** Define animate tokens with tx.css.animation({ value: "<shorthand>", keyframes: { from: {...}, to: {...} } }) using valid keyframe selectors and static property values.

**Example:**

```ts
// Wrong
export const theme = tx.createTheme(tokens, {
  animate: { fadeIn: 'fade-in 200ms ease-out' },
})

// Right
export const theme = tx.createTheme(tokens, {
  animate: {
    fadeIn: tx.css.animation({
      value: 'fade-in 200ms ease-out',
      keyframes: { from: { opacity: '0' }, to: { opacity: '1' } },
    }),
  },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#structured-values`](../guides/tokens-and-themes.md#structured-values)

### TX1263: Token namespace cannot be used in this key

A token reference was used under a key with no single utility root to carry it. A root carries a token when Tailwind's CSS shows it takes the token's namespace, its class is of that key on the element, and it sets nothing outside the key; among those, the one whose class covers every other's is chosen. The message lists the roots tried.

**Common causes:**

- A token from one namespace (such as tokens.color.surface) was assigned to a key no root of which takes it (such as padding), or one whose root ignores it (flex: tokens.spacing.4; flex-4 does not read the spacing scale).
- Several roots of the key take the namespace and each sets something different, such as a color token under boxShadow (shadow-*, inset-shadow-*, ring-*, inset-ring-* and ring-offset-* each color a different layer).
- tx.member() was needed: under a direction group, a token aimed at one direction goes through tx.member("paddingInline", token).

**How to fix:** Write the class directly (boxShadow: "ring-blue-500"), assign the token to a key one of whose roots takes it, or wrap it in tx.member("<directional property>", token) to aim it at one direction.

**Example:**

```ts
// Wrong
const box = tx.style({
  padding: tokens.color.surface,
})

// Right
const box = tx.style({
  backgroundColor: tokens.color.surface,
})
```

**Guide:** [`docs/guides/styling.md#typed-styles`](../guides/styling.md#typed-styles)

### TX1264: Tailwind default override not declared

tx.defineTokens() declared a token name that replaces a built-in Tailwind default theme variable without { override: "tailwind-default" }, or passed an invalid override value.

**Common causes:**

- A token such as color.red.500, spacing.4, or breakpoint.md collides with Tailwind default theme variables and was declared as tx.token() without override metadata.
- tx.token({ override: ... }) was passed a value other than "tailwind-default".

**How to fix:** Pass { override: "tailwind-default" } to tx.token() when intentionally replacing a built-in Tailwind variable, or choose a project-specific token name.

**Example:**

```ts
// Wrong
export const tokens = tx.defineTokens({
  breakpoint: { md: tx.token() },
})

// Right
export const tokens = tx.defineTokens({
  breakpoint: { md: tx.token({ override: 'tailwind-default' }) },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#token-contracts-define-shape-not-values`](../guides/tokens-and-themes.md#token-contracts-define-shape-not-values)

### TX1265: Theme projection failure

TX projected a token namespace as runtime values, var() references to the theme's backing variables, but a variant of the entry resolves values in that namespace, and a media query or selector cannot read var().

**Common causes:**

- A project @custom-variant or a plugin's variant reads a theme namespace that tx.defineTokens() also fills, such as a custom breakpoint namespace; Tailwind's own variants read only --breakpoint and --container, which TX projects as build-static values.

**How to fix:** Put those tokens in a namespace no variant reads, or define the variant over the breakpoint or container namespace, whose tokens TX projects as plain @theme values.

**Guide:** [`docs/guides/tokens-and-themes.md#generated-projection`](../guides/tokens-and-themes.md#generated-projection)

### TX1266: Unknown native theme primitive

t.native.<namespace>("<name>") in tx.createTheme() referenced a primitive that does not exist or whose value and dependencies cannot be certified from your installed Tailwind default theme.

**Common causes:**

- The primitive name has a typo or includes the namespace prefix (such as t.native.color("color-red-500") or t.native.color("red-999")).
- An installed default depends on an unavailable or cyclic custom property, or contains an expression whose stable value TX cannot certify.

**How to fix:** Use an unprefixed, certifiable primitive name from your installed Tailwind default theme (such as t.native.color("red-500") or t.native.radius("lg")), or provide a literal CSS value.

**Example:**

```ts
// Wrong
export const theme = tx.createTheme(tokens, (t) => ({
  color: { danger: t.native.color('color-red-500') },
}))

// Right
export const theme = tx.createTheme(tokens, (t) => ({
  color: { danger: t.native.color('red-500') },
}))
```

**Guide:** [`docs/guides/tokens-and-themes.md#native-tailwind-theme-primitives`](../guides/tokens-and-themes.md#native-tailwind-theme-primitives)

### TX1267: Namespace cannot host native theme primitives

t.native.<namespace>(...) was called on a build-static or resource namespace (such as animate, breakpoint, or container) that cannot be referenced as a runtime CSS variable.

**Common causes:**

- A theme builder attempted to read t.native.breakpoint(...), t.native.container(...), or t.native.animate(...).

**How to fix:** Write literal CSS values for breakpoint, container, and animate tokens instead of calling t.native on those namespaces.

**Example:**

```ts
// Wrong
export const theme = tx.createTheme(tokens, (t) => ({
  breakpoint: { md: t.native.breakpoint('md') },
}))

// Right
export const theme = tx.createTheme(tokens, () => ({
  breakpoint: { md: '48rem' },
}))
```

**Guide:** [`docs/guides/tokens-and-themes.md#native-tailwind-theme-primitives`](../guides/tokens-and-themes.md#native-tailwind-theme-primitives)

### TX1268: User dark variant replaced by the theme mode condition

An entry defines a Token Contract and its CSS also declares @custom-variant dark, which TX replaces with the root theme mode selector.

**Common causes:**

- The entry CSS file contains a @custom-variant dark rule while the entry also uses tx.defineTokens() and tx.createTheme().

**How to fix:** Remove @custom-variant dark from the entry CSS when using TX tokens and themes, and control dark mode with appTheme.attrs("dark" | "light" | "system") (data-tx-mode).

**Guide:** [`docs/guides/tokens-and-themes.md#theme-application`](../guides/tokens-and-themes.md#theme-application)

## TX13xx — Style Contracts and dynamic variables

### TX1301: Key not allowed by Style Contract

A contract.style({...}) value set a property outside the keys its Style Contract allows, or a module declared two Style Contracts with one name. A class is admitted when every property it sets lies in what the contract's keys can write.

**Common causes:**

- A contract value was written under a key the contract does not list, such as padding: "p-8" under tx.defineStyleContract(name, { keys: ["color"] }).
- A class also sets a property outside the allowed keys: "text-sm/6" also sets line-height, so a contract that allows fontSize alone rejects it, and "place-items-center" also sets justify-items, so allowing alignItems alone rejects it.
- Two tx.defineStyleContract() calls in the same module used the same public contract name.

**How to fix:** Add the key the message names to the contract's keys if callers may set it ("text-sm/6 also sets line-height; allow lineHeight"), or write a class that sets only allowed properties. Allowing width and height admits size-4, and allowing padding admits pt-2.

**Example:**

```ts
// Wrong
const badgeXstyle = tx.defineStyleContract('Badge.xstyle', {
  keys: ['color', 'fontSize'],
})
export const dense = badgeXstyle.style({ fontSize: 'text-sm/6' })

// Right
const badgeXstyle = tx.defineStyleContract('Badge.xstyle', {
  keys: ['color', 'fontSize', 'lineHeight'],
})
export const dense = badgeXstyle.style({ fontSize: 'text-sm/6' })
```

**Guide:** [`docs/guides/styling.md#style-contracts`](../guides/styling.md#style-contracts)

### TX1302: Contract value targets another element

A Style Contract value styles a descendant, sibling or pseudo-element instead of the element itself, under any contract.

**Common causes:**

- contract.style({...}) used a pseudo-element variant ($before, $after, $placeholder) or a condition that targets children or siblings (tx.condition("[&>svg]")).
- contract.style({...}) used a class that styles other elements, such as margin: "space-x-4", borderWidth: "divide-y" or color: "placeholder-gray-400".

**How to fix:** Style child elements and pseudo-elements inside the component, or give that element a style or contract of its own.

**Example:**

```ts
// Wrong
export const withIcon = buttonXstyle.style({
  [tx.condition('[&>svg]')]: { color: 'text-white' },
})

// Right
export const withColor = buttonXstyle.style({
  $hover: { color: 'text-white' },
})
```

**Guide:** [`docs/guides/styling.md#what-a-contract-allows`](../guides/styling.md#what-a-contract-allows)

### TX1304: Utilities class rejected

A Style Contract value included a class under utilities: a group/peer marker or another class whose key is utilities. A contract allows keys, and utilities is none.

**Common causes:**

- contract.style({...}) used utilities: "group" or utilities: "peer".
- contract.style({...}) used another utilities class, such as utilities: "[--card-gap:12px]".

**How to fix:** Use only classes whose properties lie in the contract's keys inside contract.style({...}), and keep utilities classes and group/peer markers on the component's own style.

**Guide:** [`docs/guides/styling.md#what-a-contract-allows`](../guides/styling.md#what-a-contract-allows)

### TX1305: Dynamic variable rejected

A dynamic CSS variable was used inside a Style Contract, while dynamicValues.mode is "forbid", or with an invalid namespace or .set() call.

**Common causes:**

- contract.style({...}) referenced a tx.css.variable() ref.
- dynamicValues.mode is set to "forbid" in tx.config.ts and the entry declared a tx.css.variable().
- dynamicValues.namespace in tx.config.ts was set to a value other than "tx", or variable.set() was called without a single value argument.

**How to fix:** Use static utilities or design tokens in contract.style({...}), keep dynamicValues.mode: "css-variable" and dynamicValues.namespace: "tx" when using tx.css.variable(), and pass one argument to variable.set(value).

**Guide:** [`docs/guides/styling.md#dynamic-values`](../guides/styling.md#dynamic-values)

### TX1306: Unresolved style handle or contract

A style handle, recipe, or Style Contract referenced in a module could not be resolved to its compile-time declaration.

**Common causes:**

- A contract.style(...) receiver or handle reference could not be traced back to a valid top-level declaration.

**How to fix:** Declare the style or Style Contract as a top-level named const and import it directly by name.

**Guide:** [`docs/guides/styling.md#what-a-contract-allows`](../guides/styling.md#what-a-contract-allows)

## TX14xx — Tailwind and scanner installation

### TX1401: Loaded Tailwind state does not match the installed Tailwind

The Tailwind state the user-code host loaded for an entry came from a different tailwindcss version than the one the project root resolves now.

**Common causes:**

- tailwindcss was upgraded, downgraded or reinstalled while a dev server or a watching check kept the state of the previous version loaded.

**How to fix:** Run the build again, or save the entry CSS so the session loads the state again; TX resolves tailwindcss from the project root only.

### TX1402: Tailwind could not load the entry

The user-code host could not resolve tailwindcss from the project root, or your Tailwind failed to load the entry CSS: a missing file, a CSS syntax error, a broken @import, or a @plugin or @config that could not be found or threw.

**Common causes:**

- tailwindcss is not installed in the project; TX never uses a copy of its own.
- The entry css file configured in tx.config.ts does not exist, or contains a CSS syntax error, a broken @import, or a malformed @source rule.
- A JavaScript @plugin or @config referenced by the CSS entry could not be resolved or threw an error while Tailwind loaded it.

**How to fix:** Install tailwindcss in the project (pnpm add -D tailwindcss), check that the entry css file exists, and fix the syntax, @import, @plugin or @config error the message names.

**Guide:** [`docs/guides/integrations.md#cli`](../guides/integrations.md#cli)

### TX1403: Candidate canonicalization failure

A style value or @source inline() candidate is not a valid Tailwind utility in your project Tailwind installation.

> **Reserved:** Reserved; malformed style candidates report TX1201 and unavailable utilities report TX1202.

**Common causes:**

- A plain CSS value (such as padding: "1rem" or color: "#ff0000") was written instead of a Tailwind utility ("p-4", "p-[1rem]", "text-[#ff0000]").
- A utility omitted its configured Tailwind prefix (such as "p-4" instead of "tw:p-4" for prefix(tw)).
- A candidate in @source inline("...") in the entry CSS failed to parse.

**How to fix:** Write a Tailwind utility ("p-4" or "p-[1rem]"), including the configured prefix ("tw:p-4" for prefix(tw)); check @source inline() classes too.

**Example:**

```ts
// Wrong
const box = tx.style({
  padding: '1rem',
})

// Right
const box = tx.style({
  padding: 'p-4',
})
```

**Guide:** [`docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities`](../guides/styling.md#explicit-property-candidates-and-unclassified-utilities)

### TX1404: Unsupported Tailwind installation

The tailwindcss package the project root resolves is not a Tailwind CSS 4.x release, or does not expose the compile and design-system functions TX reads.

**Common causes:**

- tailwindcss 3.x (or another major version) is installed; TX requires Tailwind CSS 4.x.
- The installed tailwindcss package is corrupted or patched, so its package.json, its compile function or a design-system function TX reads is missing.

**How to fix:** Install a supported Tailwind CSS 4.x release in the project root (run tx doctor to check your installed version).

**Guide:** [`docs/guides/integrations.md#cli`](../guides/integrations.md#cli)

### TX1405: Scanner capability probe failed

The @tailwindcss/oxide scanner package could not be resolved from the project root, or failed its load-time check.

**Common causes:**

- @tailwindcss/oxide is not installed in the project dependencies.
- The Oxide native binary does not load on this platform, or its Scanner does not expose the behavior TX needs.

**How to fix:** Install a working @tailwindcss/oxide in the project (pnpm add -D @tailwindcss/oxide) with its native binary for this platform. Tailwind and Oxide need not have identical version strings. A running dev server picks up the change.

**Guide:** [`docs/guides/integrations.md#cli`](../guides/integrations.md#cli)

### TX1406: Tailwind host stopped

The process that runs your Tailwind, its plugins and tx.config.ts did not answer in time, crashed or exited, so TX stopped it and published nothing; the previous output stays in place.

**Common causes:**

- A Tailwind plugin, @config file or tx.config.ts runs forever, for example an endless loop or a wait on a network or file that never answers.
- A plugin or config crashes the process, or calls process.exit().

**How to fix:** Fix the plugin or config the message names (its output is quoted), then build again; TX starts a fresh host on the next run.

**Guide:** [`docs/guides/integrations.md#cli`](../guides/integrations.md#cli)

### TX1407: Theme namespace capability not certified

A defensive guard: the theme-namespace records of a project utility root differ between the composed state (the entry CSS with the generated token and theme projection) and the environment state (the entry CSS alone), so a token would reach classes the entry does not have. No known Tailwind 4.x project triggers it.

**Common causes:**

- A plugin or @utility whose theme namespace requests change once the generated projection is added. Tailwind's own utilities, @utility with --value() or --modifier(), and plugins whose values are fixed when they register request the same namespaces in both states.

**How to fix:** Check @theme variable prefixes and @utility definitions in your CSS entry, then run tx prepare or tx build again.

**Guide:** [`docs/guides/tokens-and-themes.md#generated-projection`](../guides/tokens-and-themes.md#generated-projection)

## TX15xx — Source ownership and syntax

### TX1501: TX source scanned without projection

TX authoring syntax appeared in a raw file or outside the <script> block of a single-file component where TX cannot blank it before raw scanning.

**Common causes:**

- tx.create() or another TX call was written inside the template or markup section of a Vue, Svelte, Astro, or MDX file instead of its <script> block.
- A file with an unsupported extension containing TX calls was added as a raw source.

**How to fix:** Move all tx.create(), tx.style(), and other compile-time TX declarations into a .ts/.tsx module or inside a supported <script> block.

### TX1502: Mixed TX/raw ownership

A TX style handle was passed directly to a raw className consumer instead of resolved through tx.props() or tx.className().

**Common causes:**

- A style handle (such as styles.button) was passed directly to JSX className={styles.button}, clsx(styles.button), classnames(...), cx(...), cva(...), twMerge(...), or a template string.
- A helper function returned a style handle that the caller passed to className without calling tx.className(...) or {...tx.props(...)}.

**How to fix:** Spread {...tx.props(style)} onto the element, or pass tx.className(style) when you need a className string.

**Example:**

```ts
// Wrong
<button className={styles.button}>Save</button>

// Right
<button {...tx.props(styles.button)}>Save</button>
```

**Guide:** [`docs/guides/styling.md#passing-styles-around`](../guides/styling.md#passing-styles-around)

### TX1503: Projection/source map mismatch

Source projection altered byte length or line breaks while blanking TX-owned expressions for the Tailwind scanner.

**Common causes:**

- An invalid source span was recorded during frontend analysis or custom source projection verification.

**How to fix:** Ensure source files are valid UTF-8 and report the reproducing syntax if triggered by standard TypeScript/JavaScript source.

### TX1504: Unsupported frontend syntax

A source file has a TypeScript syntax error, passed a whole tx.create() or tx.slotRecipe() container where a single style handle is expected, or used unsupported object/script syntax.

**Common causes:**

- A whole tx.create({...}) sheet or tx.slotRecipe({...}) result was passed to tx.props(styles) instead of one of its handles (tx.props(styles.button)).
- A source file or tx.config.ts contains a TypeScript syntax error.
- A TX static object used a getter, setter, or method shorthand, or a Vue/Svelte component used an external <script src="..."> tag.

**How to fix:** Pass a specific handle member (such as styles.root or slots.root) to tx.props() / tx.className() / tx.compose(), and fix any TypeScript syntax errors in the file.

**Example:**

```ts
// Wrong
const styles = tx.create({ button: { padding: 'p-4' } })
export const Btn = () => <button {...tx.props(styles)} />

// Right
const styles = tx.create({ button: { padding: 'p-4' } })
export const Btn = () => <button {...tx.props(styles.button)} />
```

**Guide:** [`docs/guides/styling.md#passing-styles-around`](../guides/styling.md#passing-styles-around)

### TX1505: Unknown ownership due to dynamic dataflow

A compiler-owned TX declaration flowed into a dynamic expression whose consumer cannot be verified statically.

**Common causes:**

- A TX declaration (such as a Token Contract or Style Contract) was stored in a dynamic structure or passed to an unknown runtime function.

**How to fix:** Pass only style handles (tx.style, tx.create members, tx.compose, recipe results) through runtime variables and props; keep Token Contracts, Themes, and Style Contracts as direct module-scope bindings.

**Guide:** [`docs/guides/styling.md#passing-styles-around`](../guides/styling.md#passing-styles-around)

## TX16xx — Linked and precompiled packages

### TX1601: Compiler ABI mismatch

A linked package manifest, shard, or cache artifact has an incompatible format or digest, or tx package was asked for package content it cannot write.

**Common causes:**

- tx package was run without a package name or version in package.json (when --name or --version is not passed).
- A linked package manifest or shard on disk was corrupted or built with an incompatible ABI.
- A package attempted to export a Theme Family that re-themes another linked package Token Contract.
- Authored CSS in a precompiled package read TX token variables (--color-...) directly instead of styling themed elements with tx.

**How to fix:** Set "name" and "version" in package.json (or pass --name and --version to tx package), rebuild any corrupted or outdated linked packages, and style TX-themed elements with tx instead of reading TX token variables in package CSS.

**Example:**

```ts
// Wrong
{ "private": true }

// Right
{ "name": "@acme/ui", "version": "1.0.0" }
```

**Guide:** [`docs/guides/integrations.md#cli`](../guides/integrations.md#cli)

### TX1602: Consumer entry validation failure

A linked package could not be resolved or validated, or a class, prefix, or CSS import used by the package is incompatible with the consumer entry.

**Common causes:**

- A package listed in packages in tx.config.ts is not installed, has no .txm manifest, or has a malformed manifest or shard.
- A linked package uses a class that depends on an @theme variable, @utility, @custom-variant, or @plugin that the consumer entry CSS does not define.
- The linked package and consumer entry use different Tailwind prefix() settings.
- The project has multiple entries and links the package in some entries but not all while importing its precompiled CSS, or its linked and precompiled outputs come from different versions.
- tx.packageTokens(pkg, name) named a package that is not in the entry packages list or a contract name the package does not export.

**How to fix:** Ensure the package is installed and listed in packages for every entry that shares the build, define any required custom utilities, custom variants, or theme variables in your entry CSS with the same Tailwind prefix, and publish linked and precompiled outputs from the same release.

**Guide:** [`docs/guides/tokens-and-themes.md#linked-package-themes`](../guides/tokens-and-themes.md#linked-package-themes)

### TX1603: Missing required token/theme namespace

A linked package requires a Tailwind theme namespace that the consumer entry Tailwind installation does not provide.

> **Reserved:** Reserved in the TX160x package linking range; consumer namespace checks report TX1251 or TX1602.

**Common causes:**

- The consumer project uses a Tailwind version that lacks a theme namespace used by the linked package tokens.

**How to fix:** Upgrade tailwindcss in the consumer project so it supports every theme namespace required by the linked package.

**Guide:** [`docs/guides/tokens-and-themes.md#linked-package-themes`](../guides/tokens-and-themes.md#linked-package-themes)

### TX1604: Missing custom variant

A linked package uses a custom variant that is not defined in the consumer entry CSS or configuration.

> **Reserved:** Reserved in the TX160x package linking range; consumer variant checks report TX1602.

**Common causes:**

- A component in a linked package was styled with a custom variant (@custom-variant) that the application CSS entry does not declare.

**How to fix:** Define the custom variant in your application CSS entry so your Tailwind build can compile the package styles.

### TX1605: Linked package key mismatch

A class in a linked shard has a different authoring key in the consumer Tailwind state from the key the package records.

**Common causes:**

- The producer and consumer stylesheets give a utility different CSS property effects, so it no longer belongs to the recorded key.

**How to fix:** Make the utility definitions in the producer and consumer agree, then rebuild the linked package. Check the class and keys named in the diagnostic; do not edit authenticated shards by hand.

### TX1606: Package trust policy rejection

A linked package was rejected by the consumer trust policy in tx.config.ts.

**Common causes:**

- A package was added to packages in tx.config.ts without also adding its name to trust.packageAllowlist (when trust.packages is "allow-listed-packages", the default).
- trust.packages is "allow-signed-packages" and the package is unsigned, uses an untrusted keyId, or fails Ed25519 signature verification.
- trust.packages is "adapter-only" and a class of the package uses a utility your project registers itself (an @utility, a plugin or a config).

**How to fix:** Add the package name to trust.packageAllowlist in tx.config.ts, or configure the matching public key under trust.packageSigningKeys when using signed packages.

**Example:**

```ts
// Wrong
export default defineConfig({
  entries: { app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'] } },
  packages: ['@acme/ui'],
})

// Right
export default defineConfig({
  entries: { app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'] } },
  packages: ['@acme/ui'],
  trust: { packageAllowlist: ['@acme/ui'] },
})
```

**Guide:** [`docs/guides/tokens-and-themes.md#linked-package-themes`](../guides/tokens-and-themes.md#linked-package-themes)

### TX1607: Package token namespace collision

A token in a linked package maps to the same Tailwind CSS variable as a token in your application or another linked package.

**Common causes:**

- Both the consumer entry (or another linked package) and a linked package define a token that compiles to the same variable (such as --color-brand).

**How to fix:** Rename the colliding token in your application Token Contract, or re-theme the library token contract with tx.createTheme(tx.packageTokens(...), ...) instead of redeclaring the same token path.

**Guide:** [`docs/guides/tokens-and-themes.md#linked-package-themes`](../guides/tokens-and-themes.md#linked-package-themes)

### TX1608: Package root theme conflict

An entry defines no root Theme Family of its own and links two or more packages that each offer a root Theme Family.

**Common causes:**

- Two linked packages both export a root Theme Family and the consumer entry has no local tx.createTheme() to own the root mode selector.

**How to fix:** Define a local root Theme Family in the consumer entry with tx.createTheme(), or set theme in the entry config to select which root Theme Family owns the entry.

**Guide:** [`docs/guides/tokens-and-themes.md#linked-package-themes`](../guides/tokens-and-themes.md#linked-package-themes)

### TX1609: Package Style Contract manifest mismatch

A linked package Style Contract or Token Contract sidecar failed integrity checks, collided on public name, or listed a key the consumer entry does not have.

**Common causes:**

- Two linked packages declare a Style Contract with the same public name.
- A package sidecar file was modified or out of sync with its package manifest.

**How to fix:** Reinstall or rebuild the linked package so all sidecars match its manifest, and give Style Contracts globally unique public names such as "@scope/pkg/Component.xstyle".

**Guide:** [`docs/guides/styling.md#style-contracts`](../guides/styling.md#style-contracts)

### TX1610: Linked package selects no module

A package is configured in packages for an entry, but no source file in the entry imports from it, so none of its component CSS ships.

**Common causes:**

- The entry only reaches the linked package indirectly through a wrapper package that is not itself a linked TX package.
- The package is no longer used by the entry sources, or the entry only uses the package tokens and themes.

**How to fix:** If the entry reaches the package through another library, add import "<package>" to one of the entry source files to include the whole package; if the entry only uses its tokens or themes, no action is needed; otherwise remove the package from packages.

**Guide:** [`docs/guides/tokens-and-themes.md#linked-package-themes`](../guides/tokens-and-themes.md#linked-package-themes)

### TX1611: Committed package publication lock not released

The package publication committed successfully, but TX could not release its publisher lock. The committed package remains usable; the marker prevents another publisher from entering.

**Common causes:**

- The output directory became unwritable before TX could remove its .tx-publish.lock directory.
- The filesystem refused the release of a publisher lock after the package transaction completed.

**How to fix:** Restore the output directory permissions, stop all publishers of that directory, and remove its .tx-publish.lock directory before publishing again.

**Guide:** [`docs/reference/packages.md`](../reference/packages.md)

## TX17xx — Entry identity, linking, and publication

### TX1701: Entry handle mismatch

A style handle, dynamic variable, or Token Contract belonging to one entry was used or linked in another entry.

**Common causes:**

- A module in entry A composed or linked a style handle, variable, or Token Contract created for entry B.

**How to fix:** Keep style handles, dynamic variables, and Token Contracts within their owning entry, or move shared styles into a linked package.

### TX1702: Reserved entry schema diagnostic

This code is reserved; current package integrity failures report TX1601 or TX1602.

> **Reserved:** Reserved; current sessions do not emit this code.

**How to fix:** Follow the package diagnostic reported by the build. Custom tooling uses @tailwind-x/core/session.

### TX1703: Non-deterministic dictionary construction

Two dynamic variables or style handles collided on the same generated CSS custom property or handle ID, a source resolved outside the project root, or link evidence was inconsistent.

**Common causes:**

- Two tx.css.variable() declarations in the same entry (or across linked packages) used the same name for different stable variable keys, producing the same --tx-<namespace>-<name> CSS custom property.
- A source, theme, or Style Contract file resolved outside the project root directory.
- Internal link or transform evidence contained duplicate or out-of-order dictionary entries.

**How to fix:** Give each tx.css.variable() in an entry a distinct name, and keep all entry source, theme, and contract files inside the project root.

**Example:**

```ts
// Wrong
const a = tx.css.variable('width', { name: 'bar-size' })
const b = tx.css.variable('height', { name: 'bar-size' })

// Right
const a = tx.css.variable('width', { name: 'bar-width' })
const b = tx.css.variable('height', { name: 'bar-height' })
```

**Guide:** [`docs/guides/styling.md#dynamic-values`](../guides/styling.md#dynamic-values)

### TX1704: Reserved publication diagnostic

This code is reserved; current output containment and transaction failures report TX0004.

> **Reserved:** Reserved; current publication does not emit this code.

**How to fix:** Follow the path and recovery advice in TX0004; regenerate declarations with tx prepare when needed.

**Guide:** [`docs/guides/integrations.md#generated-project-environment`](../guides/integrations.md#generated-project-environment)

### TX1705: Cross-entry static dependency

A source file mixed TX bindings from more than one entry, required different transforms across entries, or created a theme override of a Theme Family that is not its entry's root family (one from another entry, or one created with { root: false }).

**Common causes:**

- A single file imported both "@tailwind-x/core" and "@tailwind-x/core/entries/<id>" (or two different entry subpaths).
- A module matched by two entries uses entry-specific TX bindings that require different compiled JavaScript outputs.
- tx.createThemeOverride() targeted a Theme Family or Token Contract from another entry.
- tx.createThemeOverride() targeted a Theme Family of the same entry created with { root: false }: an override is a subset of the root contract, so it targets the root family.

**How to fix:** Ensure each source module imports TX bindings from a single entry only, and narrow each entry include/exclude pattern in tx.config.ts so entry-specific modules do not overlap. Override only the entry's root Theme Family, or make the family you override the root.

**Example:**

```ts
// Wrong
import { tx } from '@tailwind-x/core'
import { tx as adminTx } from '@tailwind-x/core/entries/admin'

// Right
import { tx as adminTx } from '@tailwind-x/core/entries/admin'
```

**Guide:** [`docs/guides/integrations.md#webpack`](../guides/integrations.md#webpack)

### TX1706: Theme manifest digest mismatch

The resolved Tailwind state, a Theme Family, or a Theme Override is out of sync with the entry Token Contract or Theme Projection manifest.

**Common causes:**

- Multiple Theme Families targeted the same Token Contract during projection, or duplicate Theme Overrides shared an ID.
- A linked package theme payload or cached theme manifest failed digest validation against its Token Contract.

**How to fix:** Ensure each Token Contract has at most one complete Theme Family per entry and run a clean tx prepare or tx build.

**Guide:** [`docs/guides/tokens-and-themes.md#generated-projection`](../guides/tokens-and-themes.md#generated-projection)

## TX18xx — Transforms, runtime entry facades, and build hosts

### TX1801: Source transform span mismatch

The source bytes passed to the JavaScript transformer did not match the analyzed file, or two compiler rewrites overlapped.

**Common causes:**

- Another bundler plugin or loader modified the source file before the Tailwind-X transform ran.
- The file changed on disk between analysis and transformation.

**How to fix:** Ensure the Tailwind-X plugin or pre-loader runs before other code transforms on TX source files, and rebuild.

**Guide:** [`docs/guides/integrations.md#webpack`](../guides/integrations.md#webpack)

### TX1804: Entry facade used without the TX build integration

A module importing @tailwind-x/core/entries/<id> executed at runtime without being compiled by the Tailwind-X bundler integration.

**Common causes:**

- The Vite, Webpack, Next.js, or PostCSS Tailwind-X plugin is not configured in the build host.
- The file importing @tailwind-x/core/entries/<id> is not matched by that entry include patterns in tx.config.ts.

**How to fix:** Add the Tailwind-X plugin to your bundler configuration (for example @tailwind-x/core/vite in vite.config.ts) and include the source file in the entry include patterns in tx.config.ts.

**Guide:** [`docs/guides/integrations.md#vite`](../guides/integrations.md#vite)

### TX1810: Module resolution capability unavailable

A module resolver TX depends on could not answer, so TX could not decide where an import leads and stopped instead of guessing.

**Common causes:**

- The installed TypeScript does not provide the module resolution API TX uses to follow static imports in source modules.
- The child process that resolves stylesheet and plugin imports with Node rules could not start, failed or exited, for example when a Node permission model denies child processes.
- The resolution process gave no answer within its 30-second deadline, for example because a network or FUSE mount stalled the file system; TX stops that process and fails the command instead of waiting for it.

**How to fix:** Rerun the command. If it fails again, install a TypeScript version TX supports, allow child processes (--allow-child-process when the Node permission model is on), and check that the project files are readable and the file system answers.

### TX1811: Unsupported build host

withTailwindX() in Next.js was invoked under Turbopack, which Tailwind-X does not support.

**Common causes:**

- next dev or next build was run in Next.js 16 without the --webpack flag, so Next.js selected Turbopack by default.
- --turbo or --turbopack was passed to the Next.js CLI.

**How to fix:** Run Next.js in webpack mode: next dev --webpack and next build --webpack.

**Example:**

```ts
// Wrong
next build

// Right
next build --webpack
```

**Guide:** [`docs/guides/integrations.md#nextjs`](../guides/integrations.md#nextjs)

## TX19xx — Package publishing and CSS sharding

### TX1904: Reserved producer-version diagnostic

Linked package classes are validated against the consumer Tailwind state; a producer version difference alone emits no warning.

> **Reserved:** Reserved; linked packages emit no producer-version warning.

**How to fix:** No action is needed for a producer version difference. Follow TX1602 or TX1605 if consumer validation fails.

**Guide:** [`docs/guides/tokens-and-themes.md#linked-package-themes`](../guides/tokens-and-themes.md#linked-package-themes)

### TX1905: Publish CSS digest mismatch

During tx package (its precompiled target), an entry CSS digest changed or per-module CSS sharding mutated a foundation CSS rule instead of only adding rules.

**Common causes:**

- The package entry CSS writes a rule in @layer utilities, which ships in foundation.css, and a module utility comes before it in Tailwind's order. Module CSS can only follow foundation.css, where it would win over that rule instead of losing to it.
- Adding module candidates changed or removed a rule already present in foundation.css, so the module CSS cannot be emitted as a purely additive shard.

**How to fix:** Write the rule as an @utility and use its class in the module that needs it; the class then ships in that module CSS. Re-run tx package.

**Guide:** [`docs/guides/integrations.md#known-limitations`](../guides/integrations.md#known-limitations)

### TX1906: Package runtime dependency undeclared

tx package (its precompiled target) emitted modules that import @tailwind-x/runtime, but the package package.json does not declare @tailwind-x/runtime.

**Common causes:**

- One or more packaged modules use dynamic composition, dynamic recipes, or runtime CSS variables, and @tailwind-x/runtime is missing from dependencies and peerDependencies in package.json.

**How to fix:** Add "@tailwind-x/runtime" to dependencies or peerDependencies in the package package.json before running tx package.

**Example:**

```ts
// Wrong
{
  "name": "@acme/ui",
  "devDependencies": { "@tailwind-x/core": "^1.0.0" }
}

// Right
{
  "name": "@acme/ui",
  "dependencies": { "@tailwind-x/runtime": "^1.0.0" },
  "devDependencies": { "@tailwind-x/core": "^1.0.0" }
}
```

**Guide:** [`docs/guides/integrations.md#cli`](../guides/integrations.md#cli)

### TX1908: Entry classes not packaged

tx package found classes the packaged entry lists in cssCandidates or @source inline() that no module of the package uses; the package does not ship them.

**Common causes:**

- A package ships the classes its modules use. The entry cssCandidates and its @source inline() classes belong to the application that builds the CSS entry, so neither the precompiled nor the linked package carries them.

**How to fix:** A package ships the classes its modules use: write them in a module of the package (a class string or a tx style). cssCandidates and @source inline() apply to the application that builds this CSS entry.

**Guide:** [`docs/guides/integrations.md#known-limitations`](../guides/integrations.md#known-limitations)
