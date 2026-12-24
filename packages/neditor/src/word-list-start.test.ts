// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';

import { MAX_LIST_START, blockText, blocksFromHtml, computeListNumbers } from './index.ts';

/**
 * A Word numbered list copied from its middle keeps the number its first item
 * was drawn with, as an `<ol start>` and a Markdown `3.` do. The number is
 * read from Word's own marker, a decimal one only.
 */

/** A list paragraph as Word writes it, `mso-list` and its marker span. */
const word = (marker: string, text: string, level = 1): string =>
  `<p class=MsoListParagraphCxSpMiddle style='margin-left:${36 * level}.0pt;text-indent:-18.0pt;mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp; </span></span><![endif]>${text}<o:p></o:p></p>`;

/** The same paragraph after WebKit's sanitizer stripped every `mso-` style. */
const sanitized = (marker: string, text: string, level = 1): string =>
  `<p class="MsoListParagraphCxSpMiddle" style="margin-left: ${36 * level}pt; text-indent: -18pt;"><span>${marker}<span style="font-size: 7pt; font-family: Times New Roman;">&nbsp;&nbsp;&nbsp;&nbsp; </span></span><span>${text}</span></p>`;

/** Each block's type, depth, start and text, and the number it is drawn with. */
function read(html: string): unknown[] {
  const blocks = blocksFromHtml(document, html);
  const numbers = computeListNumbers(blocks);

  return blocks.map((block) => ({
    type: block.type,
    depth: block.depth,
    start: block.start ?? null,
    text: blockText(block),
    drawn: numbers.get(block.id) ?? null,
  }));
}

const item = (text: string, drawn: number, start: number | null = null, depth = 0) => ({
  type: 'numbered_list',
  depth,
  start,
  text,
  drawn,
});

describe('a Word numbered list keeps its first number', () => {
  test.each([
    ['in Word’s own markup', word],
    ['sanitised by WebKit', sanitized],
  ])('copied from its middle, %s', (_, paragraph) => {
    expect(read(paragraph('3.', 'Third') + paragraph('4.', 'Fourth'))).toEqual([
      item('Third', 3, 3),
      item('Fourth', 4),
    ]);
  });

  test.each(['3', '3)', '(3)'])('with the marker %s', (marker) => {
    expect(read(word(marker, 'Third') + word('4', 'Fourth'))[0]).toEqual(item('Third', 3, 3));
  });

  test('a list from 1 holds no start', () => {
    expect(read(word('1.', 'One') + word('2.', 'Two'))).toEqual([item('One', 1), item('Two', 2)]);
  });

  test('a bulleted list is untouched', () => {
    expect(read(word('·', 'Dot') + word('o', 'Ring', 2))).toEqual([
      { type: 'bulleted_list', depth: 0, start: null, text: 'Dot', drawn: null },
      { type: 'bulleted_list', depth: 1, start: null, text: 'Ring', drawn: null },
    ]);
  });

  test('a letter, a numeral or a multilevel number gives no start', () => {
    for (const marker of ['c)', 'iii.', '2.3.', '1.01']) {
      expect(read(word(marker, 'Item'))[0]).toEqual(item('Item', 1));
    }
  });

  test('past MAX_LIST_START the list is drawn from 1, its text untouched', () => {
    expect(read(word(`${MAX_LIST_START + 1}.`, 'Big'))).toEqual([item('Big', 1)]);
    expect(read(word(`${MAX_LIST_START}.`, 'Last'))).toEqual([
      item('Last', MAX_LIST_START, MAX_LIST_START),
    ]);
  });

  test('a nested level numbers itself, and the outer list goes on', () => {
    expect(
      read(word('5.', 'Five') + word('1.', 'Sub', 2) + word('a.', 'Letter', 2) + word('6.', 'Six')),
    ).toEqual([
      item('Five', 5, 5),
      item('Sub', 1, null, 1),
      item('Letter', 2, null, 1),
      item('Six', 6),
    ]);
  });

  test('numbering Word continued past a paragraph is kept', () => {
    expect(read(word('1.', 'One') + '<p class=MsoNormal>Note</p>' + word('2.', 'Two'))).toEqual([
      item('One', 1),
      { type: 'paragraph', depth: 0, start: null, text: 'Note', drawn: null },
      item('Two', 2, 2),
    ]);
  });
});
