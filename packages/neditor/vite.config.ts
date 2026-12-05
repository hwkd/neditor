import { defineConfig } from 'vite-plus';

import { stripStyleComments } from './scripts/strip-css-comments.ts';

/**
 * The public types name DOM globals — `HTMLElement` and `ShadowRoot` on the
 * options, `Document`, `Node`, `Element` and `DocumentFragment` across the
 * serializers — so the emitted declarations do not stand up on their own. The
 * consumer whose `tsconfig` omits the `dom` lib is precisely the Node-only
 * server the README sends at the headless serializers, and without this they
 * cannot typecheck the package at all: each of those names resolves to nothing.
 *
 * The directive lives on the declaration output rather than in `src`, because
 * the bundler rewrites the entry and would not carry a triple-slash comment
 * through from there.
 *
 * It is also infectious: a triple-slash reference inside a dependency pulls
 * `lib.dom` into the consumer's entire program, and nothing on their side can
 * suppress it — `skipLibCheck` does not stop lib injection. On a runtime whose
 * own globals conflict with the DOM's, a Cloudflare Worker being the clear
 * case, one import of this package breaks the build, and the errors are
 * reported against the consumer's own lines naming nothing from here. That is
 * why the DOM-free surface is a separate entry rather than a subset of this
 * one: `emit-css.mjs` strips this banner from `model.d.*`, and the check script
 * proves what is left compiles with `lib: ["es2022"]` and no `dom`.
 */
const DTS_LIB_REFERENCE = '/// <reference lib="dom" />';

export default defineConfig({
  pack: {
    // Three entries. `src/model.ts` is the DOM-free half, and it exists so the
    // banner below does not have to reach the consumers who cannot take it --
    // see the note there. `src/unstyled.ts` is the main entry without the
    // stylesheet string, for a host that loads `styles.css`. `scripts/
    // check-dts.mjs` compiles a consumer against each, the model one with no
    // `dom` lib at all.
    entry: ['src/index.ts', 'src/model.ts', 'src/unstyled.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    // Off deliberately: tsdown embeds every source file in the map, so shipping
    // one publishes the full commented source alongside the bundle.
    sourcemap: false,
    // The JavaScript's comments are the source's record, not the product's,
    // as the stylesheet's are (below): unminified, `dist` carried some 7,500
    // lines of them, and the CDN path a bare page loads was 292 KB gzipped
    // where minified it is about 97 KB. A bundling host minifies anyway, so
    // only the hosts with no build step paid. Names the public surface
    // exports are kept; the declarations, and the JSDoc a host reads in them,
    // are untouched. `emit-css.mjs` fails the build if a comment is left.
    minify: true,
    clean: true,
    // Declarations only. The bundler still opens the JavaScript with the blank
    // line the (absent) `js` banner would have occupied; one byte is a fair
    // price for keeping this declarative rather than rewriting files by hand
    // in a build hook.
    banner: { dts: DTS_LIB_REFERENCE },
    // The stylesheet string's comments are the source's record, not the
    // product's: see `scripts/strip-css-comments.ts`.
    plugins: [stripStyleComments()],
  },
  test: {
    include: ['src/**/*.test.ts'],
    // The growth tests time their own work and assert a ratio, never a
    // duration; a per-test timeout is a duration all the same. At the default
    // 5 s a growth test measured at 2 s alone timed out on CI's four-core
    // runner once the full suite ran beside it, so the ceiling is wide.
    testTimeout: 60_000,
    coverage: {
      // `include` alone makes v8 count every matching file, not just the ones
      // the tests happened to import — which is what flattered the number
      // badly: 95% became 31% once every source file was counted.
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
    },
  },
});
