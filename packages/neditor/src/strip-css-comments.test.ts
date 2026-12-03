import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { stripCssComments, stripStyleComments } from '../scripts/strip-css-comments.ts';
import { NEDITOR_STYLES } from './styles.ts';

/**
 * The build takes the comments out of the stylesheet string (they were 7.4 KB
 * of its 11.9 KB gzipped, in every host's bundle). What is pinned here is that
 * it takes nothing else: the rules themselves, in all three engines, were
 * compared parsed with and without the comments when this went in, and the
 * e2e suite runs against the stripped `dist`.
 */
describe('stripCssComments', () => {
  test('takes out comments and the lines they leave blank', () => {
    const css =
      '\n.a {\n  /* why */\n  color: red; /* inline */\n}\n/* a\n   long one */\n.b { top: 0 }\n';

    expect(stripCssComments(css)).toBe('\n.a {\n  color: red;\n}\n.b { top: 0 }\n');
  });

  test('leaves a comment opener inside a quoted string alone', () => {
    const css = `.a { content: '/* not a comment */'; }\n.b { content: "it's \\"/*\\" too"; }\n`;

    expect(stripCssComments(css)).toBe(css);
  });

  test('refuses a comment that is never closed rather than drop the rest', () => {
    expect(() => stripCssComments('.a { color: red } /* open')).toThrow(/never closed/);
  });

  test('keeps every rule of the real stylesheet, in order', () => {
    const stripped = stripCssComments(NEDITOR_STYLES);
    const rules = (css: string): string[] =>
      css
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

    expect(stripped).not.toContain('/*');
    expect(rules(stripped)).toEqual(rules(NEDITOR_STYLES));
    expect(stripped.length).toBeLessThan(NEDITOR_STYLES.length * 0.7);
  });
});

describe('the build plugin', () => {
  const plugin = stripStyleComments();
  const source = readFileSync(new URL('./styles.ts', import.meta.url), 'utf8');

  test('rewrites the stylesheet literal in styles.ts and nothing else', () => {
    const out = plugin.transform(source, '/repo/packages/neditor/src/styles.ts');

    expect(out).not.toBeNull();
    expect(out).toContain(`NEDITOR_STYLES: string = \`${stripCssComments(NEDITOR_STYLES)}\`;`);
    // The file's own JS comments are the bundler's to drop; only the string changes.
    expect(out?.replace(/NEDITOR_STYLES: string = `[^`]*`/, '')).toBe(
      source.replace(/NEDITOR_STYLES: string = `[^`]*`/, ''),
    );
    expect(plugin.transform(source, '/repo/packages/neditor/src/editor.ts')).toBeNull();
  });

  test('fails the build when the literal cannot be found', () => {
    expect(() =>
      plugin.transform('export const NEDITOR_STYLES = css`a{}`;', '/x/src/styles.ts'),
    ).toThrow(/no longer one plain template literal/);
  });
});
