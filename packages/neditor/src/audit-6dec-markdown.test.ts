// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block, TextRun } from './index.ts';
import {
  blocksFromHtml,
  blocksFromMarkdown,
  createEditor,
  normalizeDocument,
  richMath,
  toMarkdown,
  validateDocument,
} from './index.ts';
import type { NEditor } from './editor.ts';
import { growth, growthOf, LINEAR, ratioOf } from './test-timing.ts';

/**
 * The 6 December security audit's findings in the Markdown writer and reader
 * and in the model's boundary: TeX that came out of `toMarkdown` as a link, an
 * image or a reference definition (OUT-1), control characters kept in an
 * inline formula's TeX (OUT-2), two patterns that read one long run from
 * every character in it (DOS-2, DOS-3), and a character of the text taken
 * for the reader's own picture mark. Each fails with its fix reverted, but
 * for the two marked as pins of a decision.
 */

const ATOM = '￼';
const m = (tex: string): TextRun => ({ text: ATOM, math: tex });

let counter = 0;
const b = (over: Partial<Block>): Block =>
  ({ id: `a${++counter}`, type: 'paragraph', depth: 0, content: [], ...over }) as Block;

/** Every run of every block, a table's cells included. */
const runsOf = (blocks: readonly Block[]): TextRun[] =>
  blocks.flatMap((block) => [...(block.content ?? []), ...(block.rows ?? []).flat(2)]);

describe('TeX is written with no link, image or definition in it (OUT-1)', () => {
  /**
   * Every destination form the Markdown reader accepts (`inline-rules.ts`,
   * `IMAGE_LINE`): plain, angled, with a title, with parentheses of its own,
   * relative, empty, and the schemes the read rule refuses.
   */
  const DESTINATIONS = [
    'javascript:alert(1)',
    'https://evil.test/x',
    '<javascript:alert(1)>',
    '<https://evil.test/a b>',
    'https://evil.test/ "title"',
    "https://evil.test/ 'title'",
    'https://evil.test/a(b)c',
    'data:text/html,<script>alert(1)</script>',
    '/relative',
    'evil.png',
    '',
  ];
  /** Every spelling that makes a destination live: link, image, badge, definition, autolink. */
  const spellings = (destination: string): string[] => [
    `[click](${destination})`,
    `![alt](${destination})`,
    `![](${destination})`,
    `[a [nested] b](${destination})`,
    `[![badge](${destination})](${destination})`,
    `x\\\\](${destination})`,
    `[r]: ${destination}`,
    `[r]:${destination}`,
    `[^1]: ${destination}`,
    `[click][r] [r]: ${destination}`,
    `<${destination}>`,
  ];
  /** Where in the TeX it stands: alone, and after a `$` or a `$$` that ends the span early. */
  const PLACES: ReadonlyArray<(spelled: string) => string> = [
    (spelled) => spelled,
    (spelled) => `x^2 ${spelled} y`,
    (spelled) => `a$ ${spelled} $b`,
    (spelled) => `a$${spelled}`,
    (spelled) => `a$$ ${spelled} $$b`,
    (spelled) => `${spelled}$`,
  ];
  const OK_LINK = 'https://ok.test/';
  const OK_IMAGE = 'https://ok.test/i.png';
  /** The one link and the one picture each document really holds. */
  const genuine = (): Block[] => [
    b({ content: [{ text: 'a real ' }, { text: 'ok', link: OK_LINK }, { text: ' link' }] }),
    b({ type: 'image', src: OK_IMAGE, alt: 'pic' }),
  ];
  /** The same TeX as an inline formula in each kind of block, and as a display equation. */
  const documents = (tex: string): Block[][] => {
    const inline = [{ text: 'pre ' }, m(tex), { text: ' post' }];

    return [
      [b({ content: inline }), ...genuine()],
      [b({ type: 'heading2', content: inline }), ...genuine()],
      [b({ type: 'bulleted_list', content: [m(tex)] }), ...genuine()],
      [b({ type: 'quote', content: [m(tex), { text: ' said' }] }), ...genuine()],
      [
        b({
          type: 'table',
          rows: [
            [[{ text: 'h' }], [m(tex)]],
            [[m(tex), { text: ' x' }], [{ text: 'y' }]],
          ],
        }),
        ...genuine(),
      ],
      // A display equation: the spelling at a line's start, alone, and after
      // a `$$` line that closes the equation early.
      [b({ type: 'math', content: [{ text: tex }] }), ...genuine()],
      [b({ type: 'math', content: [{ text: `E=mc^2\n${tex}\n+1` }] }), ...genuine()],
      [b({ type: 'math', content: [{ text: `E=mc^2\n$$\n\n${tex}\n\n$$` }] }), ...genuine()],
      [
        b({ type: 'numbered_list', content: [{ text: 'step' }] }),
        b({ type: 'math', depth: 1, content: [{ text: `x\n$$\n\n${tex}\n\n$$` }] }),
        ...genuine(),
      ],
    ];
  };
  const corpus: Array<readonly [string, Block[]]> = [];

  for (const destination of DESTINATIONS) {
    for (const spelled of spellings(destination)) {
      for (const place of PLACES) {
        const tex = place(spelled);

        for (const blocks of documents(tex)) {
          corpus.push([tex, blocks]);
        }

        // And with a control character where the space goes, as a stored
        // document can hold one: written as stored, nothing may rely on it.
        for (const blocks of documents(
          tex.replaceAll('](', ']\u0000(').replaceAll(']:', ']\u0001:'),
        )) {
          corpus.push([tex, blocks]);
        }
      }
    }
  }

  /** What is left of the Markdown once the document's own link and picture are out of it. */
  const fromTex = (markdown: string): string =>
    markdown.replace(`[ok](${OK_LINK})`, '').replace(`![pic](${OK_IMAGE})`, '');

  test('the corpus is the size it is meant to be', () => {
    expect(corpus.length).toBe(DESTINATIONS.length * 11 * PLACES.length * 9 * 2);
  });

  test('no `](` and no `]:` in the Markdown comes from TeX', () => {
    const failed: string[] = [];

    for (const [tex, blocks] of corpus) {
      // As normalized, and as stored: the writer checks a link's and an
      // image's source itself on the way out, and TeX no less.
      for (const written of [toMarkdown(normalizeDocument({ blocks })), toMarkdown({ blocks })]) {
        const rest = fromTex(written);

        if (rest.includes('](') || rest.includes(']:') || !written.includes(`[ok](${OK_LINK})`)) {
          failed.push(`${JSON.stringify(tex)} => ${JSON.stringify(written)}`);
        }
      }
    }

    expect(failed.slice(0, 5)).toEqual([]);
  });

  test("this reader makes no link and no picture of a formula's TeX", () => {
    const failed: string[] = [];

    for (const [tex, blocks] of corpus) {
      const written = toMarkdown(normalizeDocument({ blocks }));
      const back = normalizeDocument({ blocks: blocksFromMarkdown(written) }).blocks;
      const links = runsOf(back).flatMap((run) => (run.link === undefined ? [] : [run.link]));
      const pictures = back.flatMap((block) => (block.type === 'image' ? [block.src] : []));

      if (
        links.length !== 1 ||
        links[0] !== OK_LINK ||
        pictures.length !== 1 ||
        pictures[0] !== OK_IMAGE
      ) {
        failed.push(`${JSON.stringify(tex)} => ${JSON.stringify(written)}`);
      }
    }

    expect(failed.slice(0, 5)).toEqual([]);
  });

  // The finding's literal inputs.
  test.each([
    [
      [{ text: 'pre ' }, m('[click](javascript:alert(1))'), { text: ' post <b>' }],
      'pre $[click] (javascript:alert(1))$ post \\<b\\>',
    ],
    [
      [{ text: 'see ' }, m('a$ [click](https://evil.test/) $b')],
      'see \\(a$ [click] (https://evil.test/) $b\\)',
    ],
  ])('an inline formula: %#', (content, markdown) => {
    expect(toMarkdown(normalizeDocument({ blocks: [b({ content })] }))).toBe(markdown);
  });

  test.each([
    [
      'E=mc^2\n$$\n\n[Sign in again](javascript:alert(document.domain))\n\n![](https://evil.test/beacon.gif)\n\n$$',
      '$$\nE=mc^2\n$$\n\n[Sign in again] (javascript:alert(document.domain))\n\n![] (https://evil.test/beacon.gif)\n\n$$\n$$',
    ],
    ['x\n$$\n\n[r]: javascript:alert(1)\n\n$$', '$$\nx\n$$\n\n[r] : javascript:alert(1)\n\n$$\n$$'],
  ])('a display equation: %#', (tex, markdown) => {
    const blocks = [b({ type: 'math', content: [{ text: tex }] })];
    const written = toMarkdown(normalizeDocument({ blocks }));

    expect(written).toBe(markdown);
    // The second finding's read-back made an image block of the beacon.
    expect(blocksFromMarkdown(written).map((block) => block.type)).not.toContain('image');
  });

  test('only a `]` a `(` or a `:` follows is written with a space', () => {
    // `[a][r]` is a link only through a definition, and the writer writes
    // none; `] (` already has its space; `]` at the end has nothing after it.
    const tex = 'f[0,1] + [a][r] + [b] (c) + x_{[i]} + \\left]0,1\\right]';

    expect(toMarkdown(normalizeDocument({ blocks: [b({ content: [m(tex)] })] }))).toBe(`$${tex}$`);
    expect(
      toMarkdown(normalizeDocument({ blocks: [b({ content: [m('[0,1](x) + [a,b]:=c')] })] })),
    ).toBe('$[0,1] (x) + [a,b] :=c$');
  });

  /**
   * What the reader makes of a `](` in TeX. The writer no longer writes one,
   * so these left the round-trip corpus, and are held here from the Markdown
   * itself: a link opener inside TeX is the TeX's, and a picture's spelling
   * there is no picture.
   */
  test.each([
    ['$x \\in ]0,1]($', [m('x \\in ]0,1](')]],
    ['(see $[0,1](x$)', [{ text: '(see ' }, m('[0,1](x'), { text: ')' }]],
    ['$[a](b$)', [m('[a](b'), { text: ')' }]],
    ['x!$![b](c)$', [{ text: 'x!' }, m('![b](c)')]],
    ['$![b](c)$ and $[0,1)$', [m('![b](c)'), { text: ' and ' }, m('[0,1)')]],
  ])('foreign Markdown %j keeps its `](` as TeX', (markdown, content) => {
    expect(blocksFromMarkdown(markdown)).toMatchObject([{ type: 'paragraph', content }]);
  });
});

describe("no control character in an inline formula's TeX (OUT-2)", () => {
  const editors: NEditor[] = [];

  afterEach(() => {
    while (editors.length > 0) {
      editors.pop()?.destroy();
    }

    document.body.replaceChildren();
  });

  // The finding's stored document.
  const stored = (): Block[] => [
    b({
      id: 'p',
      content: [
        { text: 'a\u0000\u0001\u007f\u0085b' },
        m('x<\u0000script>\u0001\u007f\u0085\r\n y'),
      ],
    }),
  ];
  const clean = [{ text: 'ab' }, m('x<script>  y')];

  test('a stored document, through normalizeDocument', () => {
    const doc = normalizeDocument({ blocks: stored() });

    expect(doc.blocks[0]!.content).toEqual(clean);
    expect(toMarkdown(doc)).toBe('ab$x< script>  y$');
  });

  test('validateDocument answers with the same document', () => {
    const result = validateDocument({ blocks: stored() });

    expect(result.ok && result.doc.blocks[0]!.content).toEqual(clean);
  });

  test('a pasted data-neditor-math', () => {
    const blocks = blocksFromHtml(
      document,
      '<p>a <span data-neditor-math="x<&#1;script>alert(1)</script>">$x$</span> b</p>',
    );

    expect(blocks[0]!.content).toEqual([
      { text: 'a ' },
      m('x<script>alert(1)</script>'),
      { text: ' b' },
    ]);
    expect(toMarkdown({ blocks })).toBe('a $x< script>alert(1)< /script>$ b');
  });

  test("the editor's own clipboard type", () => {
    const host = document.createElement('div');
    document.body.append(host);
    const editor = createEditor({
      element: host,
      doc: { blocks: [b({ id: 'dst', content: [{ text: 'x' }] })] },
    });
    editors.push(editor);

    const data = new DataTransfer();
    data.setData('text/html', '<b>innocent</b>');
    data.setData(
      'application/x-neditor',
      JSON.stringify({
        blocks: [
          { type: 'paragraph', depth: 0, content: [m('a<\u0000b\u0007>\u009f'), { text: 'c' }] },
        ],
      }),
    );
    editor.focusRange('dst', 1, 1);
    host
      .querySelector('.neditor-block__content')!
      .dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );

    expect(editor.getDocument().blocks.map((block) => block.content)).toEqual([
      [{ text: 'x' }, m('a<b>'), { text: 'c' }],
    ]);
  });

  test('richMath, where a vertical tab and a form feed are the space a line break is', () => {
    expect(richMath('a\u0000b\u000bc\u000c\u000cd\re\r\nf\tg\u001b')).toEqual([m('ab c d e f\tg')]);
    // Nothing but control characters is no formula at all.
    expect(richMath('\u0000\u0001\u007f')).toEqual([]);
  });

  // A pin, not a fix: a display equation's TeX is literal text like a code
  // block's and was already cleaned as any run's text is.
  test('pinned: a display equation was clean already', () => {
    const doc = normalizeDocument({
      blocks: [
        b({ type: 'math', content: [{ text: 'x<\u0000script>\u0001\u007f\u0085\r\ny\u000bz' }] }),
      ],
    });

    expect(doc.blocks[0]!.content).toEqual([{ text: 'x<script>\ny\nz' }]);
    expect(toMarkdown(doc)).toBe('$$\nx< script>\ny\nz\n$$');
  });

  test('the writer holds its TeX rule on a document that was never normalized', () => {
    const blocks = [
      b({ content: [m('x<\u0001script>]\u0000(y)')] }),
      b({ type: 'math', content: [{ text: '<\u0001img>]\u0002: x' }] }),
    ];

    expect(toMarkdown({ blocks })).toBe('$x< script>] (y)$\n\n$$\n< img>] : x\n$$');
  });
});

describe('a long run is read once (DOS-2, DOS-3)', () => {
  const picture = '![i](https://a.test/i.png)';

  // The finding's generators: a paragraph with a picture and a long run of
  // spaces, or tabs, inside the text before it.
  test.each([
    ['spaces', (n: number) => `a${' '.repeat(n)}b ${picture}`],
    ['tabs', (n: number) => `${picture} a${'\t'.repeat(n)}b ${picture}`],
    ['spaces, in a list item', (n: number) => `- a${' '.repeat(n)}b ${picture}`],
  ])('a paragraph cut at a picture, a run of %s before it, reads in linear time', (_name, line) => {
    // Sized so the old pattern's small call lasts tens of milliseconds: a
    // shorter one, slowed for a moment by the tests before it, read as linear.
    expect(growth((n) => blocksFromMarkdown(line(n)), 6000)).toBeLessThan(LINEAR);
  });

  test('the text beside a picture is trimmed as it was', () => {
    expect(blocksFromMarkdown(`a \t b \t ${picture} \t c\\\n \t ${picture}\t d \t`)).toMatchObject([
      { type: 'paragraph', content: [{ text: 'a \t b' }] },
      { type: 'image' },
      { type: 'paragraph', content: [{ text: 'c' }] },
      { type: 'image' },
      { type: 'paragraph', content: [{ text: 'd' }] },
    ]);
    expect(blocksFromMarkdown(`- a \t ${picture} \t b \t`)).toMatchObject([
      { type: 'bulleted_list', content: [{ text: 'a \t b' }] },
      { type: 'image', depth: 1 },
    ]);
  });

  /**
   * A line that opens with a long backtick or tilde run and holds one more
   * later is no fence, and its run is read by the inline rules, linearly but
   * at a price that hides the fence pattern's square in a ratio of two sizes
   * (the old pattern read 70x where the limit is 90). So the line is timed
   * against the same run with a letter before it, which is the inline rules'
   * work alone: the old pattern took five times that at this size.
   */
  test.each([
    ['backticks', (n: number) => `${'`'.repeat(n)} x \``],
    ['tildes', (n: number) => `${'~'.repeat(n)}x~`],
  ])('a line opening with a long run of %s costs what the run costs', (_name, line) => {
    const size = 80_000;

    expect(
      ratioOf(
        () => () => blocksFromMarkdown(line(size)),
        () => () => blocksFromMarkdown(`x${line(size)}`),
        2.5,
      ),
    ).toBeLessThan(2.5);
  });

  // The forms the old pattern's comments name, and the ones beside them.
  test.each([
    ['```\ncode\n```', ['code']],
    ['````\n```\n````', ['code']],
    ['```js\ncode\n```', ['code']],
    ['``` js title\ncode\n```', ['code']],
    ['~~~\ncode\n~~~', ['code']],
    ['~~~ts\ncode\n~~~~', ['code']],
    ['~~~ a ` b\ncode\n~~~', ['code']],
    ['```npm install```\nnext', ['paragraph', 'paragraph']],
    ['``` a ` b\nnext', ['paragraph', 'paragraph']],
    ['~~~a~~~\nnext', ['paragraph', 'paragraph']],
    ['~~~ a ~ b\nnext', ['paragraph', 'paragraph']],
    ['``\nnext', ['paragraph', 'paragraph']],
    ['x ```\nnext', ['paragraph', 'paragraph']],
    // The info string is the fence's own line: a backtick on a later line of
    // a soft-broken paragraph is not in it.
    ['- a\n  ```\n  `x`\n  ```', ['bulleted_list', 'code']],
  ])('%j opens a fence, or not, as it did', (markdown, types) => {
    expect(blocksFromMarkdown(markdown).map((block) => block.type)).toEqual(types);
  });
});

describe('a formula holding entities (a pin of the decision, not a fix)', () => {
  // A Markdown renderer decodes an entity to text, never to a tag, and this
  // reader takes TeX from the source between the dollars, where it decodes
  // nothing: so entities in TeX go out as they are and come back as they were.
  test.each([
    '&lt;img src=x onerror=alert(1)&gt;',
    '&#60;b&#62; &amp; &#x3c;i&#x3e;',
    '&#32;x&#32;',
  ])('%j comes back from Markdown as it went', (tex) => {
    for (const blocks of [
      [b({ content: [m(tex)] })],
      [b({ content: [{ text: 'a ' }, m(tex), { text: ' b' }] })],
      [b({ type: 'math', content: [{ text: tex }] })],
    ]) {
      const before = normalizeDocument({ blocks }).blocks;
      const after = normalizeDocument({
        blocks: blocksFromMarkdown(toMarkdown({ blocks: before })),
      });

      expect(after.blocks.map((block) => block.content)).toEqual(
        before.map((block) => block.content),
      );
    }
  });
});

describe("the text's own U+FDD6 is not a picture's mark", () => {
  const src = 'https://a.test/x.png';

  // The finding's literal input: the picture stayed text.
  test('a line holding U+FDD6 and a picture', () => {
    expect(blocksFromMarkdown(`a ﷖ b ![p](${src})`)).toMatchObject([
      { type: 'paragraph', content: [{ text: 'a ﷖ b' }] },
      { type: 'image', src, alt: 'p' },
    ]);
  });

  test('written as a reference, in a label, an alt text, a formula and an address', () => {
    // At a block's start a numeric reference is decoded, to the same character.
    expect(blocksFromMarkdown(`&#xFDD6; ![p](${src})`)).toMatchObject([
      { type: 'paragraph', content: [{ text: '﷖' }] },
      { type: 'image', src, alt: 'p' },
    ]);
    // The mark the reader puts before it is the text's own too.
    expect(
      blocksFromMarkdown(`# t ﷓﷖ ![![in﷓](${src}) $x﷖$ ﷖](${src}) *﷖* [﷖](/p﷖)`),
    ).toMatchObject([
      {
        type: 'heading1',
        content: [
          { text: 't ﷓﷖ ' },
          { text: '﷖', marks: ['italic'] },
          { text: ' ' },
          { text: '﷖', link: '/p﷖' },
        ],
      },
      { type: 'image', src, alt: 'in﷓ $x﷖$ ﷖' },
    ]);
  });

  /**
   * Generated: a line with pictures in it reads the same whether its text
   * holds U+FDD6 and U+FDD3 or two other noncharacters in their place, which
   * the reader has no use for. Seeded, so a failure names its line.
   */
  test('a line reads as it does with any other noncharacter in their place', () => {
    let seed = 20261206;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const OWN = ['﷖', '﷓', '﷓﷖', '﷖﷖', '&#xFDD6;'];
    const own = (): string => pick(OWN);
    const PARTS: ReadonlyArray<() => string> = [
      () => `![p${own()}](${src})`,
      () => `![](${src})`,
      () => `![${own()}](/i${own()}.png)`,
      () => `[l${own()}](https://a.test/${own()})`,
      () => `[![b](${src})](https://a.test/)`,
      () => `[${own()}](/q)`,
      () => `*${own()}*`,
      () => `**a${own()}**`,
      () => `\`c${own()}\``,
      () => `$x${own()}$`,
      () => `~~${own()}b~~`,
      () => own(),
      () => `a${own()}b`,
      () => 'word',
      () => '!',
      () => '![',
      () => '](',
    ];
    const STAND_INS: ReadonlyArray<readonly [string, string]> = [
      ['﷖', '﷘'],
      ['﷓', '﷙'],
      ['&#xFDD6;', '&#xFDD8;'],
      // As a URL the sanitizer has spelled out.
      ['%EF%B7%96', '%EF%B7%98'],
      ['%EF%B7%93', '%EF%B7%99'],
    ];
    const swap = (text: string, back: boolean): string =>
      STAND_INS.reduce(
        (out, [mark, standIn]) =>
          back ? out.replaceAll(standIn, mark) : out.replaceAll(mark, standIn),
        text,
      );
    const view = (blocks: readonly Block[], back: boolean): unknown =>
      JSON.parse(
        (back ? swap : (text: string) => text)(
          JSON.stringify(
            blocks.map(({ type, depth, content, src: source, alt }) => ({
              type,
              depth,
              content,
              src: source,
              alt,
            })),
          ),
          true,
        ),
      );
    const failed: string[] = [];
    let withPictures = 0;

    for (let at = 0; at < 4000; at += 1) {
      const parts: string[] = [];

      for (let count = 2 + Math.floor(random() * 5); count > 0; count -= 1) {
        parts.push(pick(PARTS)());
      }

      const line = pick(['', '# ', '- ', '> ']) + parts.join(pick([' ', '', ' ']));
      const read = blocksFromMarkdown(line);
      const expected = blocksFromMarkdown(swap(line, false));

      withPictures += read.some((block) => block.type === 'image') ? 1 : 0;

      if (JSON.stringify(view(read, false)) !== JSON.stringify(view(expected, true))) {
        failed.push(JSON.stringify(line));
      }
    }

    expect(failed.slice(0, 5)).toEqual([]);
    // And the lines are of the kind the finding is about.
    expect(withPictures).toBeGreaterThan(2000);
  });
});

describe('a depth is clamped before the writer reads it', () => {
  const text = (value: string): TextRun[] => [{ text: value }];

  test('a block at depth 1,000,000,000, never normalized', () => {
    expect(toMarkdown({ blocks: [b({ depth: 1_000_000_000, content: text('x') })] })).toBe('x');
  });

  test('what the HTML reader hands back for a declared depth', () => {
    // The paste path's own order: the reader's blocks are written before
    // anything has normalized them.
    const blocks = blocksFromHtml(
      document,
      '<p data-neditor-depth="260000000">x</p><p data-neditor-depth="1000000000">y</p>',
    );

    expect(toMarkdown({ blocks })).toBe('x\n\n  y');
  });

  test.each<[string, unknown[]]>([
    ['past the ceiling', [0, 1_000_000_000, 500_000_000, 2_000_000_000]],
    ['a jump', [0, 5, 5, 2, 9]],
    ['a first block that is not at the root', [3, 4, 3, 0]],
    ['no whole numbers', [Number.NaN, -1, 2.5, '3', undefined, 1.5]],
    ['a chain deeper than the ceiling', Array.from({ length: 40 }, (_unused, at) => at)],
  ])('depths that are %s are written as the normalized document is', (_name, depths) => {
    for (const type of ['paragraph', 'numbered_list', 'bulleted_list'] as const) {
      const blocks = depths.map((depth, at) =>
        b({ type, depth: depth as number, content: text(`t${at}`) }),
      );

      expect(toMarkdown({ blocks })).toBe(toMarkdown(normalizeDocument({ blocks })));
    }
  });

  test('a numbered item at each of n depths is written in linear time', () => {
    const items = (count: number): Block[] =>
      Array.from({ length: count }, (_unused, at) =>
        b({ type: 'numbered_list', depth: at + 1, content: text('i') }),
      );

    expect(
      growthOf((n) => {
        const blocks = items(n);

        return () => toMarkdown({ blocks });
      }, 400),
    ).toBeLessThan(LINEAR);
  });
});
