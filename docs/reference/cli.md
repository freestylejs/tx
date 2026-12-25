# CLI reference

<!-- Rendered from the tx program by `pnpm docs:cli`; do not edit by hand. -->

Each section is what `tx <command> --help` prints. What a command does, its output formats and its exit codes are in the [integrations guide](../guides/integrations.md#cli); every diagnostic is in the [diagnostics reference](diagnostics.md).

## `tx`

```text
Usage: tx [options] [command]

tailwind-x: a residual static compiler for your own Tailwind classes

Options:
  -V, --version                    output the version number
  -h, --help                       display help for command

Commands:
  version                          Print the installed tailwind-x version
  init                             Scaffold tx.config.ts, the CSS entry,
                                   .gitignore and the tsconfig include, then
                                   prepare the types
  prepare [options]                Write the .tx/ types of each entry from your
                                   own Tailwind, for the editor and tsc
  build [options]                  Build each entry's CSS from your own Tailwind
                                   and write it atomically
  check [options]                  Check every entry and write its .tx/ types;
                                   no build output and no cache
  doctor [options]                 Show the Tailwind, Oxide and host packages
                                   your builds load, the config, the tsconfig
                                   and script advice
  inspect [options] <target>       Show a compiled style and its writes
                                   (project:<module>#<const>[.<member>]), or a
                                   linked package index (.txm)
  inspect-token [options] <token>  Show a token: its variable, Token Contract
                                   and resolved light/dark theme values
  inspect-theme [options] <name>   Show a Theme Family's token values in one
                                   mode
  explain [options] [code]         Print what a TX code means, its causes, its
                                   fix and an example; without a code, list
                                   every code
  package [options]                Package entries for every target the config's
                                   package names: linked (TX apps), precompiled
                                   CSS and JS (apps without TX)
  help [command]                   display help for command
```

## `tx version`

```text
Usage: tx version [options]

Print the installed tailwind-x version

Options:
  -h, --help  display help for command
```

## `tx init`

```text
Usage: tx init [options]

Scaffold tx.config.ts, the CSS entry, .gitignore and the tsconfig include, then
prepare the types

Options:
  -h, --help  display help for command
```

## `tx prepare`

```text
Usage: tx prepare [options]

Write the .tx/ types of each entry from your own Tailwind, for the editor and
tsc

Options:
  --config <file>    the config file (default: "tx.config.ts")
  --entry <id>       prepare only this entry (repeatable) (default: [])
  --no-cache         neither read nor write the knowledge store
  --verbose          print each stage and its time on stderr
  --format <format>  pretty, line or json (default: pretty on a terminal, line
                     otherwise; TX_FORMAT sets it)
  -h, --help         display help for command
```

## `tx build`

```text
Usage: tx build [options]

Build each entry's CSS from your own Tailwind and write it atomically

Options:
  --config <file>    the config file (default: "tx.config.ts")
  --entry <id>       build only this entry (repeatable) (default: [])
  --no-cache         neither read nor write the knowledge store
  --verbose          print each stage and its time on stderr
  --format <format>  pretty, line or json (default: pretty on a terminal, line
                     otherwise; TX_FORMAT sets it)
  -h, --help         display help for command
```

## `tx check`

```text
Usage: tx check [options]

Check every entry and write its .tx/ types; no build output and no cache

Options:
  --config <file>    the config file (default: "tx.config.ts")
  --entry <id>       check only this entry (repeatable) (default: [])
  --no-cache         neither read nor write the knowledge store
  --verbose          print each stage and its time on stderr
  --format <format>  pretty, line or json (default: pretty on a terminal, line
                     otherwise; TX_FORMAT sets it)
  --explain <class>  say whether the class is in each entry's CSS and why
                     (repeatable) (default: [])
  --watch            check again on every change, until Ctrl-C
  -h, --help         display help for command
```

## `tx doctor`

```text
Usage: tx doctor [options]

Show the Tailwind, Oxide and host packages your builds load, the config, the
tsconfig and script advice

Options:
  --config <file>    the config file (default: "tx.config.ts")
  --format <format>  pretty, line or json (default: pretty on a terminal, line
                     otherwise; TX_FORMAT sets it)
  -h, --help         display help for command
```

## `tx inspect`

```text
Usage: tx inspect [options] <target>

Show a compiled style and its writes (project:<module>#<const>[.<member>]), or a
linked package index (.txm)

Arguments:
  target             a style id, or a .txm package index file

Options:
  --config <file>    the config file (default: "tx.config.ts")
  --format <format>  pretty, line or json (default: pretty on a terminal, line
                     otherwise; TX_FORMAT sets it)
  -h, --help         display help for command
```

## `tx inspect-token`

```text
Usage: tx inspect-token [options] <token>

Show a token: its variable, Token Contract and resolved light/dark theme values

Arguments:
  token              the token, <group>.<path> (color.surface)

Options:
  --config <file>    the config file (default: "tx.config.ts")
  --format <format>  pretty, line or json (default: pretty on a terminal, line
                     otherwise; TX_FORMAT sets it)
  --entry <id>       look only in this entry (default every entry)
  -h, --help         display help for command
```

## `tx inspect-theme`

```text
Usage: tx inspect-theme [options] <name>

Show a Theme Family's token values in one mode

Arguments:
  name               the family's const name or id

Options:
  --mode <mode>      light, dark or system (default: "system")
  --config <file>    the config file (default: "tx.config.ts")
  --format <format>  pretty, line or json (default: pretty on a terminal, line
                     otherwise; TX_FORMAT sets it)
  --entry <id>       look only in this entry (default every entry)
  -h, --help         display help for command
```

## `tx explain`

```text
Usage: tx explain [options] [code]

Print what a TX code means, its causes, its fix and an example; without a code,
list every code

Arguments:
  code               a TXnnnn code

Options:
  --format <format>  pretty (the reference text), line or json; TX_FORMAT sets
                     it
  -h, --help         display help for command
```

## `tx package`

```text
Usage: tx package [options]

Package entries for every target the config's package names: linked (TX apps),
precompiled CSS and JS (apps without TX)

Options:
  --entry <id>         package only this entry (repeatable) (default: [])
  --name <name>        the package name (default package.json's)
  --version <version>  the package version (default package.json's)
  --config <file>      the config file (default: "tx.config.ts")
  --watch              package again on every change, until Ctrl-C
  --verbose            print each stage and its time on stderr
  --format <format>    pretty, line or json (default: pretty on a terminal, line
                       otherwise; TX_FORMAT sets it)
  -h, --help           display help for command
```
