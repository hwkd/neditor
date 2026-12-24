// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block, BlockType, NEditorDocument } from './index.ts';
import {
  MARKS,
  MAX_DEPTH,
  MAX_LIST_START,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  MATH_ATOM,
  blocksFromHtml,
  blocksFromMarkdown,
  createEditor,
  normalizeDocument,
  sanitizeImageUrl,
  sanitizeUrl,
  validateDocument,
} from './index.ts';
import type { NEditor } from './editor.ts';
import * as model from './model.ts';
import { sanitizeReadImageUrl, sanitizeReadUrl } from './util/url.ts';

/**
 * `validateDocument` decides what a host may store. Its one property that
 * matters most: it is never stricter than the editor. A validator that is
 * stricter than what the editor makes rejects the whole document, so a note
 * the reader can see and edit can never be saved again (stdy shipped that five
 * times: link schemes, depth, image size, icon and alt lengths, and an
 * entity-decoded path). So most of this file is that property, over
 * `normalizeDocument`'s output for random input, the readers' output for
 * random Markdown and HTML, and the editor's own document after edits.
 */

const ALL_TYPES: BlockType[] = [
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'heading4',
  'heading5',
  'heading6',
  'bulleted_list',
  'numbered_list',
  'todo',
  'quote',
  'code',
  'math',
  'callout',
  'toggle',
  'image',
  'table',
  'divider',
];

/** A small seeded generator, so a failure names its seed. */
function random(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(next: () => number, items: readonly T[]): T =>
  items[Math.floor(next() * items.length)]!;

/** Characters URLs are made of, and the ones that broke an earlier policy. */
const URL_PIECES = [
  '/',
  '\\',
  ' ',
  '\t',
  '\n',
  '\u0000',
  '\u00a0',
  ':',
  '.',
  '#',
  '?',
  '&',
  ';',
  '%',
  'a',
  'e',
  'x',
  'j',
  'v',
  's',
  'c',
  't',
  'p',
  'javascript:',
  'data:',
  'https:',
  'http:',
  'mailto:',
  'tel:',
  '//',
  '&#106;',
  '&#47;',
  'evil.com',
  'image/png;base64,',
  'image/avif;base64,',
  'image/svg+xml,',
  '例え.jp',
  '(',
  ')',
  '$',
  '*',
  '_',
];

function url(next: () => number): string {
  let out = '';

  for (let length = 1 + Math.floor(next() * 6); length > 0; length -= 1) {
    out += pick(next, URL_PIECES);
  }

  return out;
}

/** Text with what the model tidies: line endings, control characters, the atom. */
const TEXT_PIECES = [
  'a',
  'b ',
  '\n',
  '\r\n',
  '\r',
  '\u0007',
  '\t',
  ' ',
  MATH_ATOM,
  '😀',
  'é',
  '$',
  '*',
];

function text(next: () => number): string {
  let out = '';

  for (let length = Math.floor(next() * 5); length > 0; length -= 1) {
    out += pick(next, TEXT_PIECES);
  }

  return out;
}

/** Anything: what a hand-rolled request or a corrupt row might hold. */
function junk(next: () => number, depth = 0): unknown {
  const kind = Math.floor(next() * (depth > 2 ? 7 : 9));

  switch (kind) {
    case 0:
      return null;
    case 1:
      return undefined;
    case 2:
      return Math.floor(next() * 80) - 20;
    case 3:
      return next() * 10;
    case 4:
      return text(next);
    case 5:
      return next() < 0.5;
    case 6:
      return url(next);
    case 7:
      return Array.from({ length: Math.floor(next() * 3) }, () => junk(next, depth + 1));
    default:
      return { [pick(next, ['text', 'marks', 'x', 'link'])]: junk(next, depth + 1) };
  }
}

function run(next: () => number): unknown {
  const roll = next();

  if (roll < 0.1) {
    return junk(next);
  }

  if (roll < 0.2) {
    return {
      text: pick(next, [MATH_ATOM, 'x', '']),
      math: pick(next, ['x^2', '', 'a\nb', '\\alpha']),
    };
  }

  const out: Record<string, unknown> = { text: next() < 0.9 ? text(next) : junk(next) };

  if (next() < 0.4) {
    out.marks = Array.from({ length: Math.floor(next() * 4) }, () =>
      next() < 0.9 ? pick(next, MARKS) : junk(next),
    );
  }

  if (next() < 0.4) {
    out.link = next() < 0.95 ? url(next) : junk(next);
  }

  if (next() < 0.05) {
    out.extra = junk(next);
  }

  return out;
}

function runs(next: () => number): unknown {
  return next() < 0.05
    ? junk(next)
    : Array.from({ length: Math.floor(next() * 4) }, () => run(next));
}

/** A block as random as anything a store might hand back. */
function block(next: () => number, ids: string[]): unknown {
  if (next() < 0.03) {
    return junk(next);
  }

  const out: Record<string, unknown> = {
    id: next() < 0.9 ? pick(next, ids) : junk(next),
    type: next() < 0.9 ? pick(next, ALL_TYPES) : junk(next),
    content: runs(next),
    depth: next() < 0.8 ? Math.floor(next() * (MAX_DEPTH + 10)) : junk(next),
  };

  for (const [field, make] of [
    ['checked', () => (next() < 0.8 ? next() < 0.5 : junk(next))],
    ['collapsed', () => (next() < 0.8 ? next() < 0.5 : junk(next))],
    [
      'start',
      () =>
        next() < 0.7
          ? pick(next, [0, 1, 5, MAX_LIST_START, MAX_LIST_START + 1, -1, 2.5])
          : junk(next),
    ],
    [
      'language',
      () =>
        next() < 0.8
          ? pick(next, ['ts', 'c++', 'objective-c', '#', '.-', '', 'a b', 'x'.repeat(33), 'é'])
          : junk(next),
    ],
    [
      'align',
      () =>
        next() < 0.8
          ? Array.from({ length: Math.floor(next() * (next() < 0.1 ? 80 : 6)) }, () =>
              next() < 0.9 ? pick(next, ['left', 'center', 'right', null, 'middle']) : junk(next),
            )
          : junk(next),
    ],
    ['icon', () => (next() < 0.8 ? text(next) : junk(next))],
    ['src', () => (next() < 0.8 ? url(next) : junk(next))],
    ['alt', () => (next() < 0.8 ? text(next) : junk(next))],
    [
      'rows',
      () =>
        next() < 0.8
          ? Array.from({ length: Math.floor(next() * 4) }, () =>
              next() < 0.9
                ? Array.from({ length: Math.floor(next() * 4) }, () => runs(next))
                : junk(next),
            )
          : junk(next),
    ],
    ['text', () => text(next)],
    ['other', () => junk(next)],
  ] as const) {
    if (next() < 0.15) {
      out[field] = make();
    }
  }

  return out;
}

function document_(next: () => number): unknown {
  if (next() < 0.03) {
    return junk(next);
  }

  const ids = ['a', 'b', 'c', 'd', 'e', 'f', '', 'g', 'h'];

  return { blocks: Array.from({ length: Math.floor(next() * 8) }, () => block(next, ids)) };
}

/** Null where `value` passes; otherwise the error, beside what was being checked. */
const problem = (value: unknown, label: string): { label: string; error: unknown } | null => {
  const result = validateDocument(value);

  return result.ok ? null : { label, error: result.error };
};

describe('what it rejects, and where', () => {
  const doc = (...blocks: unknown[]): unknown => ({ blocks });
  const p = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'a',
    type: 'paragraph',
    content: [],
    depth: 0,
    ...over,
  });
  const error = (value: unknown) => {
    const result = validateDocument(value);

    return result.ok ? null : { code: result.error.code, path: result.error.path };
  };

  test.each([
    ['no document', null, 'type', []],
    ['an array for a document', [], 'type', []],
    ['a field beside blocks', { blocks: [], title: 'x' }, 'unknown_field', ['title']],
    ['blocks that is a string', { blocks: '[]' }, 'type', ['blocks']],
    ['a block that is a string', doc('x'), 'type', ['blocks', 0]],
    ['an unknown type', doc(p({ type: 'script' })), 'block_type', ['blocks', 0, 'type']],
    ['no type', doc({ id: 'a', content: [], depth: 0 }), 'block_type', ['blocks', 0, 'type']],
    ['an unknown field', doc(p({ html: '<b>' })), 'unknown_field', ['blocks', 0, 'html']],
    ['the old text field', doc(p({ text: 'x' })), 'unknown_field', ['blocks', 0, 'text']],
    [
      'checked on a paragraph',
      doc(p({ checked: true })),
      'unknown_field',
      ['blocks', 0, 'checked'],
    ],
    [
      'start on a bullet',
      doc(p({ type: 'bulleted_list', start: 3 })),
      'unknown_field',
      ['blocks', 0, 'start'],
    ],
    ['rows on a paragraph', doc(p({ rows: [] })), 'unknown_field', ['blocks', 0, 'rows']],
    ['no id', doc({ type: 'paragraph', content: [], depth: 0 }), 'id', ['blocks', 0, 'id']],
    ['an empty id', doc(p({ id: '' })), 'id', ['blocks', 0, 'id']],
    ['a repeated id', doc(p(), p()), 'id', ['blocks', 1, 'id']],
    ['no depth', doc({ id: 'a', type: 'paragraph', content: [] }), 'depth', ['blocks', 0, 'depth']],
    ['a depth past the limit', doc(p({ depth: MAX_DEPTH + 1 })), 'depth', ['blocks', 0, 'depth']],
    ['a negative depth', doc(p({ depth: -1 })), 'depth', ['blocks', 0, 'depth']],
    ['a fractional depth', doc(p({ depth: 1.5 })), 'depth', ['blocks', 0, 'depth']],
    ['no content', doc({ id: 'a', type: 'paragraph', depth: 0 }), 'type', ['blocks', 0, 'content']],
    ['content as a string', doc(p({ content: 'x' })), 'type', ['blocks', 0, 'content']],
    [
      'a run with no text',
      doc(p({ content: [{ marks: [] }] })),
      'type',
      ['blocks', 0, 'content', 0, 'text'],
    ],
    [
      'an unknown run field',
      doc(p({ content: [{ text: 'x', style: 'red' }] })),
      'unknown_field',
      ['blocks', 0, 'content', 0, 'style'],
    ],
    [
      'an unknown mark',
      doc(p({ content: [{ text: 'x', marks: ['blink'] }] })),
      'mark',
      ['blocks', 0, 'content', 0, 'marks', 0],
    ],
    [
      'a javascript: link',
      doc(p({ content: [{ text: 'x', link: 'javascript:alert(1)' }] })),
      'url',
      ['blocks', 0, 'content', 0, 'link'],
    ],
    [
      'a link of another scheme',
      doc(p({ content: [{ text: 'x', link: 'ftp:example.com' }] })),
      'url',
      ['blocks', 0, 'content', 0, 'link'],
    ],
    [
      'a TeX that is no string',
      doc(p({ content: [{ text: MATH_ATOM, math: 1 }] })),
      'type',
      ['blocks', 0, 'content', 0, 'math'],
    ],
    [
      'checked as a string',
      doc(p({ type: 'todo', checked: 'yes' })),
      'type',
      ['blocks', 0, 'checked'],
    ],
    [
      'a start past the limit',
      doc(p({ type: 'numbered_list', start: MAX_LIST_START + 1 })),
      'start',
      ['blocks', 0, 'start'],
    ],
    [
      'a negative start',
      doc(p({ type: 'numbered_list', start: -1 })),
      'start',
      ['blocks', 0, 'start'],
    ],
    [
      'an icon that is no string',
      doc(p({ type: 'callout', icon: 1 })),
      'type',
      ['blocks', 0, 'icon'],
    ],
    [
      'a script image',
      doc(p({ type: 'image', src: 'javascript:alert(1)' })),
      'url',
      ['blocks', 0, 'src'],
    ],
    [
      'an SVG data image',
      doc(p({ type: 'image', src: 'data:image/svg+xml,<svg onload=alert(1)>' })),
      'url',
      ['blocks', 0, 'src'],
    ],
    ['rows that are no array', doc(p({ type: 'table', rows: {} })), 'type', ['blocks', 0, 'rows']],
    [
      'a row that is no array',
      doc(p({ type: 'table', rows: ['x'] })),
      'type',
      ['blocks', 0, 'rows', 0],
    ],
    [
      'a cell that is a string',
      doc(p({ type: 'table', rows: [['x']] })),
      'type',
      ['blocks', 0, 'rows', 0, 0],
    ],
    [
      'a bad link in a cell',
      doc(p({ type: 'table', rows: [[[{ text: 'x', link: 'vbscript:x' }]]] })),
      'url',
      ['blocks', 0, 'rows', 0, 0, 0, 'link'],
    ],
    [
      'too many rows',
      doc(p({ type: 'table', rows: Array.from({ length: MAX_TABLE_ROWS + 1 }, () => [[]]) })),
      'table_size',
      ['blocks', 0, 'rows'],
    ],
    [
      'too many cells',
      doc(p({ type: 'table', rows: [Array.from({ length: MAX_TABLE_COLUMNS + 1 }, () => [])] })),
      'table_size',
      ['blocks', 0, 'rows', 0],
    ],
  ] as const)('%s', (_name, value, code, path) => {
    expect(error(value)).toEqual({ code, path });
  });

  test('every error names a code, a path and words', () => {
    const result = validateDocument({ blocks: [{ id: 'a', type: 'nope', content: [], depth: 0 }] });

    expect(result).toEqual({
      ok: false,
      error: { code: 'block_type', path: ['blocks', 0, 'type'], message: expect.any(String) },
    });
  });

  test('it accepts what normalizeDocument only tidies, and gives back the tidied document', () => {
    const value = {
      blocks: [
        p({
          content: [
            { text: 'a\r\nb', marks: ['italic', 'bold', 'bold'] },
            { text: '' },
            { text: 'c', marks: ['bold', 'italic'] },
          ],
        }),
        p({ id: 'b', depth: 5 }),
        p({ id: 'c', type: 'numbered_list', start: 1 }),
        p({ id: 'd', type: 'numbered_list', start: 7 }),
        p({ id: 'e', type: 'callout', icon: 'Remember this' }),
        p({ id: 'f', type: 'table', rows: [[[]], [[], []]] }),
        p({ id: 'g', type: 'divider', content: [{ text: 'not drawn' }] }),
        p({ id: 'h', type: 'code', content: [{ text: 'x', marks: ['bold'] }] }),
        p({ id: 'i', content: [{ text: 'x', link: '//a.test' }] }),
      ],
    };
    const result = validateDocument(value);

    expect(result.ok).toBe(true);
    expect(result.ok && result.doc).toEqual(normalizeDocument(value as unknown as NEditorDocument));
    const empty = validateDocument({ blocks: [] });

    expect(empty.ok && empty.doc.blocks.map((block) => [block.type, block.content])).toEqual([
      ['paragraph', []],
    ]);
  });

  test('both entries export it and the limits it checks', () => {
    expect(model.validateDocument).toBe(validateDocument);
    expect([
      model.MAX_DEPTH,
      model.MAX_LIST_START,
      model.MAX_TABLE_ROWS,
      model.MAX_TABLE_COLUMNS,
    ]).toEqual([32, 999_999_999, 1_000, 64]);
  });
});

describe('normalizeDocument is a fixed point', () => {
  test.each(['code', 'math'] as const)(
    'a formula’s TeX holding a control character, made literal in a %s block, loses it on the first pass',
    (type) => {
      const once = normalizeDocument({
        blocks: [
          {
            id: 'a',
            type,
            depth: 0,
            content: [{ text: 'x' }, { text: MATH_ATOM, math: 'a\u0007b' }],
          },
        ],
      });

      expect(JSON.stringify(once.blocks[0]?.content)).not.toMatch(/\\u0007/);
      expect(normalizeDocument(once)).toEqual(once);
    },
  );
});

describe('it is never stricter than the model', () => {
  test('whatever normalizeDocument returns passes, for 4,000 random values', () => {
    for (let seed = 1; seed <= 4_000; seed += 1) {
      const normalized = normalizeDocument(document_(random(seed)) as NEditorDocument);

      expect(problem(normalized, `seed ${seed}`)).toBeNull();
    }
  });

  test('a link or image the model keeps passes, read or typed, for 20,000 random URLs', () => {
    const next = random(7);
    const documents: { candidate: string; doc: NEditorDocument }[] = [];

    for (let index = 0; index < 20_000; index += 1) {
      const candidate = url(next);

      for (const kept of [sanitizeReadUrl(candidate), sanitizeUrl(candidate)]) {
        documents.push(
          ...(kept === null
            ? []
            : [
                {
                  candidate,
                  doc: {
                    blocks: [
                      {
                        id: 'a',
                        type: 'paragraph' as const,
                        depth: 0,
                        content: [{ text: 'x', link: kept }],
                      },
                    ],
                  },
                },
              ]),
        );
      }

      for (const kept of [sanitizeReadImageUrl(candidate), sanitizeImageUrl(candidate)]) {
        documents.push(
          ...(kept === null
            ? []
            : [
                {
                  candidate,
                  doc: {
                    blocks: [
                      {
                        id: 'a',
                        type: 'image' as const,
                        depth: 0,
                        content: [],
                        src: kept,
                        alt: '',
                      },
                    ],
                  },
                },
              ]),
        );
      }
    }

    // Enough of them are kept for the run to mean something.
    expect(documents.length).toBeGreaterThan(10_000);

    for (const { candidate, doc } of documents) {
      expect(problem(normalizeDocument(doc), JSON.stringify(candidate))).toBeNull();
    }
  });

  test('what once made a stdy note unsaveable passes', () => {
    const imported = (markdown: string) =>
      normalizeDocument({ blocks: blocksFromMarkdown(markdown) });

    for (const value of [
      imported('> [!Remember this for the exam] text'),
      imported(`[x](https://a.test/${'a'.repeat(10_000)})`),
      imported(`![${'alt '.repeat(2_000)}](https://a.test/a.png)`),
      imported('a $x^2$ b\n\n$$\n\\frac{1}{2}\n$$'),
      imported('[p](/&#47;evil.com) [q](/ /evil.com) [r](tel:+15551234567)'),
      imported('5. five\n6. six'),
      {
        blocks: [
          {
            id: 'a',
            type: 'paragraph',
            depth: 0,
            content: Array.from({ length: 5_000 }, (_, i) => ({
              text: 'x',
              marks: i % 2 ? ['bold'] : [],
            })),
          },
        ],
      },
      {
        blocks: [
          {
            id: 'a',
            type: 'image',
            depth: 0,
            content: [],
            src: 'data:image/avif;base64,AAAAIGZ0eXBhdmlm',
            alt: '',
          },
        ],
      },
      {
        blocks: [
          { id: 'a', type: 'callout', depth: 0, content: [], icon: 'a stored icon of any length' },
        ],
      },
      { blocks: [{ id: 'a'.repeat(200), type: 'paragraph', depth: 0, content: [] }] },
      normalizeDocument({
        blocks: [
          {
            id: 't',
            type: 'table',
            depth: 0,
            content: [],
            rows: Array.from({ length: MAX_TABLE_ROWS + 5 }, () =>
              Array.from({ length: MAX_TABLE_COLUMNS + 5 }, () => [{ text: 'x' }]),
            ),
          },
        ],
      }),
      {
        blocks: Array.from({ length: MAX_DEPTH + 1 }, (_, depth) => ({
          id: `d${depth}`,
          type: 'paragraph',
          depth,
          content: [],
        })),
      },
    ]) {
      expect(problem(value, JSON.stringify(value).slice(0, 80))).toBeNull();
    }
  });
});

describe('it passes everything the readers make', () => {
  const MARKDOWN = [
    '# H\n## H2\n### H3\n#### H4',
    '- a\n  - b\n    - c\n- [ ] t\n- [x] u\n[x] v',
    '5. five\n6. six\n\nnote\n\n3. three\n0. zero\n1234567890. no',
    '> q\n> [!🔥] callout\n> [!NOTE] other\n- ▾ toggle\n  - child\n- ▸ shut',
    '```js\ncode\n```\n~~~\nx\n~~~\n$$\n\\alpha\n$$',
    '| a | b |\n| --- | --- |\n| 1 | 2 |',
    '![a](https://a.test/x.png)\n![](data:image/png;base64,iVBORw0KGgo=)\n![s](javascript:alert(1))',
    '[l](https://a.test/) [j](javascript:x) <https://a.test/> [r](README.md) **b** *i* ~~s~~ `c` $x$',
    '---\n***\n___',
    Array.from({ length: 40 }, (_, depth) => `${'  '.repeat(depth)}- level ${depth}`).join('\n'),
    `| ${Array.from({ length: 70 }, (_, i) => i).join(' | ')} |\n| ${Array.from({ length: 70 }, () => '---').join(' | ')} |`,
    '```c\\+\\+ x\ncode\n```\n```{.ts}\ny\n```\n```' + 'x'.repeat(40) + '\nz\n```',
  ];
  const HTML = [
    '<h1>a</h1><h4>b</h4><p>c<br>d</p><blockquote>q</blockquote><pre>code</pre>',
    '<pre><code class="language-ts">a</code></pre><div class="highlight-source-go"><pre>b</pre></div><pre data-language="a b">c</pre>',
    '<ol start="5"><li>a<ol start="-2"><li>b</li></ol></li></ol><ol start="7"><li>c</li></ol>',
    '<ul><li role="checkbox" aria-checked="true">t</li></ul><details><summary>s</summary><p>x</p></details>',
    '<a href="javascript:alert(1)">j</a><a href="//a.test">p</a><a href="/&#47;evil.com">e</a><img src="data:image/svg+xml,<svg>">',
    '<table><tr><td colspan="3">a</td></tr><tr><td>b</td><td><a href="vbscript:x">c</a></td></tr></table>',
    `<table><tr>${'<td>x</td>'.repeat(80)}</tr></table>`,
    `${'<ul><li>x'.repeat(45)}${'</li></ul>'.repeat(45)}`,
    '<span data-neditor-math="x^2">$x^2$</span><div data-neditor-math-block="\\alpha">$$</div>',
    '<div class="neditor-block" data-block-type="callout" data-callout-icon="💡"><div class="neditor-block__content">x</div></div>',
  ];

  test.each(MARKDOWN)('Markdown %#, normalized', (markdown) => {
    expect(
      problem(normalizeDocument({ blocks: blocksFromMarkdown(markdown) }), markdown),
    ).toBeNull();
  });

  test('a reader’s blocks are a document once normalizeDocument has clamped their depths', () => {
    // The readers return depths as the source states them (README); a list
    // nested 40 deep is past MAX_DEPTH until normalizeDocument flattens it.
    const blocks = blocksFromMarkdown(MARKDOWN[9]!);
    const raw = validateDocument({ blocks });

    expect(raw.ok ? null : raw.error.code).toBe('depth');
    expect(problem(normalizeDocument({ blocks }), 'normalized')).toBeNull();
    expect(
      MARKDOWN.filter((markdown) => markdown !== MARKDOWN[9]).every(
        (markdown) => validateDocument({ blocks: blocksFromMarkdown(markdown) }).ok,
      ),
    ).toBe(true);
  });

  test.each(HTML)('HTML %#, normalized', (html) => {
    // `blocksFromHtml` returns depths as the HTML states them; a document is
    // what normalizeDocument makes of them (README: HTML becomes blocks).
    expect(problem(normalizeDocument({ blocks: blocksFromHtml(document, html) }), html)).toBeNull();
  });

  test('random Markdown and HTML, normalized, for 1,500 seeds each', () => {
    const markdownPieces = [
      '# ',
      '- ',
      '5. ',
      '> ',
      '[!x] ',
      '| a |',
      '```',
      'ts',
      'a#b ',
      '$$',
      '$x$',
      '[a](',
      'javascript:',
      ')',
      '  ',
      '\n',
      'text',
      '**',
      '![i](',
      'https://a.test/i.png',
      '- [ ] ',
    ];
    const htmlPieces = [
      '<ol start="9">',
      '<li>',
      '</li>',
      '</ol>',
      '<ul>',
      '</ul>',
      '<a href="',
      'javascript:x',
      '//a.test',
      '">',
      '</a>',
      '<table><tr><td>',
      '</td></tr></table>',
      '<img src="',
      'data:image/png;base64,AA',
      '<details>',
      '<summary>',
      'text',
      '<br>',
      '<pre>',
      '<pre class="language-',
      '<code data-language="',
      'c++',
      '</code></pre>',
    ];

    for (let seed = 1; seed <= 1_500; seed += 1) {
      const next = random(seed);
      let markdown = '';
      let html = '';

      for (let length = Math.floor(next() * 20); length > 0; length -= 1) {
        markdown += pick(next, markdownPieces);
        html += pick(next, htmlPieces);
      }

      expect(
        problem(
          normalizeDocument({ blocks: blocksFromMarkdown(markdown) }),
          JSON.stringify(markdown),
        ),
      ).toBeNull();
      expect(
        problem(
          normalizeDocument({ blocks: blocksFromHtml(document, html) }),
          JSON.stringify(html),
        ),
      ).toBeNull();
    }
  });
});

describe('it passes everything the editor makes', () => {
  const editors: NEditor[] = [];

  afterEach(() => {
    while (editors.length > 0) {
      editors.pop()?.destroy();
    }

    document.body.replaceChildren();
  });

  const mount = (blocks: Block[]): NEditor => {
    const host = document.createElement('div');
    document.body.append(host);
    const editor = createEditor({ element: host, doc: { blocks } });
    editors.push(editor);

    return editor;
  };

  const paste = (editor: NEditor, data: Record<string, string>): void => {
    const transfer = new DataTransfer();

    for (const [type, value] of Object.entries(data)) {
      transfer.setData(type, value);
    }

    const host = editor.element.querySelector<HTMLElement>('.neditor-block__content');
    host?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  };

  test('after pastes, retyping into every type, links, icons and deep indents', () => {
    const next = random(11);
    const editor = mount([{ id: 'p', type: 'paragraph', depth: 0, content: [{ text: 'hello' }] }]);

    for (let step = 0; step < 300; step += 1) {
      const blocks = editor.getDocument().blocks;
      const target = pick(next, blocks);
      const action = Math.floor(next() * 9);

      if (action === 0) {
        editor.focus(target.id, 0);
        paste(editor, {
          'text/plain': pick(next, [
            '5. five\n6. six',
            '- a\n    - b',
            '| a |\n| - |\n| 1 |',
            '[x](javascript:y) [z](README.md)',
            '> [!Long label] q',
          ]),
        });
      } else if (action === 1) {
        editor.focus(target.id, 0);
        paste(editor, {
          'text/html': pick(next, [
            '<ol start="12"><li>a</li></ol>',
            `${'<ul><li>x'.repeat(40)}`,
            '<img src="data:image/png;base64,AA">',
            '<a href="//a.test">a</a>',
          ]),
        });
      } else if (action === 2) {
        editor.setBlockType(target.id, pick(next, ALL_TYPES));
      } else if (action === 3) {
        editor.focusRange(target.id, 0, 3);
        editor.setLink(url(next));
      } else if (action === 4) {
        editor.setCalloutIcon(target.id, text(next) || 'x');
      } else if (action === 7) {
        editor.setCodeLanguage(target.id, pick(next, ['ts', 'c++', null, '', 'a b']));
      } else if (action === 8) {
        editor.setTableAlign(
          target.id,
          Math.floor(next() * 4),
          pick(next, ['left', 'center', 'right', null] as const),
        );
      } else if (action === 5) {
        editor.focus(target.id, 0);
        editor.element
          .querySelector<HTMLElement>(`[data-block-id="${target.id}"] .neditor-block__content`)
          ?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
          );
      } else {
        editor.focus(target.id, 0);
        editor.element
          .querySelector<HTMLElement>(`[data-block-id="${target.id}"] .neditor-block__content`)
          ?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          );
      }

      expect(problem(editor.getDocument(), `step ${step}`)).toBeNull();
    }
  }, 60_000);
});
