/**
 * Takes the comments out of the stylesheet string at build time.
 *
 * `src/styles.ts` keeps the reasons for its values beside them, as CSS comments
 * inside the template literal. A minifier never touches the inside of a string,
 * so every host shipped them: 20 KB of the 45 KB string, 7.4 KB of its 11.9 KB
 * gzipped. The source keeps them; `vite.config.ts` runs this over the literal
 * as the package is built, so `dist` (and `dist/styles.css`, written from it)
 * holds the rules alone.
 *
 * Comments go, and a quoted string is copied as it is, so a `/*` inside one
 * (a `content` value, a data URL) is not taken for a comment. Every line then
 * loses its trailing whitespace, and every blank line but a first or last one
 * is dropped, those the comments left and those the source had. Nothing else
 * is rewritten: the rules, their order and their indentation are the source's.
 */
export function stripCssComments(css: string): string {
  let out = '';
  let index = 0;

  while (index < css.length) {
    const char = css[index];

    if (char === '"' || char === "'") {
      let end = index + 1;

      while (end < css.length && css[end] !== char) {
        end += css[end] === '\\' ? 2 : 1;
      }

      out += css.slice(index, end + 1);
      index = end + 1;
      continue;
    }

    if (char === '/' && css[index + 1] === '*') {
      const end = css.indexOf('*/', index + 2);

      if (end === -1) {
        throw new Error('stripCssComments: a comment is never closed');
      }

      index = end + 2;
      continue;
    }

    out += char;
    index += 1;
  }

  return out
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, at, lines) => line !== '' || at === 0 || at === lines.length - 1)
    .join('\n');
}

const LITERAL = /(export const NEDITOR_STYLES: string = `)([^`]*)(`;)/;

/**
 * The build's plugin: rewrites the one template literal in `src/styles.ts`,
 * and fails the build if it cannot find it, rather than ship the comments.
 */
export function stripStyleComments(): {
  name: string;
  transform: (code: string, id: string) => string | null;
} {
  return {
    name: 'neditor:strip-style-comments',
    transform(code: string, id: string): string | null {
      if (!/[\\/]src[\\/]styles\.ts$/.test(id)) {
        return null;
      }

      if (!LITERAL.test(code)) {
        throw new Error(
          'strip-style-comments: NEDITOR_STYLES is no longer one plain template literal',
        );
      }

      return code.replace(
        LITERAL,
        (_, open: string, body: string, close: string) => open + stripCssComments(body) + close,
      );
    },
  };
}
