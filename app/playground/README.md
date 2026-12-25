# Playground

## 1. Purpose

The playground is a browser workspace for tailwind-x. A developer edits a small project, and a real dev server, running the engine exactly as an application installs it, builds each change on the Tailwind release the developer picks. The page shows the result and how it was produced: the revision, the time each stage took, the candidates that changed, the CSS the engine committed beside the CSS the dev server delivers, the residual JavaScript, the generated declarations and every diagnostic at its source.

It is a repository tool (`app/playground`, private, never published). It is distinct from the Live Playground inside [`examples/react`](../../examples/react), which is a fixed scenario catalogue.

Run it from the repository root:

```bash
pnpm playground
```

The command builds the packages and the UI, packs the engine, lists the Tailwind releases and prints a loopback link with a launch token.

## 2. The engine is the product

The playground never compiles, interprets or patches tailwind-x code itself. Every value it shows comes from the engine running in a session:

- **The engine is packed.** `@tailwind-x/core` and `@tailwind-x/runtime` are packed from this checkout, after `pnpm build`, exactly as `npm publish` would ship them (`scripts/packed/tarballs.mjs`). The engine key is a digest of the packed files' paths and contents, manifests canonicalized, never of the archives, so an unchanged checkout reuses every install. The top bar shows the version, the commit, whether the tree has changes, and the key.
- **Each Tailwind release is a cell.** The list holds every stable `tailwindcss` release from 4.0.0 up, read from the npm registry. A release has the roles `floor` (4.0.0), `latest` (the registry's newest) and `tested` (each `tw-<version>` directory under `packages/testkit/edges`, read from disk). Offline, the list is the tested releases and the top bar says so. A new session starts on the newest tested release. A cell is an install outside the workspace, under `~/.cache/tailwind-x-playground/` (`TX_PLAYGROUND_HOME` moves it), made by pnpm with `auto-install-peers=false`, `strict-peer-dependencies=true` and no hoisting: the two tarballs, `tailwindcss` and `@tailwindcss/oxide` at the release, Vite at the version the playground pins, `@vitejs/plugin-react`, React and its types. The install must leave `node_modules` holding exactly the declared packages. A cell is usable only once its marker file exists, so an install that fails or is cut short leaves nothing a later session uses.
- **Each session is a project.** A session is a fresh directory that links a cell's `node_modules`, and a worker process runs a Vite dev server on `127.0.0.1` with `@tailwind-x/core/vite` and `@vitejs/plugin-react`. Edits are written to the project's files, and Vite's watcher and the plugin do the rest, as for any application.

The engine runs the project's own Tailwind and Oxide natively and reads the file system, so the playground needs a local server; it does not run in the browser alone.

## 3. Observation

The Vite plugin reports each mutation of its build session to a private observer, a `Symbol.for('tailwind-x.vite.observer.v1')` key on the options of `tx()` (outside the public `TxViteOptions`). The playground mirrors the seam's types in `server/observer_types.ts`; the source is `packages/hosts/src/vite/observer.ts`. The observer hears:

- `start`: a mutation begins (the session's first build, or an apply of file events);
- `stage`: a stage of the session's work closed, as live progress;
- `end`: the mutation committed a revision, or failed and left the committed one; a failure is its diagnostics, or an error that carries none;
- `types`: the `.tx/` declarations of the committed revision are on disk.

Revisions arrive as copies: entries with their CSS, candidates, Tailwind version and diagnostics, the revision's diagnostics, stages and wall time. Observation cannot change a build: every call is isolated, what the observer throws is discarded, and a plugin given no observer runs as it does for any application. Each event is checked as it arrives; an event that is not what the seam documents is reported to the page as a session error.

The page also shows two views from Vite itself:

- the residual JavaScript of a module (`server.transformRequest`);
- the CSS the dev server delivers for the entry: the bytes it answers for the stylesheet request (`<entry>?direct`), and the CSS text in the stylesheet module it serves for the entry file, the module a page imports. Both are compared byte for byte with the committed entry CSS.

## 4. Screen

| Area | Content |
|---|---|
| Top bar | Template, Tailwind release (with its roles), the installed Oxide and Vite, revision status and duration, engine version, commit and changes flag, interface theme, Share |
| Template strip | The open template's title, summary and the tailwind-x APIs it uses |
| Files | Project files (editable: `index.html`, `tx.config.ts`, `src/**/*.{ts,tsx,css}`), and the generated `.tx` tree |
| Editor | Monaco with the installed package declarations and the generated `.tx` declarations, so typed authoring completes and checks as in an application; the revision's diagnostics are markers at their source |
| Preview | The dev server in an iframe on its own origin once a revision has committed; viewport widths and light/dark scheme; a console that receives the page's console, errors and HMR events |
| Inspector | Pipeline, CSS, JS, Types, Candidates, Diagnostics |

The Inspector shows only what the engine reports:

- **Pipeline**: each mutation's stages with their time and notes (a committed revision's own stages; a failed one's, when it built a revision the commit refused, else the stages that closed while it ran), stages that closed after the commit (a stage names no mutation, so one that closes while none is running is listed after the latest commit), and the candidates the commit added and removed.
- **CSS**: the committed entry CSS, its layers and size, and whether the delivered CSS equals it.
- **JS**: a module's residual JavaScript.
- **Types**: the `.tx/` tree.
- **Candidates**: the entry's candidates, with what the last commit added or removed against the commit before it.
- **Diagnostics**: the revision's diagnostics, or a failure's, at their source; selecting one opens its file at its line.

### Templates

Each template (`shared/templates/`) is a small application that builds as written. Together they cover the public authoring API, and each declares the APIs it uses, which the template strip shows; the acceptance checks that its files use every one it lists.

| Template | Demonstrates |
|---|---|
| Hello | `tx.create`, `tx.props`, a token contract and its theme |
| Team workspace | Most of the API in one app: a theme built from other tokens and Tailwind's palette (`t.native`), a scoped `tx.createThemeOverride`, mode switching with `attrs`, a recipe with a boolean axis and a compound, a slot recipe, `tx.member`, `tx.condition`, `group` with `$groupHover`, `tx.defineStyleContract` with `contract.style`, and `tx.css.variable` |
| Variants | `$hover`, `$md`, nesting and `tx.condition` |
| Dynamic values | `tx.css.variable` and conditional merging |
| Recipe, Slot recipe | `tx.recipe` (variants, compounds, defaults) and `tx.slotRecipe` |
| Tokens and themes | `tx.defineTokens`, `tx.createTheme` and `attrs` |
| Style contracts | `tx.defineStyleContract` with `style` and `tx.Infer` |
| Composition | Styles as props and helper results, `tx.compose`, `tx.className`, `peer` with `$peerChecked` |
| No tokens | An entry without a token contract, with Tailwind's own `$dark` |
| Diagnostics | A class under the wrong key (TX1203), reported at its source, and its recovery |

A template also declares probes: computed styles its preview must show in light mode. The acceptance checks them in Chromium.

The UI is itself a tailwind-x application: its tokens, theme (light and dark), recipes and runtime layout variables are authored with tailwind-x and built by `@tailwind-x/core/vite`.

## 5. Transactions

The playground shows the build session's guarantees rather than hiding them:

- a rejected change reports its diagnostics (code, message, file, line, column, suggested resolution);
- the previous revision stays committed, and the preview keeps its CSS;
- the next valid change commits;
- a rejected first build leaves the dev server up: a module the session compiles fails its request with the diagnostic until the first revision commits, and the preview appears with it.

## 6. Protocol

The UI and the server exchange JSON over one WebSocket (`shared/protocol.ts`, version 1). Every frame in either direction is read by a parser (`shared/protocol_read.ts`) before it is used; a frame the protocol does not define is reported, never dropped.

- **Client:** `session.open`, `files.patch`, `css.get`, `module.get`, `session.close`.
- **Server:** `hello`, `session.progress`, `session.ready`, `revision.start`, `revision.stage`, `revision`, `types`, `css`, `module`, `session.error`.

The preview posts console and HMR events to the playground window, which accepts them only from the preview's origin.

## 7. Sharing

A shared project is the URL fragment `#p=<base64url(gzip(JSON))>`. It carries the Tailwind release, the template, the files that differ from it, deleted template files, the open file and the engine commit. The fragment never reaches the server. Links over 32 KB warn, and links over 64 KB are refused. A fragment that is not a project, or names a template that does not exist, is reported and the first template opens.

## 8. Security

The server listens on `127.0.0.1` only. It requires the launch token for the WebSocket and the type bundle, and it checks `Host` and `Origin`, so another site in the same browser cannot drive it through DNS rebinding or a cross-site WebSocket.

A session accepts only the editable file patterns and never writes through a link. It enforces 40 files, 256 KB in total and 64 KB per file. Every file path a client message names (`files.patch`, `module.get`) is read as an editable project file, in the broker and again in the worker, so no message reaches a file outside the project. A request whose URL cannot be parsed or decoded answers 400, an upgrade with another Host, Origin or token answers 403, and no exception escapes either listener.

`tx.config.ts` and Tailwind plugins execute on the developer's own machine, as they do in their project. The playground is therefore a local tool.

A shared link is someone else's code. Any page can navigate this browser to `http://127.0.0.1:5188/#p=…`, and the launch token is already in its storage, so the token is not consent. A link whose files differ from its template therefore opens a confirmation first. It names the changed files and says that the project's config, plugins and modules will run on this machine. No session starts until the developer chooses to run it; declining opens the `hello` template and clears the fragment. A link that only names a template opens at once. Hosting it for others requires per-session isolation (containers with no network, read-only installs, resource and time limits) and a separate preview domain; that is not part of the playground.

## 9. Acceptance

`pnpm test:playground` builds the packages and the UI and runs `app/playground/scripts/acceptance.ts`. The server, its session workers and the acceptance run as TypeScript under Node's own type stripping, which the supported Node lines have on by default. Chromium is the installed one that `chromiumExecutable` (`TX_CHROMIUM`, else Playwright's cache) finds; nothing is downloaded. The checks:

- **A0 (templates):** each template lists only APIs its files use.
- **A1 (engine identity):** for every template except Diagnostics, on Tailwind 4.0.0 and the newest tested release:
  - the first revision commits with no diagnostic;
  - the committed entry CSS equals, byte for byte, the bytes the dev server answers for the entry stylesheet over HTTP (`<entry>?direct`) and the CSS in the stylesheet module it serves for the entry; a difference is reported as it is, never normalized;
  - it equals the CSS `tx build` writes for the same files in a separate project on the same cell;
  - the `.tx/` declarations equal what `tx prepare` writes there, file for file and byte for byte;
  - the preview shows the template's probes in Chromium, with no page error and no console error.
- **A3 (transactions):**
  - a rejected first build names its source (TX1203 at `src/App.tsx`), the dev server fails the module's request, and the next edit commits and serves compiled code;
  - a rejected edit leaves the committed CSS and the delivered CSS unchanged, and the next edit commits and lists its candidate as added.
- **Q (quiet):** a session's first build is its only mutation until an edit, and an idle session produces none.
- **L (lifetime):** a session worker exits when its broker's IPC link closes, at fork and during startup before the session is ready.
- **S (server boundary):** `GET /%E0` answers 400 and the server answers the next request; an upgrade with a bad Host (or a malformed target) answers 403; a client message that names `../x`, `node_modules/x` or any non-editable file is refused when it is read, in the broker's parser and the worker's; a module that no longer exists answers with an error, not a session error.
- **A4 (browser):**
  - the template strip lists the open template's APIs;
  - an edit through the editor is revision #2 and reaches the preview by HMR without a reload;
  - HMR events reach the console;
  - a shared link reopens the edited project once it is confirmed.
- **A5 (consent):** a link whose `tx.config.ts` writes a file shows the confirmation, sends no `session.open` and does not write the file; after confirmation the project builds and the file is written.

`node scripts/acceptance.ts --only=A1,A3 --templates=hello,recipe` runs a part.
