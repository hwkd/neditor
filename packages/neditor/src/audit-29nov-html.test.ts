// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block } from './index.ts';
import { createEditor } from './index.ts';
import type { NEditor } from './editor.ts';
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } from './model/table.ts';
import { richToPlainText } from './model/rich-text.ts';
import { blocksFromHtml, blocksToHtml } from './view/rich-dom.ts';
import { LINEAR, growthOf, ratioOf } from './test-timing.ts';

/**
 * Defects the 29 November audit found in the HTML clipboard reader and
 * writer. Each test is the finding's own input, and each failed against the
 * unfixed code.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

const read = (html: string, plain?: string): Block[] =>
  blocksFromHtml(document, html, plain === undefined ? {} : { plain });

/** A block as the tests compare it: everything but its id. */
function shape(block: Block): Record<string, unknown> {
  const out: Record<string, unknown> = { type: block.type, depth: block.depth };

  if (block.type === 'table') {
    out.rows = (block.rows ?? []).map((row) => row.map((cell) => richToPlainText(cell)));
  } else {
    out.content = block.content;
  }

  if (block.type === 'todo') {
    out.checked = block.checked === true;
  }

  if (block.type === 'toggle') {
    out.collapsed = block.collapsed === true;
  }

  if (block.type === 'callout') {
    out.icon = block.icon;
  }

  if (block.type === 'image') {
    out.src = block.src;
    out.alt = block.alt;
  }

  return out;
}

const shapes = (blocks: readonly Block[]): Array<Record<string, unknown>> => blocks.map(shape);

const line = (block: Block): string => {
  const state =
    block.type === 'todo'
      ? block.checked
        ? '[x]'
        : '[ ]'
      : block.type === 'toggle'
        ? block.collapsed
          ? '[closed]'
          : '[open]'
        : '';

  return `${block.type}${state}@${block.depth}:${JSON.stringify(richToPlainText(block.content))}`;
};

const lines = (blocks: readonly Block[]): string[] => blocks.map(line);

describe('HTML-3: a pasted table with merged cells keeps each value in its column', () => {
  const rowsOf = (html: string): string[][] => {
    const [table] = read(html);

    expect(table?.type).toBe('table');

    return (table?.rows ?? []).map((row) => row.map((cell) => richToPlainText(cell)));
  };

  test("the finding's table: a rowspan in the header and the body, a colspan in both", () => {
    expect(
      rowsOf(
        '<table><thead><tr><th rowspan="2">Region</th><th colspan="2">Sales</th></tr>' +
          '<tr><th>Q1</th><th>Q2</th></tr></thead>' +
          '<tbody><tr><td rowspan="2">North</td><td>10</td><td>20</td></tr>' +
          '<tr><td>30</td><td>40</td></tr>' +
          '<tr><td>South</td><td colspan="2">n/a</td></tr></tbody></table>',
      ),
    ).toEqual([
      ['Region', 'Sales', ''],
      ['', 'Q1', 'Q2'],
      ['North', '10', '20'],
      ['', '30', '40'],
      ['South', 'n/a', ''],
    ]);
  });

  test('a cell that spans rows and columns holds its place in every row it covers', () => {
    expect(
      rowsOf(
        '<table><tr><td>a</td><td rowspan="2" colspan="2">big</td><td>d</td></tr>' +
          '<tr><td>e</td><td>h</td></tr><tr><td>i</td><td>j</td><td>k</td><td>l</td></tr></table>',
      ),
    ).toEqual([
      ['a', 'big', '', 'd'],
      ['e', '', '', 'h'],
      ['i', 'j', 'k', 'l'],
    ]);
  });

  test('a rowspan that outlives the rows adds none, and one of 0 runs to the last row', () => {
    expect(
      rowsOf('<table><tr><td rowspan="9">a</td><td>b</td></tr><tr><td>c</td></tr></table>'),
    ).toEqual([
      ['a', 'b'],
      ['', 'c'],
    ]);
    expect(
      rowsOf(
        '<table><tr><td rowspan="0">a</td><td>b</td></tr><tr><td>c</td></tr><tr><td>d</td></tr></table>',
      ),
    ).toEqual([
      ['a', 'b'],
      ['', 'c'],
      ['', 'd'],
    ]);
  });

  test('a span that is no positive number is one cell', () => {
    for (const value of ['0', '-3', 'x', '', '1.9']) {
      expect(rowsOf(`<table><tr><td colspan="${value}">a</td><td>b</td></tr></table>`)).toEqual([
        ['a', 'b'],
      ]);
    }
  });

  test('a hostile span costs nothing and makes no column', () => {
    expect(
      rowsOf(
        '<table><tr><td colspan="1000000000" rowspan="1000000000">a</td><td>b</td></tr>' +
          '<tr><td>c</td></tr></table>',
      ),
    ).toEqual([
      ['a', 'b'],
      ['', 'c'],
    ]);

    // Relative, not a budget: the same rows with no span at all.
    const table = (attributes: string): string =>
      `<table>${`<tr><td${attributes}>a</td><td>b</td></tr>`.repeat(200)}</table>`;
    const plain = table('');
    const hostile = table(' colspan="1000000000"');

    expect(read(hostile)[0]?.rows).toEqual(read(plain)[0]?.rows);
    expect(
      ratioOf(
        () => () => read(hostile),
        () => () => read(plain),
        4,
      ),
    ).toBeLessThan(4);
  });

  // V2H-1: a span says how many columns a cell covers, not how many the
  // table has. Every spanned column was made a real, empty one, so "span the
  // whole row" (`colspan="100"`) made a 2-column table 64 wide, and a cell
  // after such a span landed past the last column and was dropped.
  test.each([
    [
      'a title row spanning 100 over two real columns',
      '<table><tr><th colspan="100">Results</th></tr><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>',
      [
        ['Results', ''],
        ['a', 'b'],
        ['c', 'd'],
      ],
    ],
    [
      'a "no results" row spanning 99',
      '<table><tr><td>a</td><td>b</td></tr><tr><td colspan="99">No results found</td></tr></table>',
      [
        ['a', 'b'],
        ['No results found', ''],
      ],
    ],
    [
      'colspan="100%", which HTML reads as 100',
      '<table><tr><td colspan="100%">Title</td></tr><tr><td>a</td><td>b</td></tr></table>',
      [
        ['Title', ''],
        ['a', 'b'],
      ],
    ],
    [
      'a 42-wide empty-state row under a two-column head',
      '<table><thead><tr><th>Name</th><th>Qty</th></tr></thead><tbody><tr><td colspan="42">No results</td></tr></tbody></table>',
      [
        ['Name', 'Qty'],
        ['No results', ''],
      ],
    ],
    [
      "an email's 12-column grid",
      '<table><tr><td colspan="12">Header</td></tr><tr><td colspan="6">Left</td><td colspan="6">Right</td></tr></table>',
      [
        ['Header', ''],
        ['Left', 'Right'],
      ],
    ],
    [
      'a title spanning one column more than there are',
      '<table><tr><th colspan="3">Report</th></tr><tr><td>a</td><td>b</td></tr></table>',
      [
        ['Report', ''],
        ['a', 'b'],
      ],
    ],
    [
      'a cell after an over-wide span keeps its place after it',
      '<table><tr><td colspan="100">T</td><td>after</td></tr><tr><td>a</td><td>b</td></tr></table>',
      [
        ['T', '', 'after'],
        ['a', 'b', ''],
      ],
    ],
    [
      'the same with a span of 70, past what a table holds',
      '<table><tr><td colspan="70">T</td><td>after</td></tr><tr><td>a</td><td>b</td></tr></table>',
      [
        ['T', '', 'after'],
        ['a', 'b', ''],
      ],
    ],
    [
      'a column a cell starts in stays, under a span or beside one',
      '<table><tr><td colspan="2">Wide</td><td>C</td></tr><tr><td>Tall</td><td>b1</td><td>c1</td></tr></table>',
      [
        ['Wide', '', 'C'],
        ['Tall', 'b1', 'c1'],
      ],
    ],
    [
      'a rowspan under an over-wide span still holds its column',
      '<table><tr><td colspan="50">Title</td></tr><tr><td rowspan="2">Tall</td><td>b1</td></tr><tr><td>b2</td></tr></table>',
      [
        ['Title', ''],
        ['Tall', 'b1'],
        ['', 'b2'],
      ],
    ],
    [
      'a span begun in a later row between two from above still covers its column',
      '<table><tr><td rowspan="3">A</td><td>b</td><td rowspan="3">C</td></tr>' +
        '<tr><td rowspan="2">B2</td></tr><tr><td>d</td></tr></table>',
      [
        ['A', 'b', 'C', ''],
        ['', 'B2', '', ''],
        ['', '', '', 'd'],
      ],
    ],
    [
      'every cell spanning two columns is one column',
      '<table><tr><th colspan="2">A</th></tr><tr><td colspan="2">x</td></tr></table>',
      [['A'], ['x']],
    ],
  ])('%s', (_, html, expected) => {
    expect(rowsOf(html)).toEqual(expected);
  });

  // V3H-2: HTML ends a row span at the end of its own row group, and
  // `rowspan="0"` means "to the end of the row group". Carried to the end of
  // the table, a `<th rowspan="0">` in a one-row `<thead>` pushed every body
  // row one column to the right.
  test.each([
    [
      'rowspan="0" in a one-row head covers nothing in the body',
      '<table><thead><tr><th rowspan="0">Name</th><th>Qty</th></tr></thead>' +
        '<tbody><tr><td>Bolt</td><td>4</td></tr><tr><td>Nut</td><td>9</td></tr></tbody></table>',
      [
        ['Name', 'Qty'],
        ['Bolt', '4'],
        ['Nut', '9'],
      ],
    ],
    [
      'rowspan="2" in a one-row head ends with the head',
      '<table><thead><tr><th rowspan="2">Name</th><th>Qty</th></tr></thead>' +
        '<tbody><tr><td>Bolt</td><td>4</td></tr><tr><td>Nut</td><td>9</td></tr></tbody></table>',
      [
        ['Name', 'Qty'],
        ['Bolt', '4'],
        ['Nut', '9'],
      ],
    ],
    [
      'a span ends with its own body, and holds its column inside it',
      '<table><tbody><tr><td rowspan="9">A</td><td>b</td></tr><tr><td>c</td></tr></tbody>' +
        '<tbody><tr><td>x</td><td>y</td></tr></tbody>' +
        '<tfoot><tr><td rowspan="0">F</td><td>g</td></tr><tr><td>h</td></tr></tfoot></table>',
      [
        ['A', 'b'],
        ['', 'c'],
        ['x', 'y'],
        ['F', 'g'],
        ['', 'h'],
      ],
    ],
    [
      "rows directly in the table are a group of their own, up to the next section's",
      '<table><tr><td rowspan="0">A</td><td>b</td></tr><tr><td>c</td></tr>' +
        '<tbody><tr><td>x</td><td>y</td></tr></tbody></table>',
      [
        ['A', 'b'],
        ['', 'c'],
        ['x', 'y'],
      ],
    ],
  ])('%s', (_, html, expected) => {
    expect(rowsOf(html)).toEqual(expected);
  });

  test('a table with no span reads exactly as it did: ragged, wide, and past 64 columns', () => {
    const cells = (count: number, tag = 'td'): string =>
      Array.from({ length: count }, (_, index) => `<${tag}>c${index}</${tag}>`).join('');
    const names = (count: number): string[] =>
      Array.from({ length: count }, (_, index) => `c${index}`);
    const pad = (row: string[], width: number): string[] => [
      ...row,
      ...Array.from({ length: width - row.length }, () => ''),
    ];

    expect(
      rowsOf(
        `<table><tr>${cells(3, 'th')}</tr><tr>${cells(1)}</tr><tr>${cells(5)}</tr><tr></tr></table>`,
      ),
    ).toEqual([pad(names(3), 5), pad(names(1), 5), names(5)]);
    // Columns past the last a table holds are cut, as before.
    expect(rowsOf(`<table><tr>${cells(80)}</tr><tr>${cells(2)}</tr></table>`)).toEqual([
      names(MAX_TABLE_COLUMNS),
      pad(names(2), MAX_TABLE_COLUMNS),
    ]);
  });

  test('spans in a staircase, each row starting a new column: read in linear time', () => {
    // Each row's first cell runs to the last row, so the next row starts one
    // column on: as many columns as rows, of which a table holds 64.
    const table = (count: number): string =>
      `<table>${Array.from(
        { length: count },
        (_, index) =>
          `<tr><td rowspan="${index % 2 === 0 ? 0 : 100000}">s${index}</td><td>v${index}</td></tr>`,
      ).join('')}</table>`;
    const rows = read(table(100))[0]?.rows ?? [];

    expect(rows[0]?.length).toBe(MAX_TABLE_COLUMNS);
    expect(richToPlainText(rows[5]![5]!)).toBe('s5');
    expect(richToPlainText(rows[5]![6]!)).toBe('v5');
    expect(
      growthOf((count) => {
        const html = table(count);

        return () => void read(html);
      }, 500),
    ).toBeLessThan(LINEAR);
  });

  test('more rows than a table holds go on in the next table: every row, in order', () => {
    // MODEL-1: the table was cut at 1,000 rows and the other 200 were in no
    // block. One table block per 1,000 rows, at the same depth, with no
    // header row made up for the later ones.
    const rows = Array.from({ length: 1200 }, (_, index) => [`r${index}`, `v${index}`]);
    const html =
      '<p>before</p><table data-neditor-depth="2">' +
      rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('') +
      '</table><p>after</p>';
    const blocks = read(html);
    const texts = (block: Block | undefined): string[][] =>
      (block?.rows ?? []).map((row) => row.map((cell) => richToPlainText(cell)));

    expect(blocks.map((block) => [block.type, block.depth, block.rows?.length ?? 0])).toEqual([
      ['paragraph', 0, 0],
      ['table', 2, MAX_TABLE_ROWS],
      ['table', 2, 200],
      ['paragraph', 0, 0],
    ]);
    expect([...texts(blocks[1]), ...texts(blocks[2])]).toEqual(rows);
  });

  test('a span that crosses into the next table still holds its column there', () => {
    const row = (index: number): string =>
      index === 998
        ? '<tr><td rowspan="5">span</td><td>v998</td></tr>'
        : index > 998 && index < 1003
          ? `<tr><td>v${index}</td></tr>`
          : `<tr><td>r${index}</td><td>v${index}</td></tr>`;
    const [first, second] = read(
      `<table>${Array.from({ length: 1010 }, (_, index) => row(index)).join('')}</table>`,
    );
    const texts = (block: Block | undefined, from: number, to: number): string[][] =>
      (block?.rows ?? [])
        .slice(from, to)
        .map((cells) => cells.map((cell) => richToPlainText(cell)));

    expect(texts(first, 997, 1000)).toEqual([
      ['r997', 'v997'],
      ['span', 'v998'],
      ['', 'v999'],
    ]);
    expect(texts(second, 0, 4)).toEqual([
      ['', 'v1000'],
      ['', 'v1001'],
      ['', 'v1002'],
      ['r1003', 'v1003'],
    ]);
  });

  test('a rowspan of 0, or of more rows than one table holds, runs as far as the rows do', () => {
    for (const span of ['0', '1150']) {
      const blocks = read(
        `<table><tr><td rowspan="${span}">a</td><td>v0</td></tr>` +
          Array.from({ length: 1199 }, (_, index) => `<tr><td>v${index + 1}</td></tr>`).join('') +
          '</table>',
      );
      const second = (blocks[1]?.rows ?? []).map((cells) =>
        cells.map((cell) => richToPlainText(cell)),
      );

      expect(blocks.map((block) => block.rows?.length)).toEqual([MAX_TABLE_ROWS, 200]);
      // The last row a span of 1,150 covers is row 1,149; a span of 0, every row.
      expect(second[149]).toEqual(['', 'v1149']);
      expect(second[150]).toEqual(span === '0' ? ['', 'v1150'] : ['v1150', '']);
    }
  });

  test('the plain text still decides a cell past the first thousand rows', () => {
    // Firefox's copy: no `white-space` on the cells, each row a line, a tab
    // between its cells. The two spaces a stylesheet preserved are in it.
    const rows = Array.from({ length: 1100 }, (_, index) =>
      index === 1050 ? ['a  b', 'x'] : [`r${index}`, 'x'],
    );
    const blocks = read(
      `<table>${rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`,
      rows.map((cells) => cells.join('\t')).join('\n'),
    );

    expect(blocks.map((block) => block.rows?.length)).toEqual([MAX_TABLE_ROWS, 100]);
    expect(richToPlainText(blocks[1]!.rows![50]![0]!)).toBe('a  b');
    expect(richToPlainText(blocks[1]!.rows![51]![0]!)).toBe('r1051');
  });

  test('a table of nothing but pictures, however long, is still those pictures alone', () => {
    const blocks = read(
      `<table>${'<tr><td><img src="https://a.test/a.png" alt="a"></td></tr>'.repeat(1001)}</table>`,
    );

    expect(blocks).toHaveLength(1001);
    expect(blocks.every((block) => block.type === 'image')).toBe(true);
  });

  test('a colspan past the 1,000 HTML allows is 1,000: the cell after it stands where a browser draws it', () => {
    expect(
      shapes(
        read(
          '<table><tr><td colspan="2000">a</td><td>b</td></tr>' +
            '<tr><td colspan="1000">c</td><td>d</td></tr></table>',
        ),
      ),
    ).toEqual([
      {
        type: 'table',
        depth: 0,
        rows: [
          ['a', 'b'],
          ['c', 'd'],
        ],
      },
    ]);
  });

  test('more rows than a table holds, each spanning far: read in linear time', () => {
    const table = (count: number): string =>
      `<table>${'<tr><td colspan="1000000000" rowspan="1000000000">a</td><td>b</td></tr>'.repeat(count)}</table>`;
    const blocks = read(table(MAX_TABLE_ROWS + 50));

    expect(blocks.map((block) => block.rows?.length)).toEqual([MAX_TABLE_ROWS, 50]);
    expect(
      growthOf((count) => {
        const html = table(count);

        return () => void read(html);
      }, 100),
    ).toBeLessThan(LINEAR);
  });
});

describe('HTML-2: an ARIA checkbox list item is a to-do', () => {
  const docs =
    '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1c1e7b0c-7fff-aaaa-bbbb-000000000000">' +
    '<ul style="margin-top:0;margin-bottom:0;padding-inline-start:28px;">' +
    '<li role="checkbox" aria-checked="true" dir="ltr" style="list-style-type:none;font-size:11pt;" aria-level="1">' +
    '<img src="https://lh7-rt.googleusercontent.com/docsz/checked" width="17.6" height="17.6" alt="checked" aria-roledescription="checked checkbox" style="margin-right:3px;" />' +
    '<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;display:inline-block;" role="presentation">' +
    '<span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;text-decoration:line-through;white-space:pre-wrap;">Buy milk</span></p></li>' +
    '<li role="checkbox" aria-checked="false" dir="ltr" style="list-style-type:none;font-size:11pt;" aria-level="1">' +
    '<img src="https://lh7-rt.googleusercontent.com/docsz/unchecked" width="17.6" height="17.6" alt="unchecked" aria-roledescription="unchecked checkbox" style="margin-right:3px;" />' +
    '<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;display:inline-block;" role="presentation">' +
    '<span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;text-decoration:none;white-space:pre-wrap;">Call Sam</span></p></li>' +
    '</ul></b>';

  test("the finding's Google Docs checklist: two to-dos, no pictures, no strike", () => {
    expect(shapes(read(docs))).toEqual([
      { type: 'todo', depth: 0, content: [{ text: 'Buy milk' }], checked: true },
      { type: 'todo', depth: 0, content: [{ text: 'Call Sam' }], checked: false },
    ]);
  });

  test('the role alone, with no picture, and `mixed` as unchecked', () => {
    expect(
      lines(
        read(
          '<ul><li role="checkbox" aria-checked="true">one</li>' +
            '<li role="checkbox" aria-checked="mixed">two</li>' +
            '<li role="checkbox">three</li><li>four</li></ul>',
        ),
      ),
    ).toEqual([
      'todo[x]@0:"one"',
      'todo[ ]@0:"two"',
      'todo[ ]@0:"three"',
      'bulleted_list@0:"four"',
    ]);
  });

  test('a checked item struck only in part keeps that strike', () => {
    expect(
      read('<ul><li role="checkbox" aria-checked="true">keep <s>this</s></li></ul>')[0]?.content,
    ).toEqual([{ text: 'keep ' }, { text: 'this', marks: ['strikethrough'] }]);
  });

  test('an unchecked item that is struck through keeps it: nothing drew it as checked', () => {
    expect(
      read('<ul><li role="checkbox" aria-checked="false"><s>gone</s></li></ul>')[0]?.content,
    ).toEqual([{ text: 'gone', marks: ['strikethrough'] }]);
  });

  test("a real picture in a checkbox item is still the item's child image", () => {
    expect(
      lines(
        read(
          '<ul><li role="checkbox" aria-checked="false">see ' +
            '<img src="https://a.test/shot.png" width="400" height="300" alt="shot"></li></ul>',
        ),
      ),
    ).toEqual(['todo[ ]@0:"see"', 'image@1:""']);
  });

  test('aria-checked without the role decides nothing', () => {
    expect(lines(read('<ul><li aria-checked="true">plain</li></ul>'))).toEqual([
      'bulleted_list@0:"plain"',
    ]);
  });

  /** A checkbox item as Google Docs writes one, its box a picture described as a checkbox. */
  const docsItem = (checked: boolean, text: string): string =>
    `<li dir="ltr" role="checkbox" aria-checked="${checked}" style="list-style-type:none;">` +
    `<img src="https://e.test/box-${checked ? 'checked' : 'unchecked'}.png" width="17.6px" height="17.6px" ` +
    `alt="${checked ? 'checked' : 'unchecked'}" aria-roledescription="checkbox" style="margin-right:3px;" />` +
    `<p dir="ltr" role="presentation" style="display:inline"><span style="white-space:pre-wrap;">${text}</span></p></li>`;

  test("a checklist in a table cell: the cell's text, and no picture handed on after the table", () => {
    expect(
      shapes(
        read(
          '<b id="docs-internal-guid-9"><div dir="ltr"><table><tbody><tr><td><p><span>Task</span></p></td>' +
            `<td><ul>${docsItem(true, 'in a cell')}${docsItem(false, 'second')}</ul></td>` +
            '</tr></tbody></table></div></b>',
        ),
      ),
    ).toEqual([{ type: 'table', depth: 0, rows: [['Task', 'in a cell\nsecond']] }]);
  });

  test("the box is no picture wherever its item is read: a figure's caption, a table's, past the nesting bound", () => {
    const list = `<ul>${docsItem(true, 'done')}</ul>`;
    const images = (html: string): Block[] => read(html).filter((block) => block.type === 'image');

    expect(
      images(
        `<figure><img src="https://a.test/shot.png" alt="shot"><figcaption>${list}</figcaption></figure>`,
      ).map((block) => block.src),
    ).toEqual(['https://a.test/shot.png']);
    expect(images(`<table><caption>${list}</caption><tr><td>x</td></tr></table>`)).toEqual([]);
    // Deeper than lists are walked, the rest is one block and its pictures.
    expect(images(`${'<ul><li>'.repeat(200)}${list}${'</li></ul>'.repeat(200)}`)).toEqual([]);
  });

  test('which picture is the box: a bullet-sized one, or one described as a checkbox', () => {
    const item = (image: string): string[] =>
      lines(read(`<ul><li role="checkbox" aria-checked="false">${image} party</li></ul>`));
    const box = ['todo[ ]@0:"party"'];
    const content = ['todo[ ]@0:"party"', 'image@1:""'];

    // Bullet-sized, whatever its alt text says and in whatever language.
    expect(item('<img src="https://a.test/b.png" width="16" height="16">')).toEqual(box);
    expect(
      item('<img src="https://a.test/b.png" style="width:16px;height:16px" alt="unchecked">'),
    ).toEqual(box);
    expect(
      item(
        '<img src="https://a.test/b.png" width="17.6px" height="17.6px" alt="aktiviert" aria-roledescription="Kästchen aktiviert">',
      ),
    ).toEqual(box);
    // Described as a checkbox, whatever its size.
    expect(item('<img src="https://a.test/b.png" aria-roledescription="checkbox">')).toEqual(box);
    expect(
      item(
        '<img src="https://a.test/b.png" width="600" height="400" aria-roledescription="Unchecked Checkbox">',
      ),
    ).toEqual(box);
    // A leading photo is the item's picture: neither the size nor the name.
    expect(item('<img src="https://a.test/shot.png" width="640" height="480" alt="shot">')).toEqual(
      content,
    );
    expect(item('<img src="https://a.test/shot.png">')).toEqual(content);
    expect(
      item(
        '<img src="https://a.test/shot.png" width="640" height="480" aria-roledescription="slide">',
      ),
    ).toEqual(content);
  });

  test('only the leading picture of the item itself: not one after text, in a nested list or item, or outside an item', () => {
    const small = '<img src="https://a.test/b.png" width="16" height="16">';

    expect(lines(read(`<ul><li role="checkbox">text ${small}</li></ul>`))).toEqual([
      'todo[ ]@0:"text"',
      'image@1:""',
    ]);
    expect(
      lines(read(`<ul><li role="checkbox"><ul><li>${small} inner</li></ul></li></ul>`)),
    ).toEqual(['todo[ ]@0:""', 'bulleted_list@1:"inner"', 'image@2:""']);
    expect(lines(read(`<div role="checkbox">${small} loose</div>`))).toEqual([
      'image@0:""',
      'paragraph@0:"loose"',
    ]);
  });

  test("a list this writer wrote is read by its own marks: an item's role decides nothing there", () => {
    const own = blocksToHtml(document, [
      { id: 'a', type: 'bulleted_list', depth: 0, content: [{ text: 'bullet' }] },
    ]);

    expect(own).toContain('<li');
    expect(lines(read(own.replace('<li', '<li role="checkbox" aria-checked="true"')))).toEqual([
      'bulleted_list@0:"bullet"',
    ]);
    // Nor is a small picture it starts with a box there.
    expect(
      lines(
        read(
          own
            .replace('<li', '<li role="checkbox"')
            .replace('bullet', '<img src="https://a.test/b.png" width="16" height="16">bullet'),
        ),
      ),
    ).toEqual(['bulleted_list@0:"bullet"', 'image@1:""']);
  });

  test('many boxes, in one cell or one inside the other, are each asked about once', () => {
    const cell = (count: number): string =>
      `<table><tr><td><ul>${docsItem(true, 'x').repeat(count)}</ul></td></tr></table>`;
    const chain = (count: number): string =>
      `<table><tr><td><li role="checkbox">${'<span><img src="https://a.test/b.png" width="16" height="16">'.repeat(count)}${'</span>'.repeat(count)}</li></td></tr></table>`;

    // Items straight inside items, each with a picture after the one it holds.
    const items = (count: number): string =>
      `<table><tr><td>${'<li role="checkbox"><blockquote>'.repeat(count)}${'</blockquote><img src="https://a.test/b.png" width="16" height="16"></li>'.repeat(count)}</td></tr></table>`;

    // The chain is deep enough for a climb from every picture to outweigh the read.
    for (const [html, size] of [
      [cell, 200],
      [chain, 2000],
      [items, 200],
    ] as const) {
      expect(
        growthOf((count) => {
          const made = html(count);

          return () => void read(made);
        }, size),
      ).toBeLessThan(LINEAR);
    }
  });
});

describe('V2H-4: the lone no-break space rule holds wherever a text is finalised', () => {
  test("webmail's blank line, a `<div>` of one no-break space, is a blank line", () => {
    expect(lines(read('<div>one</div><div>&nbsp;</div><div>two</div>'))).toEqual([
      'paragraph@0:"one"',
      'paragraph@0:""',
      'paragraph@0:"two"',
    ]);
    // As `<div><br></div>` is: at either end of a paste it stands between nothing.
    expect(lines(read('<div>&nbsp;</div><div>x</div><div>&nbsp;</div>'))).toEqual([
      'paragraph@0:"x"',
    ]);
  });

  test('a definition, a toggle title, a caption, a table caption, a quote', () => {
    expect(lines(read('<dl><dt>term</dt><dd>&nbsp;</dd><dt>next</dt></dl>'))).toEqual([
      'paragraph@0:"term"',
      'paragraph@0:""',
      'paragraph@0:"next"',
    ]);
    expect(lines(read('<details open><summary>&nbsp;</summary><p>body</p></details>'))).toEqual([
      'toggle[open]@0:""',
      'paragraph@1:"body"',
    ]);
    expect(
      read(
        '<figure><img src="https://a.test/a.png" alt="a"><figcaption>&nbsp;</figcaption></figure>',
      )[0]?.content,
    ).toEqual([]);
    expect(lines(read('<table><caption>&nbsp;</caption><tr><td>x</td></tr></table>')).length).toBe(
      1,
    );
    expect(lines(read('<p>a</p><blockquote>&nbsp;</blockquote><p>b</p>'))).toEqual([
      'paragraph@0:"a"',
      'quote@0:""',
      'paragraph@0:"b"',
    ]);
  });

  test('kept where a style preserves whitespace, whatever stands beside the element holding it', () => {
    expect(
      read(
        '<p>a</p><p><span style="white-space:pre-wrap">&nbsp;</span><span></span></p><p>b</p>',
      )[1]?.content,
    ).toEqual([{ text: '\u00a0' }]);
    expect(
      read('<div>a</div><div style="white-space: pre-wrap">&nbsp;</div><div>b</div>')[1]?.content,
    ).toEqual([{ text: '\u00a0' }]);
    expect(
      read('<details open><summary style="white-space: pre-wrap;">&nbsp;</summary></details>')[0]
        ?.content,
    ).toEqual([{ text: '\u00a0' }]);
  });

  test('a no-break space that is the paste itself, or stands beside anything, is the text', () => {
    expect(lines(read('&nbsp;'))).toEqual(['paragraph@0:"\u00a0"']);
    expect(lines(read('<b>Hello</b>&nbsp;'))).toEqual(['paragraph@0:"Hello\u00a0"']);
    expect(lines(read('<div>a</div><div>&nbsp;&nbsp;</div><div>&nbsp;b</div>'))).toEqual([
      'paragraph@0:"a"',
      'paragraph@0:"\u00a0\u00a0"',
      'paragraph@0:"\u00a0b"',
    ]);
    expect(lines(read('<p>x</p><pre>&nbsp;</pre><p>y</p>'))[1]).toBe('code@0:"\u00a0"');
  });

  test("this writer's own caption, title and callout of one no-break space come back", () => {
    const blocks: Block[] = [
      { id: 'a', type: 'paragraph', depth: 0, content: [{ text: 'a' }] },
      { id: 't', type: 'toggle', depth: 0, collapsed: false, content: [{ text: '\u00a0' }] },
      { id: 'c', type: 'callout', depth: 0, icon: '💡', content: [{ text: '\u00a0' }] },
      { id: 'q', type: 'quote', depth: 0, content: [{ text: '\u00a0' }] },
      {
        id: 'i',
        type: 'image',
        depth: 0,
        src: 'https://a.test/a.png',
        alt: '',
        content: [{ text: '\u00a0' }],
      },
      { id: 'z', type: 'paragraph', depth: 0, content: [{ text: 'z' }] },
    ];

    expect(shapes(read(blocksToHtml(document, blocks)))).toEqual(shapes(blocks));
  });

  test('beside a picture the space is not all its container holds: it stays the text it is', () => {
    expect(
      lines(read('<p>above</p><div><img src="https://a.test/a.png">&nbsp;</div><p>below</p>')),
    ).toEqual(['paragraph@0:"above"', 'image@0:""', 'paragraph@0:"\u00a0"', 'paragraph@0:"below"']);
  });
});

describe('HTML-5: a no-break space standing in for an empty block is no text', () => {
  test("Word's blank line", () => {
    expect(
      lines(
        read(
          '<p class=MsoNormal>One<o:p></o:p></p>' +
            '<p class=MsoNormal><o:p>&nbsp;</o:p></p>' +
            '<p class=MsoNormal>Two<o:p></o:p></p>',
        ),
      ),
    ).toEqual(['paragraph@0:"One"', 'paragraph@0:""', 'paragraph@0:"Two"']);
  });

  test("Word's empty table cell", () => {
    const [table] = read(
      '<table class=MsoTableGrid><tr><td><p class=MsoNormal>A<o:p></o:p></p></td>' +
        '<td><p class=MsoNormal><o:p>&nbsp;</o:p></p></td></tr>' +
        '<tr><td>&nbsp;</td><td><p class=MsoNormal>D<o:p></o:p></p></td></tr></table>',
    );

    expect(table?.rows?.map((row) => row.map((cell) => richToPlainText(cell)))).toEqual([
      ['A', ''],
      ['', 'D'],
    ]);
  });

  test('a paragraph or a heading of one no-break space, from any application', () => {
    expect(lines(read('<p>a</p><p>&nbsp;</p><h2>&nbsp;</h2><p>b</p>'))).toEqual([
      'paragraph@0:"a"',
      'paragraph@0:""',
      'heading2@0:""',
      'paragraph@0:"b"',
    ]);
  });

  test('a no-break space that is part of a text stays', () => {
    expect(lines(read('<p>10&nbsp;km</p><p>&nbsp;x</p><p>x&nbsp;</p><p>&nbsp;&nbsp;</p>'))).toEqual(
      ['paragraph@0:"10 km"', 'paragraph@0:" x"', 'paragraph@0:"x "', 'paragraph@0:"  "'],
    );
  });

  test("this writer's own block of one no-break space comes back as written", () => {
    const blocks: Block[] = [
      { id: 'a', type: 'paragraph', depth: 0, content: [{ text: 'a' }] },
      { id: 'b', type: 'paragraph', depth: 0, content: [{ text: ' ' }] },
      {
        id: 't',
        type: 'table',
        depth: 0,
        content: [],
        rows: [[[{ text: ' ' }], [{ text: 'x' }]]],
      },
      { id: 'c', type: 'bulleted_list', depth: 0, content: [{ text: ' ' }] },
    ];

    expect(shapes(read(blocksToHtml(document, blocks)))).toEqual(shapes(blocks));
  });
});

describe('V2H-2: an empty list item that only holds lists is indentation, wherever it stands', () => {
  // Chromium's and WebKit's own copy of a list range that starts in a nested
  // item and ends in a later outer one: the nested list in an `<li>` of
  // nothing else, then the outer item. Read as an empty item the nested ones
  // hang off (round 1), that everyday copy pasted with an empty bullet on
  // top, and Firefox's copy of the same drag, which writes bare items, did not.
  test("a browser's copy of a range from a nested item to a later outer item: no empty item on top", () => {
    expect(
      lines(
        read('<ul><li><ul><li>xxx nested</li><li>x2 nested</li></ul></li><li>yyy outer</li></ul>'),
      ),
    ).toEqual([
      'bulleted_list@1:"xxx nested"',
      'bulleted_list@1:"x2 nested"',
      'bulleted_list@0:"yyy outer"',
    ]);
  });

  test('after another list, and with an indentation wrapper that hides its marker', () => {
    expect(
      lines(
        read(
          '<ul><li>first</li></ul><p>between</p>' +
            '<ul><li style="list-style-type: none;"><ul><li>orphan</li></ul></li><li>second</li></ul>',
        ),
      ),
    ).toEqual([
      'bulleted_list@0:"first"',
      'paragraph@0:"between"',
      'bulleted_list@1:"orphan"',
      'bulleted_list@0:"second"',
    ]);
  });
});

describe('HTML-4: a copy of the live view reads back as the blocks it draws', () => {
  /** A small seeded generator, so a failure can be run again. */
  function random(seed: number): () => number {
    let state = seed >>> 0;

    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

      return state / 0x100000000;
    };
  }

  const TEXT_TYPES = [
    'paragraph',
    'heading1',
    'heading2',
    'heading3',
    'bulleted_list',
    'numbered_list',
    'todo',
    'toggle',
    'quote',
    'callout',
  ] as const;
  const OTHER_TYPES = ['code', 'math', 'divider', 'image', 'table'] as const;
  const ICONS = ['💡', '⚠️', '🔥', '👍🏽', '🇰🇷', 'i'];
  const WORDS = [
    'alpha',
    'beta  gamma',
    ' lead',
    'trail ',
    'a\nb',
    'x\ty',
    '\u00a0',
    '10\u00a0km',
    '<b>&amp;',
  ];
  const TEX = ['E=mc^2', '\\frac{a}{b}', 'x^2 + y^2', 'a\n= b'];

  function randomDocument(next: () => number): Block[] {
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
    const text = (): Block['content'] => {
      const runs: Block['content'] = [];

      for (let count = Math.floor(next() * 4); count > 0; count -= 1) {
        const roll = next();

        if (roll < 0.15) {
          runs.push({ text: '\uFFFC', math: pick(TEX).replace('\n', ' ') });
        } else if (roll < 0.4) {
          runs.push({
            text: pick(WORDS),
            marks: [pick(['bold', 'italic', 'code', 'strikethrough'] as const)],
          });
        } else if (roll < 0.5) {
          runs.push({ text: pick(WORDS), link: 'https://a.test/' });
        } else {
          runs.push({ text: pick(WORDS) });
        }
      }

      return runs;
    };
    const blocks: Block[] = [];
    let depth = 0;

    for (let count = 1 + Math.floor(next() * 12); count > 0; count -= 1) {
      const type = next() < 0.7 ? pick(TEXT_TYPES) : pick(OTHER_TYPES);
      const id = `g${blocks.length}`;

      depth = Math.max(
        0,
        Math.min(depth + Math.floor(next() * 3) - 1, blocks.length === 0 ? 0 : depth + 1, 5),
      );

      if (type === 'table') {
        const columns = 1 + Math.floor(next() * 3);

        blocks.push({
          id,
          type,
          depth,
          content: [],
          rows: Array.from({ length: 1 + Math.floor(next() * 3) }, () =>
            Array.from({ length: columns }, text),
          ),
        });
      } else if (type === 'image') {
        // One with no picture yet draws none, so no alt text either.
        const src = next() < 0.8 ? 'https://a.test/shot.png' : '';

        blocks.push({
          id,
          type,
          depth,
          content: text(),
          src,
          alt: src ? pick(['', 'a shot', '"quoted"']) : '',
        });
      } else if (type === 'code' || type === 'math') {
        blocks.push({
          id,
          type,
          depth,
          content: [
            {
              text:
                type === 'code'
                  ? pick(['', 'x = 1\n  y', '\nlead', 'trail\n', 'a\n\nb'])
                  : pick(['', ...TEX]),
            },
          ],
        });
      } else if (type === 'divider') {
        blocks.push({ id, type, depth, content: [] });
      } else {
        blocks.push({
          id,
          type,
          depth,
          content: text(),
          ...(type === 'todo' ? { checked: next() < 0.5 } : {}),
          // Open: a collapsed toggle's children are not drawn at all.
          ...(type === 'toggle' ? { collapsed: false } : {}),
          ...(type === 'callout' ? { icon: pick(ICONS) } : {}),
        });
      }
    }

    return blocks;
  }

  /** A typesetter's picture with its TeX attached, as KaTeX draws one. */
  const renderMath = (tex: string, display: boolean): string => {
    const escaped = tex.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const picture =
      `<span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML">` +
      `<semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">${escaped}</annotation>` +
      `</semantics></math></span><span class="katex-html" aria-hidden="true"><span class="mord">drawn</span></span></span>`;

    return display ? `<span class="katex-display">${picture}</span>` : picture;
  };

  function mounted(blocks: Block[], options: Record<string, unknown>): NEditor {
    const host = document.createElement('div');

    document.body.append(host);

    const editor = createEditor({ element: host, doc: { blocks }, ...options });

    editors.push(editor);

    return editor;
  }

  /**
   * The root's markup as a copy can hold it: without what is `hidden`, which
   * no browser copies (the slash menu's label, the drop indicator).
   */
  function viewHtml(editor: NEditor): string {
    const scratch = document.implementation.createHTMLDocument('').createElement('div');

    scratch.innerHTML = editor.element.innerHTML;

    for (const element of scratch.querySelectorAll('[hidden]')) {
      element.remove();
    }

    return scratch.innerHTML;
  }

  /**
   * The same without what cannot be selected, which no browser's copy holds
   * either: a callout's icon button, a list item's marker. The icon is then
   * the one its block's root carries.
   */
  function copied(html: string): string {
    const scratch = document.implementation.createHTMLDocument('').createElement('div');

    scratch.innerHTML = html;

    for (const element of scratch.querySelectorAll(
      '.neditor-block__icon, .neditor-block__marker',
    )) {
      element.remove();
    }

    return scratch.innerHTML;
  }

  /** The view's markup with a style on every element, as Chromium and WebKit copy it. */
  function styled(html: string): string {
    const scratch = document.implementation.createHTMLDocument('').createElement('div');

    scratch.innerHTML = html;

    for (const element of scratch.querySelectorAll('*')) {
      // The computed value, which what a host holds inherits.
      const preserves = element.closest('.neditor-block__content') !== null;

      element.setAttribute(
        'style',
        `${element.getAttribute('style') ?? ''}; box-sizing: inherit; margin: 0px; ` +
          `white-space: ${preserves ? 'pre-wrap' : 'normal'}; color: rgb(0, 0, 0);`,
      );
    }

    return scratch.innerHTML;
  }

  test('random documents over every block type and depth, editable and read-only', () => {
    for (let seed = 1; seed <= 150; seed += 1) {
      const blocks = randomDocument(random(seed));
      const editable = seed % 2 === 0;
      const withMath = seed % 3 === 0;
      const editor = mounted(blocks, { editable, ...(withMath ? { renderMath } : {}) });
      // What the editor holds, which is what the view draws.
      const expected = shapes(editor.getDocument().blocks);
      const html = viewHtml(editor);
      const label = `seed ${seed} (${editable ? 'editable' : 'read-only'}${withMath ? ', math' : ''})`;

      // Alone, a copy's own edge decides its first and last block: one that
      // draws nothing there is the block a drag left emptied, and goes
      // (`dropSelectionEdges`). So the view is read between the page's text,
      // where every block stands -- and alone where its ends draw text.
      const page = (inner: string): string =>
        `<p>Page text above</p><main>${inner}</main><p>Page text below</p>`;
      const drawsText = (block: Block | undefined): boolean =>
        block !== undefined &&
        block.type !== 'table' &&
        /[^\s\u00a0]/.test(richToPlainText(block.content));

      expect(shapes(read(page(html))).slice(1, -1), `${label}: as the view stands`).toEqual(
        expected,
      );
      expect(
        shapes(read(page(styled(html)))).slice(1, -1),
        `${label}: with a style on every element`,
      ).toEqual(expected);

      // Alone: only where both of its ends draw text (else, what was just read).
      const alone = drawsText(blocks[0]) && drawsText(blocks.at(-1));

      expect(alone ? shapes(read(html)) : expected, `${label}: alone`).toEqual(expected);
      expect(alone ? shapes(read(styled(html))) : expected, `${label}: alone, styled`).toEqual(
        expected,
      );
      expect(
        shapes(
          read(`<p>Page text above</p><main>${copied(styled(html))}</main><p>Page text below</p>`),
        ).slice(1, -1),
        `${label}: inside a page range, as a browser copies it`,
      ).toEqual(expected);

      editors.pop()?.destroy();
      document.body.replaceChildren();
    }
  });

  test("the finding's document, read-only with a typesetter: one equation, every state kept", () => {
    const blocks: Block[] = [
      { id: 'b1', type: 'bulleted_list', depth: 0, content: [{ text: 'bullet' }] },
      { id: 'b2', type: 'numbered_list', depth: 1, content: [{ text: 'nested number' }] },
      { id: 'td1', type: 'todo', depth: 0, checked: true, content: [{ text: 'done todo' }] },
      { id: 'td2', type: 'todo', depth: 0, checked: false, content: [{ text: 'open todo' }] },
      { id: 'tg', type: 'toggle', depth: 0, collapsed: false, content: [{ text: 'Toggle title' }] },
      { id: 'c1', type: 'paragraph', depth: 1, content: [{ text: 'toggle child' }] },
      { id: 'tg2', type: 'toggle', depth: 0, collapsed: true, content: [{ text: 'Closed' }] },
      { id: 'co', type: 'callout', depth: 0, icon: '🔥', content: [{ text: 'Callout' }] },
      { id: 'eq', type: 'math', depth: 0, content: [{ text: 'E=mc^2' }] },
    ];
    const editor = mounted(blocks, { editable: false, renderMath });

    expect(editor.element.querySelector('.neditor-math-block__preview')?.textContent).toContain(
      'drawn',
    );
    expect(lines(read(viewHtml(editor)))).toEqual([
      'bulleted_list@0:"bullet"',
      'numbered_list@1:"nested number"',
      'todo[x]@0:"done todo"',
      'todo[ ]@0:"open todo"',
      'toggle[open]@0:"Toggle title"',
      'paragraph@1:"toggle child"',
      'toggle[closed]@0:"Closed"',
      'callout@0:"Callout"',
      'math@0:"E=mc^2"',
    ]);
    expect(read(viewHtml(editor)).find((block) => block.type === 'callout')?.icon).toBe('🔥');
  });

  // V2H-3. Firefox writes the block a drag ended at the start of, emptied:
  // its wrapper, its controls and an empty host. Kept because it names its
  // type (round 1), it pasted an extra empty to-do, quote or callout.
  const viewBlock = (attributes: string, text: string, controls = ''): string =>
    `<div class="neditor-block" data-block-id="x" ${attributes} style="--neditor-depth: 0;">${controls}` +
    `<div class="neditor-block__content" contenteditable="false" spellcheck="true" data-placeholder="…">${text}</div></div>`;
  const checkbox =
    '<button type="button" class="neditor-block__checkbox" role="checkbox" tabindex="0" aria-readonly="true" aria-checked="true"></button>';
  const pageAbove = '<p id="pgA">Page text above the editor</p>';
  const pageBelow = '<p id="pgB">Page text below the </p>';
  const editorOf = (inner: string): string =>
    `<main id="stage"><div id="editor" class="editor-host neditor" role="group" tabindex="-1">${inner}</div></main>`;

  test("Firefox's emptied block at the end of a drag into the view is no block", () => {
    expect(
      lines(
        read(
          pageAbove +
            editorOf(
              viewBlock('data-block-type="heading2" data-depth="0"', 'Heading') +
                viewBlock('data-block-type="paragraph" data-depth="0"', 'Para one') +
                viewBlock(
                  'data-block-type="todo" data-depth="0" data-checked="true"',
                  '',
                  checkbox,
                ),
            ),
          'Page text above the editor\nHeading\nPara one\n',
        ),
      ),
    ).toEqual([
      'paragraph@0:"Page text above the editor"',
      'heading2@0:"Heading"',
      'paragraph@0:"Para one"',
    ]);
  });

  test("Chromium's and WebKit's code block at a drag's end, a wrapper and a `<pre>` with no host, is no block", () => {
    // V3H-1: with no host it was not counted as emptied, and its `<pre>` was
    // read as an empty code block.
    const emptied =
      '<div class="neditor-block" data-block-type="code" data-depth="0">' +
      '<pre class="neditor-block__pre" data-neditor-code-label="code"></pre></div>';
    const code =
      '<div class="neditor-block" data-block-type="code" data-depth="0"><pre class="neditor-block__pre">' +
      '<code class="neditor-block__content">x = 1</code></pre></div>';

    expect(lines(read(`<p>above</p>${emptied}`))).toEqual(['paragraph@0:"above"']);
    expect(lines(read(`${emptied}<p>below</p>`))).toEqual(['paragraph@0:"below"']);
    expect(lines(read(`<p>above</p>${code}${emptied}`))).toEqual([
      'paragraph@0:"above"',
      'code@0:"x = 1"',
    ]);
    // A wrapper with no host that holds something drawn is read as what it holds.
    expect(
      lines(
        read(
          '<p>above</p><div class="neditor-block" data-block-type="code" data-depth="0"><h2>inside</h2></div>',
        ),
      ),
    ).toEqual(['paragraph@0:"above"', 'heading2@0:"inside"']);
  });

  test('every interchange break a browser ends such a copy with goes, not only the last', () => {
    // WebKit on Linux, as copied (a page range from the page's text to the
    // start of a code block): one break after the editor inside the page's
    // own wrapper and one after that wrapper. With only the outer one taken,
    // the inner one stood behind the emptied code block, which was then no
    // edge block, and pasted as an empty code block.
    const emptied =
      '<div class="neditor-block" data-block-id="cd" data-block-type="code" data-depth="0">' +
      '<pre class="neditor-block__pre" data-neditor-code-label="code"></pre></div>';
    const copied =
      '<p id="page-above">t above the editor</p><main id="stage">' +
      '<div id="editor" class="editor-host neditor" role="group" tabindex="-1">' +
      viewBlock('data-block-type="heading2" data-depth="0"', 'Heading') +
      viewBlock('data-block-type="paragraph" data-depth="0"', 'Para one') +
      emptied +
      '</div><br class="Apple-interchange-newline"></main><br class="Apple-interchange-newline">';

    expect(lines(read(copied, 't above the editor\n\nHeading\nPara one\n'))).toEqual([
      'paragraph@0:"t above the editor"',
      'heading2@0:"Heading"',
      'paragraph@0:"Para one"',
    ]);
    // The same at the start of a copy, and around ordinary page content.
    expect(
      lines(
        read(
          '<br class="Apple-interchange-newline"><div><br class="Apple-interchange-newline">' +
            '<p>one</p><p>two</p></div>',
        ),
      ),
    ).toEqual(['paragraph@0:"one"', 'paragraph@0:"two"']);
    // One that is not at an edge is a break like any other.
    expect(lines(read('<p>one<br class="Apple-interchange-newline">two</p><p>three</p>'))).toEqual([
      'paragraph@0:"one\\ntwo"',
      'paragraph@0:"three"',
    ]);
  });

  test('a paste of nothing but such breaks costs its length once', () => {
    const breaks = (count: number): string =>
      `<p>text</p>${'<br class="Apple-interchange-newline">\n'.repeat(count)}`;

    expect(
      growthOf((count) => {
        const html = breaks(count);

        return () => void read(html);
      }, 500),
    ).toBeLessThan(LINEAR);
  });

  test("nor at the start of a drag up from the page's text below", () => {
    const callout = (text: string): string =>
      '<div class="neditor-block" data-block-id="co" data-block-type="callout" data-depth="0" data-callout-icon="🔥">' +
      `<div class="neditor-callout"><div class="neditor-block__content" contenteditable="false">${text}</div></div></div>`;
    const last = viewBlock('data-block-type="bulleted_list" data-depth="0"', 'Last');

    expect(
      lines(
        read(
          editorOf(
            viewBlock('data-block-type="quote" data-depth="0"', '')
              .replace(
                '<div class="neditor-block__content"',
                '<blockquote class="neditor-block__content"',
              )
              .replace('</div></div>', '</blockquote></div>') +
              callout('Callout') +
              last,
          ) + pageBelow,
        ),
      ),
    ).toEqual([
      'callout@0:"Callout"',
      'bulleted_list@0:"Last"',
      'paragraph@0:"Page text below the "',
    ]);
    expect(lines(read(editorOf(callout('') + last) + pageBelow))).toEqual([
      'bulleted_list@0:"Last"',
      'paragraph@0:"Page text below the "',
    ]);
  });

  test("an empty block inside the copy, or at the view's end inside a page range, is a block", () => {
    const empty = viewBlock(
      'data-block-type="todo" data-depth="0" data-checked="true"',
      '',
      checkbox,
    );
    const text = viewBlock('data-block-type="paragraph" data-depth="0"', 'text');

    expect(
      lines(read(pageAbove + editorOf(empty + text + empty + text + empty) + pageBelow)),
    ).toEqual([
      'paragraph@0:"Page text above the editor"',
      'todo[x]@0:""',
      'paragraph@0:"text"',
      'todo[x]@0:""',
      'paragraph@0:"text"',
      'todo[x]@0:""',
      'paragraph@0:"Page text below the "',
    ]);
  });

  test('the price: an empty block that is the edge of a copy of the view alone goes too', () => {
    const empty = viewBlock('data-block-type="paragraph" data-depth="0"', '');
    const text = viewBlock('data-block-type="quote" data-depth="0"', 'text');

    expect(lines(read(empty + text + empty + text + empty))).toEqual([
      'quote@0:"text"',
      'paragraph@0:""',
      'quote@0:"text"',
    ]);
    // What draws without text is never the emptied block: a rule, a picture.
    expect(
      lines(
        read(
          '<div class="neditor-block" data-block-type="divider" data-depth="0"><hr class="neditor-block__divider"></div>' +
            text,
        ),
      ),
    ).toEqual(['divider@0:""', 'quote@0:"text"']);
    // Nor a picture whose caption is empty, or a table whose first cell is.
    expect(
      lines(
        read(
          '<div class="neditor-block" data-block-type="image" data-depth="0"><figure class="neditor-image">' +
            '<div class="neditor-image__frame"><img class="neditor-image__img" src="https://a.test/a.png" alt="a"></div>' +
            '<figcaption class="neditor-block__content"></figcaption></figure></div>' +
            text +
            '<div class="neditor-block" data-block-type="table" data-depth="0"><div class="neditor-table"><table><thead><tr>' +
            '<th><div class="neditor-block__content" data-cell="0:0"></div></th>' +
            '<th><div class="neditor-block__content" data-cell="0:1"></div></th></tr></thead></table></div></div>',
        ),
      ),
    ).toEqual(['image@0:""', 'quote@0:"text"', 'table@0:""']);
    // The editor's own copy says what its blocks are, and keeps them.
    const own: Block[] = [
      { id: 'a', type: 'todo', depth: 0, checked: true, content: [] },
      { id: 'b', type: 'paragraph', depth: 0, content: [{ text: 'text' }] },
      { id: 'c', type: 'quote', depth: 0, content: [] },
    ];

    expect(shapes(read(blocksToHtml(document, own)))).toEqual(shapes(own));
  });

  test("a browser's own copy holds no icon button: the callout takes the default, or a stamped one", () => {
    const callout = (attributes: string): string =>
      `<div class="neditor-block" data-block-type="callout" data-depth="0"${attributes}>` +
      '<div class="neditor-callout"><div class="neditor-block__content">Note</div></div></div>';

    expect(read(callout(''))[0]).toMatchObject({ type: 'callout', icon: '💡' });
    expect(read(callout(' data-callout-icon="🔥"'))[0]).toMatchObject({
      type: 'callout',
      icon: '🔥',
    });
  });

  test('the view stamps the icon on the block, so a copy with no icon button carries it', () => {
    const editor = mounted(
      [{ id: 'co', type: 'callout', depth: 0, icon: '🔥', content: [{ text: 'Callout' }] }],
      { editable: false },
    );
    const scratch = document.implementation.createHTMLDocument('').createElement('div');

    scratch.innerHTML = viewHtml(editor);
    // As every engine copies it: the icon's button is not selectable.
    scratch.querySelector('.neditor-block__icon')!.remove();

    expect(shapes(read(scratch.innerHTML))).toEqual([
      { type: 'callout', depth: 0, content: [{ text: 'Callout' }], icon: '🔥' },
    ]);
  });

  test('an icon read from any markup is one rule: the first character of its first line', () => {
    // MODEL-5/6: `normalizeCalloutIcon`, as a stored document and
    // `setCalloutIcon` apply it. The writer's own mark kept the whole value.
    const view = (icon: string): string =>
      `<div class="neditor-block" data-block-type="callout" data-callout-icon="${icon}">` +
      '<div class="neditor-block__content">x</div></div>';
    const written = (icon: string): string =>
      `<blockquote data-neditor-callout="${icon}" style="white-space: pre-wrap;">x</blockquote>`;

    for (const markup of [view, written]) {
      expect(read(markup('🔥 and more'))[0]?.icon).toBe('🔥');
      expect(read(markup('  ⚠️&#10;second line'))[0]?.icon).toBe('⚠️');
      expect(read(markup('&#7;&#27;👍🏽x'))[0]?.icon).toBe('👍🏽');
      expect(read(markup('&#10;'))[0]?.icon).toBe('💡');
      expect(read(markup(' '))[0]?.icon).toBe('💡');
    }
  });

  test("every value is the page's: a type from the list, a clamped depth, a flag, one character", () => {
    const block = (
      attributes: string,
      inner = '<div class="neditor-block__content">x</div>',
    ): string => `<div class="neditor-block" ${attributes}>${inner}</div>`;

    // No type the editor has: read as the markup it is.
    expect(lines(read(block('data-block-type="script" data-depth="3"')))).toEqual([
      'paragraph@0:"x"',
    ]);
    expect(lines(read(block('data-block-type="__proto__"')))).toEqual(['paragraph@0:"x"']);
    // A depth past the deepest, below zero, or no number.
    expect(read(block('data-block-type="quote" data-depth="1000000000"'))[0]?.depth).toBe(32);
    expect(read(block('data-block-type="quote" data-depth="-4"'))[0]?.depth).toBe(0);
    expect(read(block('data-block-type="quote" data-depth="deep"'))[0]?.depth).toBe(0);
    // A state is `true` or it is not.
    expect(read(block('data-block-type="todo" data-checked="yes"'))[0]?.checked).toBe(false);
    expect(read(block('data-block-type="toggle" data-collapsed="1"'))[0]?.collapsed).toBe(false);
    // An icon is one character, however much was written.
    expect(
      read(
        block(
          `data-block-type="callout" data-callout-icon="${'🔥<img src=x onerror=alert(1)>'.repeat(999)}"`,
        ),
      )[0]?.icon,
    ).toBe('🔥');
    expect(
      read(
        block(
          'data-block-type="callout"',
          '<button class="neditor-block__icon">ab<script>alert(1)</script></button><div class="neditor-block__content">x</div>',
        ),
      )[0]?.icon,
    ).toBe('a');
    // The class without a type, and a type without the class, are nothing.
    expect(
      lines(read('<div class="neditor-block"><div class="neditor-block__content">x</div></div>')),
    ).toEqual(['paragraph@0:"x"']);
    expect(lines(read('<div data-block-type="todo" data-checked="true">x</div>'))).toEqual([
      'paragraph@0:"x"',
    ]);
    // A wrapper with none of its parts is read as what it holds.
    expect(lines(read(block('data-block-type="todo"', '<h2>inside</h2>')))).toEqual([
      'heading2@0:"inside"',
    ]);
    // One block inside another: the outer one's host is not the inner's.
    expect(
      lines(
        read(block('data-block-type="quote"', block('data-block-type="todo" data-checked="true"'))),
      ),
    ).toEqual(['todo[x]@0:"x"']);
  });

  test("a wrapper that carries the view's names around other content is read as the markup it is", () => {
    const wrapper = (type: string, inner: string): string =>
      `<div class="neditor-block" data-block-type="${type}">${inner}</div>`;
    const host = (text: string): string => `<p class="neditor-block__content">${text}</p>`;

    // Content beside the host, which the renderer never draws there.
    expect(
      lines(
        read(
          wrapper(
            'paragraph',
            `${host('shown')}<p>outside the host</p><ul><li>and a list</li></ul>`,
          ),
        ),
      ),
    ).toEqual([
      'paragraph@0:"shown"',
      'paragraph@0:"outside the host"',
      'bulleted_list@0:"and a list"',
    ]);
    expect(lines(read(wrapper('todo', `loose text${host('x')}`)))).toEqual([
      'paragraph@0:"loose text"',
      'paragraph@0:"x"',
    ]);
    // More than one host, side by side or each in a part of its own.
    expect(lines(read(wrapper('quote', host('one') + host('two'))))).toEqual([
      'paragraph@0:"one"',
      'paragraph@0:"two"',
    ]);
    expect(
      lines(
        read(
          wrapper(
            'callout',
            `<div class="neditor-callout">${host('one')}</div><div class="neditor-callout">${host('two')}</div>`,
          ),
        ),
      ),
    ).toEqual(['paragraph@0:"one"', 'paragraph@0:"two"']);
    // Beside a part between the wrapper and its host.
    expect(
      lines(
        read(wrapper('callout', `<div class="neditor-callout">${host('one')}<h2>two</h2></div>`)),
      ),
    ).toEqual(['paragraph@0:"one"', 'heading2@0:"two"']);
    // Nor is a block's own class one of the parts drawn inside a block.
    expect(
      lines(read(wrapper('quote', `${host('one')}<div class="neditor-block">two</div>`))),
    ).toEqual(['paragraph@0:"one"', 'paragraph@0:"two"']);
    // A rule, a table and a picture hold nothing else either.
    expect(lines(read(wrapper('divider', '<p>kept</p>')))).toEqual(['paragraph@0:"kept"']);
    expect(
      lines(
        read(
          wrapper(
            'table',
            '<p>beside</p><div class="neditor-table"><table><tr><td>a</td></tr></table></div>',
          ),
        ),
      ),
    ).toEqual(['paragraph@0:"beside"', 'table@0:""']);
    expect(
      lines(
        read(
          wrapper(
            'image',
            '<figure class="neditor-image"><img src="https://a.test/a.png"></figure><p>beside</p>',
          ),
        ),
      ),
    ).toEqual(['image@0:""', 'paragraph@0:"beside"']);
    // At a copy's edge, one whose first host is empty is not taken out whole.
    expect(
      lines(read(`<p>above</p>${wrapper('paragraph', `${host('')}<div>${host('deep')}</div>`)}`)),
    ).toEqual(['paragraph@0:"above"', 'paragraph@0:""', 'paragraph@0:"deep"']);
    // An equation's picture beside its host is the renderer's; beside any
    // other block's it is an equation of its own.
    expect(
      lines(
        read(wrapper('paragraph', `${host('text')}<div data-neditor-math-block="x^2">x^2</div>`)),
      ),
    ).toEqual(['paragraph@0:"text"', 'math@0:"x^2"']);
  });

  test('an element in a line that carries the names and no host does not end the line', () => {
    expect(
      lines(read('a <span class="neditor-block" data-block-type="paragraph">b</span> c')),
    ).toEqual(['paragraph@0:"a b c"']);
  });

  test('a view image whose own picture is refused is read as the markup it is: a later picture is kept', () => {
    expect(
      shapes(
        read(
          '<div class="neditor-block" data-block-type="image"><figure class="neditor-image">' +
            '<img src="javascript:alert(1)"><img src="https://a.test/ok.png" alt="ok">' +
            '<figcaption class="neditor-block__content">caption</figcaption></figure></div>',
        ),
      ).filter((block) => block.type === 'image'),
    ).toEqual([{ type: 'image', depth: 0, content: [], src: 'https://a.test/ok.png', alt: 'ok' }]);
  });

  test('a read-only view that starts or ends with a picture not chosen yet keeps that block', () => {
    const text: Block = { id: 't', type: 'paragraph', depth: 0, content: [{ text: 'text' }] };
    const image: Block = { id: 'i', type: 'image', depth: 0, content: [], src: '', alt: '' };

    for (const blocks of [
      [text, image],
      [image, text],
    ]) {
      const editor = mounted(blocks, { editable: false });

      expect(shapes(read(viewHtml(editor)))).toEqual(shapes(blocks));
    }
  });

  test('view blocks nested without end cost their length once', () => {
    const nested = (count: number): string =>
      '<div class="neditor-block" data-block-type="quote">'.repeat(count) +
      '<div class="neditor-block__content">x</div>' +
      '</div>'.repeat(count);

    expect(
      growthOf((count) => {
        const html = nested(count);

        return () => void read(html);
      }, 60),
    ).toBeLessThan(LINEAR);
  });
});
