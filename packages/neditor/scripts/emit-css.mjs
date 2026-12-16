/**
 * Writes the stylesheet out as a real `.css` file.
 *
 * The styles live as a string so the package needs no CSS loader, but a
 * consumer under a strict `style-src` policy cannot use an injected `<style>`
 * at all. Emitting the file gives them something to `import` or `<link>`.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dist = new URL('../dist/', import.meta.url);
const { NEDITOR_STYLES } = await import(new URL('index.mjs', dist).href);

// The build strips the string's comments (`strip-css-comments.ts`). A build
// that lost that step would ship them to every host again, silently.
if (NEDITOR_STYLES.includes('/*')) {
  throw new Error('emit-css: dist still carries the stylesheet comments');
}

// The stylesheet string belongs to the main entry alone: `@neditor/core/
// unstyled` exists to leave it out, and a shared chunk that took it in would
// hand it back to every host of that entry.
//
// And the JavaScript is minified (`minify` in `vite.config.ts`): the source's
// comments, 7,500 lines of them, are its record, not the product's. A build
// that lost that step would ship them again, silently. A legal comment
// (`/*!`, `@license`, `@preserve`) is the one kind kept; the minified code
// has no other `/*` but the image picker's `accept`, and no line that opens
// with `//`.
const LEGAL = /^\/\*!|@license|@preserve/;
const ACCEPT = /(["'`])image\/\*\1/g;

for (const name of await readdir(fileURLToPath(dist))) {
  if (!/\.(m|c)js$/.test(name)) {
    continue;
  }

  const code = (await readFile(new URL(name, dist), 'utf8')).replace(ACCEPT, '$1$1');

  if (!/^index\.(m|c)js$/.test(name) && code.includes('--neditor-font-mono:')) {
    throw new Error(`emit-css: ${name} carries the stylesheet string`);
  }

  for (let at = code.indexOf('/*'); at !== -1; at = code.indexOf('/*', at + 2)) {
    const end = code.indexOf('*/', at + 2);

    if (!LEGAL.test(code.slice(at, end === -1 ? undefined : end))) {
      throw new Error(`emit-css: ${name} carries a source comment: ${code.slice(at, at + 60)}`);
    }
  }

  if (/^[ \t]*\/\//m.test(code)) {
    throw new Error(`emit-css: ${name} carries a source comment line`);
  }
}

const banner = '/* @neditor/core — generated from src/styles.ts. Do not edit. */\n';
const target = new URL('styles.css', dist);

await writeFile(target, banner + NEDITOR_STYLES.trimStart(), 'utf8');
// eslint-disable-next-line no-console -- build script output
console.warn(`wrote ${fileURLToPath(target)}`);

/**
 * Leaves the `dom` lib reference on the editor entries' declarations (the main
 * one and `unstyled`), and nowhere else.
 *
 * `pack.banner.dts` applies to every declaration output, including the shared
 * chunks -- and the model entry reaches some of those, so banners left there
 * inject `lib.dom` into a consumer who imported the DOM-free entry precisely to
 * avoid it. Stripping only `model.d.*` was not enough: the CJS build routes the
 * URL helpers through a chunk of their own, and `check-dts.mjs` caught it.
 *
 * A chunk reachable only from the main entry loses nothing by this. The
 * reference on `index.d.*` adds the lib to the whole program, so anything that
 * entry pulls in still has the DOM types it names.
 */
const LIB_REFERENCE = '/// <reference lib="dom" />';
const ENTRY_DECLARATIONS = new Set([
  'index.d.mts',
  'index.d.cts',
  'unstyled.d.mts',
  'unstyled.d.cts',
]);

for (const name of await readdir(fileURLToPath(dist))) {
  if (!/\.d\.(m|c)ts$/.test(name) || ENTRY_DECLARATIONS.has(name)) {
    continue;
  }

  const file = new URL(name, dist);
  const source = await readFile(file, 'utf8');

  if (!source.startsWith(LIB_REFERENCE)) {
    continue;
  }

  await writeFile(file, source.slice(LIB_REFERENCE.length).trimStart(), 'utf8');
  // eslint-disable-next-line no-console -- build script output
  console.warn(`stripped the dom lib reference from ${name}`);
}
