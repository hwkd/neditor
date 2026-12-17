# neditor

A monorepo for a block-based rich-text editor, shipped as a reusable package
that any web app can drop in.

- **[`packages/neditor`](packages/neditor)** — `@neditor/core`, the editor.
  Vanilla JavaScript, no framework, no runtime dependencies.
- **[`apps/web`](apps/web)** — an Astro site that consumes the package and doubles
  as the development harness. It is published as the live demo:
  <https://hwkd.github.io/neditor/>.

## Requirements

- Node.js >= 22.12
- pnpm 11 (`corepack enable`)
- [Vite+](https://viteplus.dev) as the toolchain. The global `vp` CLI delegates to
  the `vite-plus` version pinned in this repo, so a global install is optional:
  every command below also works as `pnpm exec vp …`.

```bash
curl -fsSL https://vite.plus | bash   # installs the global `vp`
```

## Getting started

```bash
pnpm install
vp run dev
```

`vp run dev` starts the Astro dev server on <http://localhost:4321> and, in
parallel, rebuilds `@neditor/core` on change.

## Commands

| Command                       | What it does                                           |
| ----------------------------- | ------------------------------------------------------ |
| `vp run ready`                | Format, lint, type-check, test, and build everything.  |
| `vp check --fix`              | Format and autofix, then lint and type-check.          |
| `vp run -r test`              | Run the test suites.                                   |
| `vp run -r build`             | Build the package, then the site, in dependency order. |
| `vp -C apps/web dev`          | Run only the Astro dev server.                         |
| `vp -C packages/neditor pack` | Build only the library.                                |
| `vp run e2e`                  | Build the library, then run the Playwright suite.      |

The Playwright suite in `apps/e2e` serves its harness on port 4390 and the demo
on 4391. Set `E2E_PORT` and `DEMO_PORT` to move them -- with
`reuseExistingServer`, a server another checkout left on the default port would
otherwise be the one under test. The demo runs without Astro's dev toolbar,
whose own console errors would fail the suite: a demo you start yourself for it
needs `DEMO_NO_TOOLBAR=1`.

Playwright starts both servers and stops them when the run ends, on Ctrl+C, or
when `--global-timeout <ms>` runs out, so bound a run with that rather than with
`timeout`. On macOS and Linux the servers run in process groups of their own,
so a runner killed by SIGTERM or SIGKILL (`timeout` included) can leave them
behind, and the next run may reuse a leftover and fail. The demo server takes
no Astro lock, so `astro dev status` cannot see one. Stop leftovers by port
before the next run:

```bash
lsof -ti tcp:4390,4391 -sTCP:LISTEN | xargs -r kill
```

Use your `E2E_PORT` and `DEMO_PORT` instead if you set them.

Vite+ owns formatting (Oxfmt), linting (Oxlint), type checking (tsgolint), testing
(Vitest), task caching, and library builds (tsdown). Configuration lives in the
root [`vite.config.ts`](vite.config.ts); per-package Vite/Vitest/tsdown settings
live in each package's own `vite.config.ts`.

## Layout

```
.
├── vite.config.ts          Vite+ config: lint, format, tasks, defaults
├── pnpm-workspace.yaml     Workspace globs, dependency catalog, overrides
├── tsconfig.json           Base TypeScript config
├── apps/
│   ├── web/                Astro 7 site (the demo and dev harness)
│   └── e2e/                Playwright suite and its fixture pages
├── docs/                   The end-to-end test plan and its progress log
└── packages/
    └── neditor/            @neditor/core — the editor package
```

## Toolchain notes

A few decisions worth knowing before changing dependencies:

- **TypeScript is pinned to 6.x, not 7.** `@astrojs/check` peer-depends on
  `typescript@^5 || ^6`. `vp check` type-checks through tsgolint, which ships
  inside Vite+ and is unaffected by this pin.
- **`vite` is deliberately _not_ aliased to `@voidzero-dev/vite-plus-core`.** The
  Vite+ docs suggest that override for standalone Vite projects; here Astro 7
  drives its own Vite 8, and the alias would resolve `vite` to a 0.x version that
  Astro cannot use. `vitest` _is_ pinned to the exact version Vite+ bundles, so
  the project and `vp test` always share one copy.
- **The library is written in TypeScript and published as vanilla JavaScript.**
  `vp pack` emits ESM, CJS, and type declarations. Consumers need no TypeScript,
  no build step, and no framework.

## Status

The package is a working foundation, not a finished product. Rich text
(bold, italic, underline, strikethrough, inline code and links), the selection
toolbar, inline and block Markdown input rules, the slash menu, nesting,
undo/redo, block selection with drag handles, callouts, collapsible toggles,
images (with upload and width), code blocks (coloured by a highlighter the host
passes in), heading ids and an outline, tables, math (TeX, drawn by a renderer
such as KaTeX that the host passes in), and a sanitized multi-block clipboard
all work. The known gaps (list semantics, IME input rules, Markdown
round-tripping of empty paragraphs) are listed in [`packages/neditor/README.md`](packages/neditor/README.md#roadmap).

## License

MIT.
