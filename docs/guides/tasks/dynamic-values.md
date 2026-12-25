# Values known only at run time

Use this when a value comes from data or user input: a progress width, a user's color, a measured height.

## Example

```tsx file=src/Progress.tsx
import { tx } from "@tailwind-x/core";

const progress = tx.css.variable("width", { name: "progress" });

const styles = tx.create({
  track: { height: "h-2", backgroundColor: "bg-gray-200", borderRadius: "rounded-full" },
  bar: { height: "h-2", backgroundColor: "bg-blue-500", borderRadius: "rounded-full", width: progress.ref },
});

export function Progress(props: { percent: number }) {
  return (
    <div {...tx.props(styles.track)}>
      <div {...tx.props(styles.bar, progress.set(`${props.percent}%`))} />
    </div>
  );
}
```

## The rule to remember

**A style reads the variable (`progress.ref`); `tx.props` writes it (`progress.set(value)`). Both are needed.**

- The CSS is static: `width: progress.ref` compiles to a utility that reads one stable custom property, `--tx-<namespace>-progress`. Run time only sets the value in `style`.
- `tx.css.variable(key, { name })` names the key the variable is for, so the value is checked as that key's value.
- Only `tx.props` accepts `set(...)`: it returns `{ className, style }`. `tx.className` and `tx.compose` reject variable bindings.
- A value that is set but read by no style does nothing: without `width: progress.ref` the bar has no width.

## Common failures

| Code | Cause | Fix |
| --- | --- | --- |
| TX1305 | `set(...)` passed somewhere other than `tx.props`, or an entry that forbids dynamic values (`dynamicValues.mode: "forbid"`). | Pass it to `tx.props`; allow dynamic values for the entry. |
| TX1703 | Two variables with the same `name` in one entry. | Give each variable its own name. |

More: [Dynamic values](../styling.md#dynamic-values).
