import { describe, expect, test } from 'vitest';

import type { Block, RichText } from './model.ts';
import {
  DEFAULT_CALLOUT_ICON,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  blockText,
  blocksFromMarkdown,
  createBlock,
  normalizeDocument,
  normalizeTableRows,
  richDelete,
  richFromPlainText,
  richInsert,
  richSetLink,
  richSetMark,
  richSlice,
  richSplit,
  richToPlainText,
  richToSourceText,
  richToggleMark,
  tableDeleteColumn,
  tableDeleteRow,
  toMarkdown,
} from './model.ts';
import { normalizeCalloutIcon } from './model/document.ts';
import * as richOps from './model/rich-text.ts';
import { splitTableRows } from './model/table.ts';
import { LINEAR, growthOf } from './test-timing.ts';

/**
 * Regression tests for the 29 Nov whole-product audit: the Markdown reader
 * and the pure model. Everything here is decided in DOM-free code, so it runs
 * in Node against the `./model` entry.
 */

const shape = (blocks: readonly Block[]) =>
  blocks.map((block) => [block.type, richToPlainText(block.content)]);
const text = (cell: RichText | undefined) => richToPlainText(cell ?? []);
const reread = (blocks: Block[]) => blocksFromMarkdown(toMarkdown({ blocks }));

describe('MD-3: a heading of four to six levels is read at its own level', () => {
  test.each([
    ['####', 'heading4'],
    ['#####', 'heading5'],
    ['######', 'heading6'],
  ])('%s', (hashes, type) => {
    expect(shape(blocksFromMarkdown(`${hashes} Deep heading\n\nBody`))).toEqual([
      [type, 'Deep heading'],
      ['paragraph', 'Body'],
    ]);
    expect(shape(blocksFromMarkdown(hashes))).toEqual([[type, '']]);
  });

  test('seven hashes, and hashes with no space after them, are text', () => {
    expect(shape(blocksFromMarkdown('####### seven'))).toEqual([['paragraph', '####### seven']]);
    expect(shape(blocksFromMarkdown('####four'))).toEqual([['paragraph', '####four']]);
  });

  test('a paragraph that starts with four hashes is written so that it stays one', () => {
    for (const content of ['#### not a heading', '####', '###### six', '#### a ##']) {
      const blocks = [createBlock('paragraph', content)];

      expect(toMarkdown({ blocks }).startsWith('\\#')).toBe(true);
      expect(shape(reread(blocks))).toEqual([['paragraph', content]]);
    }
  });
});

describe('MD-4: an ATX closing sequence is not heading text', () => {
  test.each([
    ['## Title ##', 'heading2', 'Title'],
    ['# Title #', 'heading1', 'Title'],
    ['### Title ##########', 'heading3', 'Title'],
    ['##### five ##', 'heading5', 'five'],
    ['# Title \t##', 'heading1', 'Title'],
    ['## ##', 'heading2', ''],
    ['# #', 'heading1', ''],
    // No space before it, or an escape: the hashes are the heading's own.
    ['# Title#', 'heading1', 'Title#'],
    ['# C#', 'heading1', 'C#'],
    ['# Title \\#', 'heading1', 'Title #'],
    ['### foo \\###', 'heading3', 'foo ###'],
    ['## foo #\\##', 'heading2', 'foo ###'],
    ['# Title ## more', 'heading1', 'Title ## more'],
  ])('%s', (line, type, content) => {
    expect(shape(blocksFromMarkdown(line))).toEqual([[type, content]]);
  });

  test('a setext heading has no closing sequence', () => {
    expect(shape(blocksFromMarkdown('Title ##\n==='))).toEqual([['heading1', 'Title ##']]);
  });

  test("a heading whose own text ends in hashes keeps them through the writer's escape", () => {
    for (const content of [
      'Title ##',
      'Title #',
      '##',
      '#',
      'a\t###',
      'C#',
      'Title \\#',
      'a # b #',
    ]) {
      for (const type of ['heading1', 'heading2', 'heading3'] as const) {
        expect(shape(reread([createBlock(type, content)])), `${type} ${content}`).toEqual([
          [type, content],
        ]);
      }
    }
  });

  test('a long heading of spaces and hashes is read in linear work', () => {
    const line = (pairs: number): string => `# ${' #a'.repeat(pairs)} ##`;

    expect(blockText(blocksFromMarkdown(line(3))[0]!).endsWith(' #a')).toBe(true);
    expect(
      growthOf((pairs) => {
        const text = line(pairs);

        return () => blocksFromMarkdown(text);
      }, 2_000),
    ).toBeLessThan(LINEAR);
  });
});

describe('MD-5: an image alone on a line unescapes its destination as one in a line does', () => {
  test.each([
    'https://a.test/x\\@y.png',
    'https://a.test/x\\;y\\:z.png',
    'https://a.test/x\\_y\\\\z.png',
    'https://a.test/x\\%20y.png',
  ])('%s', (destination) => {
    const alone = blocksFromMarkdown(`![a](${destination})`);
    const inLine = blocksFromMarkdown(`text ![a](${destination})`);
    const picture = inLine.find((block) => block.type === 'image');

    expect(alone.map((block) => block.type)).toEqual(['image']);
    expect(picture).toBeDefined();
    expect(alone[0]?.src).toBe(picture?.src);
  });

  test('the literal case of the finding', () => {
    expect(blocksFromMarkdown('![a](https://a.test/x\\@y.png)')[0]?.src).toBe(
      'https://a.test/x@y.png',
    );
  });

  test('a source holding a backslash still round-trips', () => {
    for (const src of ['https://a.test/x?q=a\\@b', 'https://a.test/x?q=a\\\\b\\_c']) {
      const image = { ...createBlock('image'), src, alt: 'a' };
      const stored = normalizeDocument({ blocks: [image] }).blocks;

      expect(reread(stored)[0]?.src).toBe(stored[0]?.src);
    }
  });
});

describe('MODEL-1: a table past the row cap loses no pasted row', () => {
  const rows = (count: number, columns = 2): string[][] =>
    Array.from({ length: count }, (_, row) =>
      Array.from({ length: columns }, (_, column) => `r${row}c${column}`),
    );

  test('both entries export the caps the code enforces', () => {
    expect([MAX_TABLE_ROWS, MAX_TABLE_COLUMNS]).toEqual([1000, 64]);
    expect(normalizeTableRows(rows(1001, 65))).toHaveLength(MAX_TABLE_ROWS);
    expect(normalizeTableRows(rows(1001, 65))[0]).toHaveLength(MAX_TABLE_COLUMNS);
  });

  test('splitTableRows keeps every row, in order, in grids of at most the cap', () => {
    const tables = splitTableRows(rows(2500, 3));

    expect(tables.map((table) => table.length)).toEqual([1000, 1000, 500]);
    expect(tables.flat().map((row) => text(row[0]))).toEqual(rows(2500, 3).map((row) => row[0]));
    // No header made up for the later grids, and no row in two of them.
    expect(text(tables[1]?.[0]?.[0])).toBe('r1000c0');
    expect(text(tables[2]?.[0]?.[2])).toBe('r2000c2');
  });

  test('every grid is squared off to one width, and columns past the cap are cut', () => {
    const ragged = [...rows(1000, 2), ...rows(5, 1), ['a', 'b', 'c']];
    const tables = splitTableRows(ragged);

    expect(tables.map((table) => [table.length, table[0]?.length])).toEqual([
      [1000, 3],
      [6, 3],
    ]);
    expect(tables.every((table) => table.every((row) => row.length === 3))).toBe(true);
    expect(splitTableRows(rows(2, 80))[0]?.[0]).toHaveLength(MAX_TABLE_COLUMNS);
  });

  test('a grid within the cap is one table, and nothing grid-shaped is an empty one', () => {
    expect(splitTableRows(rows(1000))).toHaveLength(1);
    expect(splitTableRows(rows(3))).toEqual([normalizeTableRows(rows(3))]);
    expect(splitTableRows(undefined)).toEqual([normalizeTableRows(undefined)]);
    expect(splitTableRows([])).toEqual([normalizeTableRows([])]);
  });

  // The finding's literal input: a header, its delimiter row and 1,200 rows.
  test('a Markdown table of 1,201 rows is read as two table blocks', () => {
    const lines = ['| a | b |', '| --- | --- |'];

    for (let row = 0; row < 1200; row += 1) {
      lines.push(`| r${row}a | r${row}b |`);
    }

    const blocks = blocksFromMarkdown(`before\n\n${lines.join('\n')}\n\nafter`);

    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'table', 'table', 'paragraph']);
    expect(blocks.map((block) => block.rows?.length ?? 0)).toEqual([0, 1000, 201, 0]);
    expect(text(blocks[1]?.rows?.[0]?.[0])).toBe('a');
    expect(text(blocks[1]?.rows?.at(-1)?.[1])).toBe('r998b');
    expect(text(blocks[2]?.rows?.[0]?.[0])).toBe('r999a');
    expect(text(blocks[2]?.rows?.at(-1)?.[1])).toBe('r1199b');
    expect(blocks[1]?.depth).toBe(blocks[2]?.depth);
  });

  test('a stored table is still one block, cut at the caps', () => {
    const stored = normalizeDocument({
      blocks: [{ id: 't', type: 'table', depth: 0, content: [], rows: rows(1001, 65) as never }],
    }).blocks;

    expect(stored).toHaveLength(1);
    expect([stored[0]?.rows?.length, stored[0]?.rows?.[0]?.length]).toEqual([1000, 64]);
  });
});

describe('MODEL-2: a stored table keeps no content it cannot draw', () => {
  test('content beside rows is dropped by normalizeDocument', () => {
    const [table] = normalizeDocument({
      blocks: [
        {
          id: 't',
          type: 'table',
          depth: 0,
          content: [{ text: 'hidden' }],
          rows: [[[{ text: 'a' }]]],
        },
      ],
    }).blocks;

    expect(table?.content).toEqual([]);
    expect(text(table?.rows?.[0]?.[0])).toBe('a');
  });

  test('a legacy `text` on a table is dropped the same way', () => {
    const stored = { id: 't', type: 'table', depth: 0, text: 'hidden' } as unknown as Block;

    expect(normalizeDocument({ blocks: [stored] }).blocks[0]?.content).toEqual([]);
  });
});

describe('MODEL-3: deleting a row or column that is not there changes nothing', () => {
  const cell = (value: string): RichText => richFromPlainText(value);
  const oneRow = [[cell('a'), cell('b'), cell('c')]];
  const oneColumn = [[cell('a')], [cell('b')], [cell('c')]];
  const grid = [
    [cell('a'), cell('b')],
    [cell('c'), cell('d')],
  ];

  test.each([7, -1, 1, NaN, 0.5, Infinity])('row %s of a one-row table', (at) => {
    expect(tableDeleteRow(oneRow, at)).toEqual(oneRow);
  });

  test.each([7, -1, 1, NaN, 0.5, Infinity])('column %s of a one-column table', (at) => {
    expect(tableDeleteColumn(oneColumn, at)).toEqual(oneColumn);
  });

  test('and of a larger grid, where a real index still deletes', () => {
    expect(tableDeleteRow(grid, 2)).toEqual(grid);
    expect(tableDeleteColumn(grid, 2)).toEqual(grid);
    expect(tableDeleteRow(grid, 1)).toEqual([grid[0]]);
    expect(tableDeleteColumn(grid, 0)).toEqual([[cell('b')], [cell('d')]]);
  });

  test('the last row and the last column are still emptied, not removed', () => {
    expect(tableDeleteRow(oneRow, 0)).toEqual([[[], [], []]]);
    expect(tableDeleteColumn(oneColumn, 0)).toEqual([[[]], [[]], [[]]]);
  });
});

describe('MODEL-4: an offset that is no number loses no text', () => {
  const content = richFromPlainText('abcdef');
  const x = richFromPlainText('X');
  const missing = undefined as unknown as number;

  test('richInsert', () => {
    expect(richToPlainText(richInsert(content, missing, x))).toBe('Xabcdef');
    expect(richToPlainText(richInsert(content, NaN, x))).toBe('Xabcdef');
  });

  test('richSetMark keeps every character', () => {
    expect(richSetMark(content, NaN, 3, 'bold', true)).toEqual([
      { text: 'abc', marks: ['bold'] },
      { text: 'def' },
    ]);
    expect(richToPlainText(richSetMark(content, 0, NaN, 'bold', true))).toBe('abcdef');
  });

  test('richSetLink, richDelete, richSlice and richSplit', () => {
    expect(richToPlainText(richSetLink(content, NaN, 3, 'https://a.test/'))).toBe('abcdef');
    expect(richToPlainText(richDelete(content, NaN, NaN))).toBe('abcdef');
    expect(richToPlainText(richSlice(content, NaN, 2))).toBe('ab');
    expect(richSplit(content, NaN).map(richToPlainText)).toEqual(['', 'abcdef']);
  });

  test('richDelete reads an end that is no number as 0, like every other op', () => {
    const long = richFromPlainText('abcdefgh');

    expect(richToPlainText(richDelete(long, NaN, 5))).toBe('fgh');
    expect(richToPlainText(richDelete(long, 5, NaN))).toBe('fgh');
    expect(richToPlainText(richDelete(long, 2, missing))).toBe('cdefgh');
    expect(richToPlainText(richDelete(long, 2.9, 5.2))).toBe('abfgh');
    expect(richToPlainText(richDelete(long, 5, 2))).toBe('abfgh');
  });

  test('an offset past either end is still clamped to it', () => {
    expect(richToPlainText(richInsert(content, Infinity, x))).toBe('abcdefX');
    expect(richToPlainText(richInsert(content, -Infinity, x))).toBe('Xabcdef');
    expect(richToPlainText(richSlice(content, -5, 99))).toBe('abcdef');
  });
});

describe('MODEL-5 and MODEL-6: a callout icon is one character, whichever way it comes in', () => {
  const stored = (icon: unknown) =>
    normalizeDocument({
      blocks: [{ id: 'c', type: 'callout', depth: 0, content: [], icon } as unknown as Block],
    }).blocks[0]?.icon;

  test.each([
    ['x'.repeat(50), 'x'],
    ['x\n\n# Injected', 'x'],
    ['\n⚠️\nnext', '⚠️'],
    ['  \u{1F468}‍\u{1F469}‍\u{1F467} family', '\u{1F468}‍\u{1F469}‍\u{1F467}'],
    ['\u0000\u{1F4A1}', '\u{1F4A1}'],
    // Round 2: what draws nothing before the icon is not the icon.
    ['\u200F\u{1F4A1}', '\u{1F4A1}'],
    ['\u200Ea', 'a'],
    ['\u00ADx', 'x'],
    ['\uFEFF\u2060\u202B \u2067\uFE0F\u{1F4A1} lamp', '\u{1F4A1}'],
    ['\u200D\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
    ['\u200F1\uFE0F\u20E3', '1\uFE0F\u20E3'],
    ['\u200F\u26A0\uFE0F', '\u26A0\uFE0F'],
    ['\u200F\u{1F44D}\u{1F3FD}', '\u{1F44D}\u{1F3FD}'],
    ['\u200F\u{1F1FA}\u{1F1F8}', '\u{1F1FA}\u{1F1F8}'],
    // A mark with no letter under it, or half a character, is no icon.
    ['\u0301a', undefined],
    ['\u0301', undefined],
    ['\u20E3', undefined],
    ['\u200F\u0301\u200D', undefined],
    ['\uD83D', undefined],
    ['\uD83Dabc', undefined],
    ['\uDE00x', undefined],
    // A real character that holds a mark or a selector is one.
    ['e\u0301', 'e\u0301'],
    ['\u2764\uFE0F', '\u2764\uFE0F'],
    ['#\uFE0F\u20E3', '#\uFE0F\u20E3'],
    ['\u0915\u094D\u0937', '\u0915\u094D\u0937'],
    [
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}',
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}',
    ],
    ['\u200F\u200E\u2060\uFEFF', undefined],
    ['\u200F\n\u00AD', undefined],
    ['\u0000', undefined],
    ['\u0007\u009F', undefined],
    [' \t\n', undefined],
    ['', undefined],
    [42, undefined],
  ])('%j', (icon, kept) => {
    expect(normalizeCalloutIcon(icon)).toBe(kept);
    expect(stored(icon)).toBe(kept ?? DEFAULT_CALLOUT_ICON);
  });

  // Where there is no `Intl.Segmenter` the text is not cut to a grapheme, so
  // the first line is all that keeps a line break out of the icon.
  test('without Intl.Segmenter an icon is still its first line alone', () => {
    const intl = Intl as { Segmenter?: typeof Intl.Segmenter };
    const real = intl.Segmenter;

    intl.Segmenter = undefined;

    try {
      expect(normalizeCalloutIcon('x\n\n# Injected')).toBe('x');
      expect(normalizeCalloutIcon('\n\u26A0\uFE0F\nnext')).toBe('\u26A0\uFE0F');
      expect(normalizeCalloutIcon('\u0301\nx')).toBeUndefined();
    } finally {
      intl.Segmenter = real;
    }
  });

  test('a stored icon with a line break no longer changes through Markdown', () => {
    const blocks = normalizeDocument({
      blocks: [
        {
          id: 'c',
          type: 'callout',
          depth: 0,
          content: [{ text: 'body' }],
          icon: 'x\n\n# Injected',
        },
      ],
    }).blocks;
    const back = reread(blocks);

    expect(back.map((block) => [block.type, block.icon, blockText(block)])).toEqual([
      ['callout', 'x', 'body'],
    ]);
  });

  test('the Markdown reader holds a label to the same rule', () => {
    const [callout] = blocksFromMarkdown('> [!NOTE] body');

    expect([callout?.type, callout?.icon, blockText(callout!)]).toEqual(['callout', 'N', 'body']);
    expect(normalizeDocument({ blocks: [callout!] }).blocks[0]?.icon).toBe(callout?.icon);
  });
});

describe('V2M-4: every way an icon comes in skips what draws nothing before it', () => {
  test('the Markdown reader and normalizeDocument agree', () => {
    const [callout] = blocksFromMarkdown('> [!\u200F\u{1F4A1}] body');

    expect([callout?.type, callout?.icon]).toEqual(['callout', '\u{1F4A1}']);
    expect(normalizeDocument({ blocks: [callout!] }).blocks[0]?.icon).toBe('\u{1F4A1}');
    expect(blocksFromMarkdown('> [!\u200F] body')[0]?.icon).toBe(DEFAULT_CALLOUT_ICON);
  });
});

describe('V2M-2: no mark or link op changes the text', () => {
  const content = richFromPlainText('abcdefgh');
  const missing = undefined as unknown as number;

  test('the literal case: an end that is no number', () => {
    expect(richSetMark(content, 2, NaN, 'bold', true)).toEqual(content);
    expect(richSetMark(content, 2, missing, 'bold', true)).toEqual(content);
    expect(richToggleMark(content, 2, NaN, 'italic')).toEqual(content);
    expect(richSetLink(content, 2, NaN, 'https://a.test/')).toEqual(content);
  });

  test('a reversed or empty range is a no-op, and a fractional one is whole', () => {
    expect(richSetMark(content, 5, 2, 'bold', true)).toEqual(content);
    expect(richSetLink(content, 3, 3, 'https://a.test/')).toEqual(content);
    expect(richSetMark(content, 1.5, 3.7, 'bold', true)).toEqual([
      { text: 'a' },
      { text: 'bc', marks: ['bold'] },
      { text: 'defgh' },
    ]);
  });

  // Offsets a careless caller passes, against content with marks, links,
  // formulas and astral characters. Seeded, so a failure names its case.
  test('property: text is changed only by insert and delete, and only by what they were given', () => {
    let seed = 20261129;
    const random = (below: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;

      return seed % below;
    };
    const pieces = ['a', 'bc', ' ', '\n', '\u{1F600}', 'e\u0301', '\u5B57', 'xyz'];
    const makeContent = (): RichText => {
      const runs: RichText = [];

      for (let at = random(6); at >= 0; at -= 1) {
        if (random(6) === 0) {
          runs.push({ text: '\uFFFC', math: 'x^2' });
          continue;
        }

        const run: RichText[number] = {
          text: pieces[random(pieces.length)]!.repeat(1 + random(3)),
        };

        if (random(3) === 0) {
          run.marks = [random(2) === 0 ? 'bold' : 'code'];
        }

        if (random(4) === 0) {
          run.link = 'https://a.test/';
        }

        runs.push(run);
      }

      return normalizeDocument({
        blocks: [{ id: 'p', type: 'paragraph', depth: 0, content: runs }],
      }).blocks[0]!.content;
    };
    const offset = (total: number): number => {
      const kind = random(12);

      return kind === 0
        ? NaN
        : kind === 1
          ? missing
          : kind === 2
            ? -1 - random(5)
            : kind === 3
              ? Infinity
              : kind === 4
                ? -Infinity
                : kind === 5
                  ? random(total + 2) + 0.5
                  : kind === 6
                    ? total + 1 + random(5)
                    : random(total + 1);
    };
    /** Where an offset is read, as the ops document it: clamped, a non-number as 0. */
    const read = (value: number, total: number): number =>
      typeof value !== 'number' || Number.isNaN(value)
        ? 0
        : Math.trunc(Math.max(0, Math.min(value, total)));

    const wrong: string[] = [];

    for (let round = 0; round < 20_000; round += 1) {
      const before = makeContent();
      const source = richToSourceText(before);
      const plain = richToPlainText(before);
      const total = plain.length;
      const [start, end] = [offset(total), offset(total)];
      const where = `round ${round}: ${JSON.stringify(before)} ${String(start)}..${String(end)}`;
      const formatted = [
        richSetMark(before, start, end, 'bold', true),
        richSetMark(before, start, end, 'code', false),
        richToggleMark(before, start, end, 'italic'),
        richSetLink(before, start, end, 'https://b.test/'),
        richSetLink(before, start, end, null),
        richSetLink(before, start, end, 'example.com'),
      ];

      if (formatted.some((after) => richToSourceText(after) !== source)) {
        wrong.push(`${where}: a mark or link op changed the text`);
      }

      const at = read(start, total);
      const inserted = richToPlainText(richInsert(before, start, richFromPlainText('INS')));

      if (inserted !== `${plain.slice(0, at)}INS${plain.slice(at)}`) {
        wrong.push(`${where}: insert gave ${JSON.stringify(inserted)}`);
      }

      // Exactly the range between the two offsets as read, whichever is first.
      const from = Math.min(read(start, total), read(end, total));
      const to = Math.max(read(start, total), read(end, total));
      const deleted = richToPlainText(richDelete(before, start, end));

      if (deleted !== plain.slice(0, from) + plain.slice(to)) {
        wrong.push(`${where}: delete gave ${JSON.stringify(deleted)}`);
      }
    }

    expect(wrong.slice(0, 5)).toEqual([]);
  });
});

describe('every exported rich* op reads an offset the same way', () => {
  const missing = undefined as unknown as number;
  const insert = richFromPlainText('INS');

  /** Every op that takes an offset, called with one or two. */
  const WITH_OFFSETS: Record<string, (content: RichText, a: number, b: number) => unknown> = {
    richSlice: (content, a, b) => richOps.richSlice(content, a, b),
    richSplit: (content, a) => richOps.richSplit(content, a),
    richInsert: (content, a) => richOps.richInsert(content, a, insert),
    richDelete: (content, a, b) => richOps.richDelete(content, a, b),
    richSetMark: (content, a, b) => richOps.richSetMark(content, a, b, 'italic', true),
    richToggleMark: (content, a, b) => richOps.richToggleMark(content, a, b, 'bold'),
    richSetLink: (content, a, b) => richOps.richSetLink(content, a, b, 'https://b.test/'),
    richActiveMarks: (content, a, b) => richOps.richActiveMarks(content, a, b),
    richActiveLink: (content, a, b) => richOps.richActiveLink(content, a, b),
    richMarksAt: (content, a) => richOps.richMarksAt(content, a),
    richLinkAt: (content, a) => richOps.richLinkAt(content, a),
  };
  /** And every op that takes none. */
  const WITHOUT_OFFSETS = [
    'richConcat',
    'richEquals',
    'richFromPlainText',
    'richLength',
    'richMath',
    'richToPlainText',
    'richToSourceText',
  ];

  // A new op has to be put in one list or the other, and in the first it is
  // held to the rule below.
  test('each one is listed here', () => {
    const exported = Object.keys(richOps).filter((name) => name.startsWith('rich'));

    expect(exported.sort()).toEqual([...Object.keys(WITH_OFFSETS), ...WITHOUT_OFFSETS].sort());
  });

  const content: RichText = [
    { text: 'ab', marks: ['bold'], link: 'https://a.test/' },
    { text: 'cd', marks: ['code'] },
    { text: 'efgh' },
  ];
  const offsets = [NaN, missing, 0.5, 1.5, 2.9, 7.2, 0, 1, 2, 3, 4, 8];
  /** NaN or missing is 0, and a fraction is truncated. */
  const read = (value: number): number =>
    typeof value !== 'number' || Number.isNaN(value) ? 0 : Math.trunc(value);

  test.each(Object.keys(WITH_OFFSETS))('%s', (name) => {
    const call = WITH_OFFSETS[name]!;

    for (const a of offsets) {
      for (const b of offsets) {
        expect(call(content, a, b), `${name}(${String(a)}, ${String(b)})`).toEqual(
          call(content, read(a), read(b)),
        );
      }
    }
  });
});

describe('MODEL-7: an href richSetLink refuses changes nothing', () => {
  const linked = richSetLink(richFromPlainText('see docs here'), 4, 8, 'https://example.test/');

  test.each(['javascript:alert(1)', 'example.com', 'README.md', ''])('%j', (href) => {
    expect(richSetLink(linked, 4, 8, href)).toEqual(linked);
    expect(richSetLink(richFromPlainText('plain'), 0, 5, href)).toEqual([{ text: 'plain' }]);
  });

  test('null still clears, and a destination with a scheme still sets', () => {
    expect(richSetLink(linked, 4, 8, null)).toEqual([{ text: 'see docs here' }]);
    expect(richSetLink(linked, 4, 8, 'https://other.test/')[1]).toEqual({
      text: 'docs',
      link: 'https://other.test/',
    });
  });
});

describe('MODEL-8: a table cell stored as a string is its text', () => {
  test('normalizeTableRows', () => {
    expect(normalizeTableRows([['a', 'b'], ['c']])).toEqual([
      [[{ text: 'a' }], [{ text: 'b' }]],
      [[{ text: 'c' }], []],
    ]);
  });

  test('normalizeDocument, with the line breaks a string content gets', () => {
    const [table] = normalizeDocument({
      blocks: [
        { id: 't', type: 'table', depth: 0, content: [], rows: [['a\r\nb', 'c\u0000']] as never },
      ],
    }).blocks;

    expect(table?.rows).toEqual([[[{ text: 'a\nb' }], [{ text: 'c' }]]]);
  });
});

describe('MODEL-9: createBlock builds a block as its type holds it', () => {
  test('a divider and a table take no content', () => {
    expect(createBlock('divider', 'text').content).toEqual([]);
    expect(createBlock('table', 'text').content).toEqual([]);
    expect(createBlock('table', [{ text: 'runs' }]).content).toEqual([]);
  });

  test('a code block and an equation take literal text', () => {
    const marked: RichText = [
      { text: 'a', marks: ['bold'] },
      { text: 'b', link: 'https://a.test/' },
      { text: '￼', math: 'x^2' },
    ];

    expect(createBlock('code', marked).content).toEqual([{ text: 'ab$x^2$' }]);
    expect(createBlock('math', marked).content).toEqual([{ text: 'ab x^2' }]);
    expect(createBlock('paragraph', marked).content).toEqual(marked);
  });

  test('text is cleaned as normalizeDocument cleans it', () => {
    expect(createBlock('paragraph', 'a\r\nb\rc\u0000').content).toEqual([{ text: 'a\nb\nc' }]);
    expect(createBlock('code', [{ text: 'a\r\nb' }]).content).toEqual([{ text: 'a\nb' }]);
  });

  test('so a block it builds is one normalizeDocument leaves alone', () => {
    const built = [
      createBlock('divider', 'text'),
      createBlock('code', [{ text: 'a\r\nb', marks: ['bold'] }]),
      createBlock('table', 'text'),
      createBlock('quote', 'q\u000Br', 2),
    ];

    expect(normalizeDocument({ blocks: built }).blocks.map((block) => block.content)).toEqual(
      built.map((block) => block.content),
    );
  });
});
