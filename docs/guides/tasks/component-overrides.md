# Let callers restyle a component

Use `xstyle` when a component's caller should adjust it. Add a Style Contract only when callers may change some style keys and not others, as a design system usually wants.

## Example: an open `xstyle`

```tsx file=src/Badge.tsx
import { tx, type TxStyleHandle } from "@tailwind-x/core";

const styles = tx.create({
  badge: { display: "inline-flex", padding: "px-2", borderRadius: "rounded-full", backgroundColor: "bg-gray-100" },
});

export function Badge(props: { label: string; xstyle?: TxStyleHandle }) {
  return <span {...tx.props(styles.badge, props.xstyle)}>{props.label}</span>;
}
```

```tsx file=src/Usage.tsx
import { tx } from "@tailwind-x/core";
import { Badge } from "./Badge.js";

const success = tx.style({ backgroundColor: "bg-green-100", color: "text-green-800" });

export const Done = () => <Badge label="Done" xstyle={success} />;
```

## Example: through two components

A page restyles a button that a card renders. The card receives the page's style and hands it to the button, so each component has its own `xstyle` prop and its own place in the merge.

```tsx file=src/Button.tsx project=nested
import { tx, type TxStyleHandle } from "@tailwind-x/core";

const styles = tx.create({
  button: {
    display: "inline-flex",
    padding: "px-3",
    borderRadius: "rounded-md",
    backgroundColor: "bg-blue-600",
    color: "text-white",
  },
});

export function Button(props: { label: string; xstyle?: TxStyleHandle }) {
  return <button {...tx.props(styles.button, props.xstyle)}>{props.label}</button>;
}
```

```tsx file=src/Card.tsx project=nested
import { tx, type TxStyleHandle } from "@tailwind-x/core";
import { Button } from "./Button.js";

const styles = tx.create({
  card: { display: "grid", gap: "gap-3", padding: "p-4", borderRadius: "rounded-lg" },
  action: { borderRadius: "rounded-full" },
});

export function Card(props: {
  title: string;
  xstyle?: TxStyleHandle;
  actionXstyle?: TxStyleHandle;
}) {
  return (
    <section {...tx.props(styles.card, props.xstyle)}>
      <h3>{props.title}</h3>
      <Button label="Open" xstyle={tx.compose(styles.action, props.actionXstyle)} />
    </section>
  );
}
```

```tsx file=src/Page.tsx project=nested
import { tx } from "@tailwind-x/core";
import { Card } from "./Card.js";

const roomy = tx.style({ padding: "p-8" });
const danger = tx.style({ backgroundColor: "bg-red-600" });

export const Page = () => <Card title="Plan" xstyle={roomy} actionXstyle={danger} />;
```

The page sets `actionXstyle`, and the card passes it on to the button's `xstyle`:

- `tx.compose(styles.action, props.actionXstyle)` is one style: the card's own say about the button first, the page's after it. `tx.props` would return `{ className }`, which `xstyle` cannot take. When the card adds nothing of its own, pass the handle on as it is.
- The button merges its own style, then what it received. The button is `bg-red-600` and `rounded-full`: the page's `backgroundColor` and the card's `borderRadius` each replace the button's own key.
- A component that does not pass its `xstyle` on drops it. Name the prop for what it restyles (`actionXstyle`) when a component has more than one.

## Example: a contract that allows colors only

```tsx file=src/Input.tsx project=contract
import { tx } from "@tailwind-x/core";

export const inputXstyle = tx.defineStyleContract("@acme/ui/Input.xstyle", {
  keys: ["backgroundColor", "color", "borderColor"],
});

const styles = tx.create({
  input: { padding: "px-3", borderWidth: "border", borderColor: "border-gray-300" },
});

export function Input(props: { xstyle?: tx.Infer<typeof inputXstyle> }) {
  return <input {...tx.props(styles.input, props.xstyle)} />;
}
```

```tsx file=src/Form.tsx project=contract
import { inputXstyle, Input } from "./Input.js";

const invalid = inputXstyle.style({
  borderColor: "border-red-500",
  $focusVisible: { borderColor: "border-red-700" },
});

export const Email = () => <Input xstyle={invalid} />;
```

## The rule to remember

**`xstyle` is merged last: the caller's keys replace the component's, at the variant paths the caller sets.**

- Without a contract, `xstyle` is open: any style, and its keys win. That is the right default inside one application.
- With a contract, a caller builds the value with `contract.style({...})`. A key the contract does not list fails the caller's build, on every variant path (TX1301).
- A contract value styles the element itself: a variant that targets another element (`[&>svg]`, `$placeholder`) is TX1302.
- Declare each contract value as a top-level `const` (`const invalid = inputXstyle.style(...)`). A call in JSX, in a function or as an argument is TX1003.

## Common failures

A key outside the contract (TX1301):

```tsx file=src/Input.tsx project=outside expect=TX1301
import { tx } from "@tailwind-x/core";

export const inputXstyle = tx.defineStyleContract("@acme/ui/Input.xstyle", {
  keys: ["backgroundColor", "color", "borderColor"],
});

export const roomy = inputXstyle.style({ padding: "p-8" });
```

| Code | Cause | Fix |
| --- | --- | --- |
| TX1301 | A contract value sets a key the contract does not list. | Change only the listed keys, or style it in the component. |
| TX1302 | A contract value targets another element. | Style that element in the component. |
| TX1003 | A contract `style` call that is not a top-level `const` initializer. | Declare the value once at the top level. |

More: [Passing styles around](../styling.md#passing-styles-around) and [Style Contracts](../styling.md#style-contracts).
