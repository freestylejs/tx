# Security policy

## Supported versions

Security fixes go to the latest `1.x` release.

## Report a vulnerability

Report it privately through [GitHub's vulnerability reporting](https://github.com/freestylejs/tx/security/advisories/new), not in a public issue. Include the version, the steps to reproduce it and its effect. Leave out private keys and source code that is not yours to share.

Examples of what we want to know about:

- a linked package that is accepted although its signature, digest, name or trust policy should reject it;
- a path or symbolic link that makes TX read or write outside the project or its output directories;
- source text that is executed, although TX only reads it statically;
- styles, tokens or files of one entry or package that leak into another;
- partial or mixed output after a failed build;
- CSS or script injection through the runtime or the generated output.

## Trust model

A build runs your Tailwind plugins and your `tx.config.ts` as code, as Tailwind and your bundler do. Build only projects you trust. Your source modules are read statically and never executed.

A linked package is checked before it is used: its index and every file must match their digests, and it must satisfy your [trust policy](docs/reference/configuration.md#packages-and-packagespolicy), which can require an Ed25519 signature. A matching digest shows that a file is intact, not that its author is trustworthy.
