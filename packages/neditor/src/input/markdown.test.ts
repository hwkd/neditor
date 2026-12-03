import { describe, expect, test } from 'vitest';

import type { Block } from '../model/document.ts';
import { blockText, createBlock, toMarkdown } from '../model/document.ts';
import {
  MATH_ATOM,
  richFromPlainText,
  richSetLink,
  richSetMark,
  richToPlainText,
} from '../model/rich-text.ts';
import { matchInputRule } from './input-rules.ts';
import { LINEAR, growth } from '../test-timing.ts';
import { blocksFromMarkdown, normalizeLineBreaks, parseInlineMarkdown } from './markdown.ts';

const types = (md: string) => blocksFromMarkdown(md).map((b) => b.type);
const texts = (md: string) => blocksFromMarkdown(md).map(blockText);
const depths = (md: string) => blocksFromMarkdown(md).map((b) => b.depth);

describe('parseInlineMarkdown', () => {
  test('plain text stays plain', () => {
    expect(parseInlineMarkdown('hello world')).toEqual([{ text: 'hello world' }]);
  });

  test('marks are applied and delimiters removed', () => {
    expect(parseInlineMarkdown('a **b** c')).toEqual([
      { text: 'a ' },
      { text: 'b', marks: ['bold'] },
      { text: ' c' },
    ]);
    expect(parseInlineMarkdown('`x`')).toEqual([{ text: 'x', marks: ['code'] }]);
    expect(parseInlineMarkdown('~~x~~')).toEqual([{ text: 'x', marks: ['strikethrough'] }]);
  });

  test('links are parsed and sanitized', () => {
    expect(parseInlineMarkdown('see [docs](https://a.test/)')).toEqual([
      { text: 'see ' },
      { text: 'docs', link: 'https://a.test/' },
    ]);
  });

  test('an unsafe link stays literal text', () => {
    expect(richToPlainText(parseInlineMarkdown('[x](javascript:alert(1))'))).toBe(
      '[x](javascript:alert(1))',
    );
  });

  test('several spans in one line all convert', () => {
    const runs = parseInlineMarkdown('**a** and *b* and `c`');

    expect(runs.filter((r) => r.marks?.includes('bold'))).toHaveLength(1);
    expect(runs.filter((r) => r.marks?.includes('italic'))).toHaveLength(1);
    expect(runs.filter((r) => r.marks?.includes('code'))).toHaveLength(1);
    expect(richToPlainText(runs)).toBe('a and b and c');
  });

  test('an underscore inside a word is left alone', () => {
    expect(richToPlainText(parseInlineMarkdown('snake_case_name'))).toBe('snake_case_name');
  });

  test('unmatched delimiters are left alone', () => {
    expect(richToPlainText(parseInlineMarkdown('2 * 3 = 6'))).toBe('2 * 3 = 6');
    expect(richToPlainText(parseInlineMarkdown('**unclosed'))).toBe('**unclosed');
  });

  test('typing and pasting produce the same result', () => {
    // parseInlineMarkdown replays the typing rules, so this must hold.
    expect(parseInlineMarkdown('a **b**')).toEqual([
      { text: 'a ' },
      { text: 'b', marks: ['bold'] },
    ]);
  });

  /** 60 bold spans is 119 runs: far more than the scan works on at a time. */
  const spans = Array.from({ length: 60 }, (_, index) => `**b${index}**`).join(' ');
  const spanText = Array.from({ length: 60 }, (_, index) => `b${index}`).join(' ');

  test.each([
    ['strikethrough', `~~${spans}~~`],
    ['underline', `<u>${spans}</u>`],
  ] as const)('a %s span closes over more runs than the scan holds', (mark, source) => {
    // Setting runs aside by count put the opening delimiter out of reach, so
    // the span never closed: the mark was dropped and the delimiters were left
    // sitting in the visible text.
    const runs = parseInlineMarkdown(source);

    expect(richToPlainText(runs)).toBe(spanText);
    expect(runs.every((run) => run.marks?.includes(mark))).toBe(true);
    expect(runs.filter((run) => run.marks?.includes('bold'))).toHaveLength(60);
  });

  test('a link label closes over more runs than the scan holds', () => {
    const runs = parseInlineMarkdown(`[${spans}](https://a.test/)`);

    expect(richToPlainText(runs)).toBe(spanText);
    expect(runs.every((run) => run.link === 'https://a.test/')).toBe(true);
    expect(runs.filter((run) => run.marks?.includes('bold'))).toHaveLength(60);
  });

  test('a delimiter that never closes does not make the rest quadratic', () => {
    // An unmatched `[` is what a link label reaches back over, so the scan has
    // to keep it in hand — but keeping the runs behind it in hand as well made
    // every span after it cost the whole stretch, and this took half a minute.
    const source = `[ ${'*a* '.repeat(250)}[ `.repeat(24);
    const started = performance.now();
    const runs = parseInlineMarkdown(source);

    // An order of magnitude off the ~200ms this takes, and far under the many
    // seconds the same input cost when the working set grew with the window.
    expect(performance.now() - started).toBeLessThan(2000);
    expect(runs.filter((run) => run.marks?.includes('italic'))).toHaveLength(6000);
  });
});

describe('blocksFromMarkdown', () => {
  test('blank input yields no blocks', () => {
    expect(blocksFromMarkdown('')).toEqual([]);
    expect(blocksFromMarkdown('\n\n  \n')).toEqual([]);
  });

  test('each line becomes a block', () => {
    expect(types('one\ntwo')).toEqual(['paragraph', 'paragraph']);
    expect(texts('one\ntwo')).toEqual(['one', 'two']);
  });

  test('blank lines separate rather than becoming blocks', () => {
    expect(texts('one\n\n\ntwo')).toEqual(['one', 'two']);
  });

  test.each([
    ['# H', 'heading1'],
    ['## H', 'heading2'],
    ['### H', 'heading3'],
    ['- item', 'bulleted_list'],
    ['* item', 'bulleted_list'],
    ['1. item', 'numbered_list'],
    ['1) item', 'numbered_list'],
    // A list from 7 keeps 7 as its `start` (`keepWrittenNumbers`).
    ['7) item', 'numbered_list'],
    ['> quote', 'quote'],
    ['- [ ] task', 'todo'],
    ['[x] task', 'todo'],
    ['---', 'divider'],
    ['***', 'divider'],
  ])('%s becomes %s', (line: string, type: string) => {
    expect(types(line)).toEqual([type]);
  });

  test('the prefix is stripped from the text', () => {
    expect(texts('## Title')).toEqual(['Title']);
    expect(texts('- item')).toEqual(['item']);
    expect(texts('- [x] done')).toEqual(['done']);
  });

  test('to-do checked state is read from the marker', () => {
    expect(blocksFromMarkdown('- [x] done')[0]?.checked).toBe(true);
    expect(blocksFromMarkdown('- [ ] open')[0]?.checked).toBe(false);
  });

  test('a heading prefix is matched longest-first', () => {
    expect(types('### deep')).toEqual(['heading3']);
    expect(texts('### deep')).toEqual(['deep']);
  });

  test('inline marks are parsed inside a block', () => {
    const blocks = blocksFromMarkdown('- **bold** item');

    expect(blocks[0]?.type).toBe('bulleted_list');
    expect(blocks[0]?.content[0]).toEqual({ text: 'bold', marks: ['bold'] });
  });

  test('indentation becomes depth', () => {
    expect(depths('- a\n  - b\n    - c')).toEqual([0, 1, 2]);
  });

  test('a tab counts as one level', () => {
    expect(depths('- a\n\t- b')).toEqual([0, 1]);
  });

  test('a fenced block becomes one code block, verbatim', () => {
    const blocks = blocksFromMarkdown('```\nconst a = **1**;\nline two\n```');

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('code');
    expect(blockText(blocks[0]!)).toBe('const a = **1**;\nline two');
  });

  test('an unterminated fence still yields its content', () => {
    const blocks = blocksFromMarkdown('```\nunclosed');

    expect(blocks[0]?.type).toBe('code');
    expect(blockText(blocks[0]!)).toBe('unclosed');
  });

  test('a realistic document round-trips into the right shapes', () => {
    const blocks = blocksFromMarkdown(
      ['# Title', '', 'Some **bold** prose.', '', '- one', '- two', '', '> quoted', '', '---'].join(
        '\n',
      ),
    );

    expect(blocks.map((b) => b.type)).toEqual([
      'heading1',
      'paragraph',
      'bulleted_list',
      'bulleted_list',
      'quote',
      'divider',
    ]);
  });
});

describe('callouts and toggles', () => {
  test('a quote whose first token is a bracketed icon is a callout', () => {
    const blocks = blocksFromMarkdown('> [!💡] remember this');

    expect(blocks[0]?.type).toBe('callout');
    expect(blocks[0]?.icon).toBe('💡');
    expect(blockText(blocks[0]!)).toBe('remember this');
  });

  test('a multi-code-point emoji survives intact', () => {
    // ⚠️ is U+26A0 plus a variation selector.
    expect(blocksFromMarkdown('> [!⚠️] careful')[0]?.icon).toBe('⚠️');
  });

  test('an icon that is not an emoji at all still names a callout', () => {
    expect(blocksFromMarkdown('> [!→] onwards')[0]).toMatchObject({
      type: 'callout',
      icon: '→',
    });
  });

  test('a quote that merely opens with an emoji is not a callout', () => {
    // The emoji is the user's text, not an icon, and reading it as one both
    // retyped the block and ate the character.
    const blocks = blocksFromMarkdown('> 🔥 hot take');

    expect(blocks[0]?.type).toBe('quote');
    expect(blockText(blocks[0]!)).toBe('🔥 hot take');
  });

  test('a plain quote stays a quote', () => {
    const blocks = blocksFromMarkdown('> just quoted');

    expect(blocks[0]?.type).toBe('quote');
    expect(blockText(blocks[0]!)).toBe('just quoted');
  });

  test('the toggle markers set the collapsed state', () => {
    expect(blocksFromMarkdown('- ▸ hidden')[0]).toMatchObject({
      type: 'toggle',
      collapsed: true,
    });
    expect(blocksFromMarkdown('- ▾ shown')[0]).toMatchObject({
      type: 'toggle',
      collapsed: false,
    });
    expect(blockText(blocksFromMarkdown('- ▸ hidden')[0]!)).toBe('hidden');
  });

  test('a plain bullet stays a bullet', () => {
    expect(blocksFromMarkdown('- ordinary')[0]?.type).toBe('bulleted_list');
  });

  test('an escaped marker is text, not a toggle', () => {
    // `- ▾` is the empty toggle, so a bullet whose text reads `▾` has to be
    // written some other way; `toMarkdown` escapes it.
    expect(blocksFromMarkdown('- \\\u25BE')[0]).toMatchObject({ type: 'bulleted_list' });
    expect(blockText(blocksFromMarkdown('- \\\u25BE')[0]!)).toBe('\u25BE');
  });

  test('inline marks still apply inside both', () => {
    expect(blocksFromMarkdown('> [!💡] a **b**')[0]?.content.at(-1)).toEqual({
      text: 'b',
      marks: ['bold'],
    });
    expect(blocksFromMarkdown('- ▾ a **b**')[0]?.content.at(-1)).toEqual({
      text: 'b',
      marks: ['bold'],
    });
  });

  test('both round-trip through toMarkdown', () => {
    const source = blocksFromMarkdown(
      ['> [!📌] pinned note', '- ▸ collapsed toggle', '- ▾ open toggle'].join('\n'),
    );
    const round = blocksFromMarkdown(toMarkdown({ blocks: source }));

    expect(round.map((b) => b.type)).toEqual(source.map((b) => b.type));
    expect(round.map(blockText)).toEqual(source.map(blockText));
    expect(round.map((b) => b.icon)).toEqual(source.map((b) => b.icon));
    expect(round.map((b) => b.collapsed)).toEqual(source.map((b) => b.collapsed));
  });
});

describe('images and tables', () => {
  test('a lone image line becomes an image block', () => {
    const blocks = blocksFromMarkdown('![a cat](https://a.test/cat.png)');

    expect(blocks[0]).toMatchObject({
      type: 'image',
      src: 'https://a.test/cat.png',
      alt: 'a cat',
    });
  });

  test('an unsafe image source stays literal text', () => {
    expect(blocksFromMarkdown('![x](javascript:alert(1))')[0]?.type).toBe('paragraph');
  });

  test('an image inside a sentence is not a block', () => {
    expect(blocksFromMarkdown('see ![x](https://a.test/x.png) here')[0]?.type).toBe('paragraph');
  });

  test('a GFM table becomes one table block', () => {
    const blocks = blocksFromMarkdown(['| a | b |', '| --- | --- |', '| c | d |'].join('\n'));

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('table');
    expect(blocks[0]?.rows?.map((row) => row.map(richToPlainText))).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  test('the alignment row is dropped, not read as content', () => {
    const rows = blocksFromMarkdown(['| a |', '| :---: |', '| b |'].join('\n'))[0]?.rows;

    expect(rows).toHaveLength(2);
  });

  test('cells keep their inline formatting', () => {
    const rows = blocksFromMarkdown(['| **bold** |', '| --- |', '| x |'].join('\n'))[0]?.rows;

    expect(rows?.[0]?.[0]).toEqual([{ text: 'bold', marks: ['bold'] }]);
  });

  test('an escaped pipe stays inside its cell', () => {
    const rows = blocksFromMarkdown(['| a \\| b | c |', '| --- | --- |'].join('\n'))[0]?.rows;

    expect(rows?.[0]?.map(richToPlainText)).toEqual(['a | b', 'c']);
  });

  test('a table ends where the pipes stop', () => {
    const blocks = blocksFromMarkdown(
      ['| a |', '| --- |', '| b |', '', 'after the table'].join('\n'),
    );

    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
  });

  test('two separated tables stay separate blocks', () => {
    const blocks = blocksFromMarkdown(
      ['| a |', '| --- |', '', 'gap', '', '| b |', '| --- |'].join('\n'),
    );

    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph', 'table']);
  });

  test('both round-trip through toMarkdown', () => {
    const source = blocksFromMarkdown(
      [
        '![alt text](https://a.test/x.png)',
        '',
        '| h1 | h2 |',
        '| --- | --- |',
        '| **a** | b |',
      ].join('\n'),
    );
    const round = blocksFromMarkdown(toMarkdown({ blocks: source }));

    expect(round.map((b) => b.type)).toEqual(['image', 'table']);
    expect(round[0]).toMatchObject({ src: 'https://a.test/x.png', alt: 'alt text' });
    expect(round[1]?.rows?.map((row) => row.map(richToPlainText))).toEqual([
      ['h1', 'h2'],
      ['a', 'b'],
    ]);
    expect(round[1]?.rows?.[1]?.[0]).toEqual([{ text: 'a', marks: ['bold'] }]);
  });
});

describe('round-trip fidelity', () => {
  const paragraph = (text: string): string => {
    const md = toMarkdown({ blocks: [createBlock('paragraph', text)] });
    return blockText(blocksFromMarkdown(md)[0]!);
  };

  test.each([
    '2 * 3 * 4',
    '# 1 in the docs',
    'snake_case_name',
    'a | b',
    'C:\\path\\to',
    '5 < 6 > 4',
    '- not a list',
    '> not a quote',
    '1. not a list',
    'a `backtick` and [brackets]',
    '~~~ and ***',
  ])('%s survives escaping unchanged', (text: string) => {
    // Output is parsed again by blocksFromMarkdown, so anything unescaped is
    // silently reinterpreted.
    expect(paragraph(text)).toBe(text);
  });

  test('a paragraph that looks like a heading stays a paragraph', () => {
    const md = toMarkdown({ blocks: [createBlock('paragraph', '# not a heading')] });

    expect(blocksFromMarkdown(md)[0]?.type).toBe('paragraph');
  });

  test('underline survives, rather than leaving junk characters behind', () => {
    const content = richSetMark(richFromPlainText('under'), 0, 5, 'underline', true);
    const back = blocksFromMarkdown(
      toMarkdown({ blocks: [{ ...createBlock('paragraph'), content }] }),
    );

    expect(blockText(back[0]!)).toBe('under');
    expect(back[0]?.content[0]?.marks).toEqual(['underline']);
  });

  test('a soft line break stays one block', () => {
    const back = blocksFromMarkdown(
      toMarkdown({ blocks: [createBlock('paragraph', 'line one\nline two')] }),
    );

    expect(back).toHaveLength(1);
    expect(blockText(back[0]!)).toBe('line one\nline two');
  });

  test('a literal trailing backslash is not read as a break', () => {
    const back = blocksFromMarkdown(
      toMarkdown({
        blocks: [createBlock('paragraph', 'ends with\\'), createBlock('paragraph', 'next')],
      }),
    );

    expect(back).toHaveLength(2);
    expect(blockText(back[0]!)).toBe('ends with\\');
  });

  test('code and table keep their depth', () => {
    const nested = blocksFromMarkdown(
      toMarkdown({
        blocks: [createBlock('paragraph', 'x'), createBlock('code', 'const a = 1;', 1)],
      }),
    );

    expect(nested.map((b) => b.depth)).toEqual([0, 1]);
    expect(blocksFromMarkdown('  | a |\n  | --- |')[0]?.depth).toBe(1);
  });

  test('a code block is never escaped, and comes back verbatim', () => {
    const source = 'const a = **not bold**; // 2 * 3';
    const back = blocksFromMarkdown(toMarkdown({ blocks: [createBlock('code', source)] }));

    expect(blockText(back[0]!)).toBe(source);
  });

  test('a callout icon that is not an emoji still round-trips', () => {
    const callout = { ...createBlock('callout', 'starred'), icon: '★' };
    const back = blocksFromMarkdown(toMarkdown({ blocks: [callout] }));

    expect(back[0]?.type).toBe('callout');
    expect(back[0]?.icon).toBe('★');
  });

  test('an escaped pipe stays inside its cell, and marks survive', () => {
    const source = blocksFromMarkdown('| **a** \\| b |\n| --- |');
    const back = blocksFromMarkdown(toMarkdown({ blocks: source }));
    const cell = back[0]?.rows?.[0]?.[0];

    expect(back[0]?.type).toBe('table');
    expect(richToPlainText(cell ?? [])).toBe('a | b');
    expect(cell?.[0]?.marks).toEqual(['bold']);
  });
});

/**
 * The property the clipboard depends on: `toMarkdown` output parsed again is
 * the document it came from. Each case below is a way the two used to disagree.
 */
describe('markdown round trip', () => {
  const round = (blocks: Block[]): Block[] => blocksFromMarkdown(toMarkdown({ blocks }));
  const only = (blocks: Block[]): Block => {
    const back = round(blocks);

    expect(back).toHaveLength(1);

    return back[0]!;
  };

  test('a code fence inside a code block does not end it', () => {
    const source = '```js\nx = 1\n```';

    expect(blockText(only([createBlock('code', source)]))).toBe(source);
  });

  test('a fence longer than the block is still what closes it', () => {
    const blocks = blocksFromMarkdown('````\n```\nx\n```\n````');

    expect(blocks).toHaveLength(1);
    expect(blockText(blocks[0]!)).toBe('```\nx\n```');
  });

  test('a link destination holding a paren survives', () => {
    const link = 'https://a.test/M_(planet)';
    const content = richSetLink(richFromPlainText('Mercury'), 0, 7, link);
    const block = only([{ ...createBlock('paragraph'), content }]);

    expect(blockText(block)).toBe('Mercury');
    expect(block.content[0]?.link).toBe(link);
  });

  test('an image source holding a paren survives', () => {
    const image = { ...createBlock('image'), src: 'https://a.test/a(1).png', alt: 'cat' };

    expect(only([image])).toMatchObject({
      type: 'image',
      src: 'https://a.test/a(1).png',
      alt: 'cat',
    });
  });

  test('an image alt holding a bracket survives', () => {
    const image = { ...createBlock('image'), src: 'https://a.test/x.png', alt: 'a ] b [c]' };

    expect(only([image]).alt).toBe('a ] b [c]');
  });

  test('a paragraph of dashes is not read back as a divider', () => {
    expect(only([createBlock('paragraph', '---')])).toMatchObject({ type: 'paragraph' });
    expect(blockText(only([createBlock('paragraph', '---')]))).toBe('---');
  });

  test.each(['-', '#', '>', '+', '1.', '---', '--- x'])(
    'a paragraph reading %s stays a paragraph',
    (text: string) => {
      const block = only([createBlock('paragraph', text)]);

      expect(block.type).toBe('paragraph');
      expect(blockText(block)).toBe(text);
    },
  );

  test.each([
    ['heading1', {}],
    ['heading2', {}],
    ['heading3', {}],
    ['quote', {}],
    ['bulleted_list', {}],
    ['numbered_list', {}],
    ['todo', { checked: true }],
    ['callout', { icon: '★' }],
    ['toggle', { collapsed: true }],
  ] as const)('an empty %s keeps its type', (type, extra) => {
    // The marker is written with nothing after it, and a marker that needs a
    // trailing space to be read back is a marker any trim silently destroys.
    expect(only([{ ...createBlock(type), ...extra }])).toMatchObject({ type, ...extra });
  });

  test.each(['\u25B8', '\u25BE'])('a bullet whose whole text is %s stays a bullet', (marker) => {
    // The empty toggle is written `- ▾`, so an unescaped marker in the text
    // of a bullet came back as a toggle with nothing in it at all.
    const block = only([createBlock('bulleted_list', marker)]);

    expect(block.type).toBe('bulleted_list');
    expect(blockText(block)).toBe(marker);
  });

  test.each(['\u25B8', '\u25BE'])('a toggle whose text opens with %s keeps both', (marker) => {
    const block = only([{ ...createBlock('toggle', `${marker} later`), collapsed: false }]);

    expect(block).toMatchObject({ type: 'toggle', collapsed: false });
    expect(blockText(block)).toBe(`${marker} later`);
  });

  test('italic after a word character survives', () => {
    const content = richSetMark(richFromPlainText('ChapterOne'), 7, 10, 'italic', true);
    const block = only([{ ...createBlock('paragraph'), content }]);

    expect(blockText(block)).toBe('ChapterOne');
    expect(block.content.at(-1)?.marks).toEqual(['italic']);
  });

  test('bold and italic on the same run survive together', () => {
    let content = richSetMark(richFromPlainText('ab'), 1, 2, 'bold', true);
    content = richSetMark(content, 1, 2, 'italic', true);

    const block = only([{ ...createBlock('paragraph'), content }]);

    expect(blockText(block)).toBe('ab');
    expect(block.content.at(-1)?.marks).toEqual(['bold', 'italic']);
  });

  test('a quote that starts with an emoji is not retyped as a callout', () => {
    const quote = createBlock('quote', '🔥 hot take');
    const block = only([quote]);

    expect(block.type).toBe('quote');
    expect(blockText(block)).toBe('🔥 hot take');
  });

  test.each(['💡', '→', '★', ']'])('a callout keeps the icon %s', (icon: string) => {
    const callout = { ...createBlock('callout', 'note'), icon };

    expect(only([callout])).toMatchObject({ type: 'callout', icon });
    expect(blockText(only([callout]))).toBe('note');
  });

  test('a paragraph past the inline scan limit still parses its markup', () => {
    // The scan used to bail out past a couple of thousand characters, leaving
    // the raw `**` in the text of any long paragraph.
    const long = 'x'.repeat(2100);
    const content = richSetMark(richFromPlainText(`${long}bold`), 2100, 2104, 'bold', true);
    const block = only([{ ...createBlock('paragraph'), content }]);

    expect(blockText(block)).toBe(`${long}bold`);
    expect(block.content.at(-1)).toEqual({ text: 'bold', marks: ['bold'] });
  });

  test('a long line of emphasis stays linear, not quadratic', () => {
    const started = performance.now();
    const runs = parseInlineMarkdown('**b** '.repeat(4000));

    // Two orders of magnitude off the ~40ms this takes, and well under the six
    // seconds it took when the cost of a span grew with the spans before it.
    expect(performance.now() - started).toBeLessThan(2000);
    expect(runs.filter((run) => run.marks?.includes('bold'))).toHaveLength(4000);
  });
});

describe('table rows that look like alignment', () => {
  test('a body row of dashes is content, not alignment', () => {
    const rows = blocksFromMarkdown(
      ['| name | value |', '| --- | --- |', '| a | --- |', '| --- | --- |'].join('\n'),
    )[0]?.rows;

    // Only the row after the header is alignment. `---` is a common "no value"
    // placeholder, and dropping it silently deleted a row of the table.
    expect(rows).toHaveLength(3);
    expect(rows?.[2]?.map(richToPlainText)).toEqual(['---', '---']);
  });

  test('the real alignment row is still dropped', () => {
    const rows = blocksFromMarkdown(['| a |', '| :---: |', '| b |'].join('\n'))[0]?.rows;

    expect(rows).toHaveLength(2);
  });

  test('lines that are nothing but alignment come back as text', () => {
    const blocks = blocksFromMarkdown('| --- | --- |');

    // Consuming them into nothing lost the user's content outright.
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('paragraph');
    expect(blockText(blocks[0]!)).toBe('| --- | --- |');
  });
});

describe('a span that reaches back is bounded work, not unbounded', () => {
  const nested = (n: number): string => '['.repeat(n) + '*a* '.repeat(n) + '](u)'.repeat(n);

  test('nested spans over one stretch grow linearly', () => {
    // Each closing delimiter used to drag the whole reach back and rebuild it,
    // so this shape was quadratic: 176KB took 47s inside the paste handler.
    // Measured as growth, best of three, as the other growth tests are: the
    // four-second stopwatch it replaced failed on a loaded machine with
    // nothing wrong. Eight times the nesting costs about 9 times as much now;
    // the parser before `0dcfc8f` measured 33 at a quarter of these sizes, and
    // a quadratic one only grows more at these. They are this large so the
    // short side takes ~13ms: at 100 levels it took ~2ms, and scheduling
    // jitter under the parallel suite pushed the ratio past the bound.
    const elapsed = (source: string): number => {
      let best = Infinity;

      for (let run = 0; run < 3; run += 1) {
        const started = performance.now();

        blocksFromMarkdown(source);
        best = Math.min(best, performance.now() - started);
      }

      return Math.max(best, 0.1);
    };
    const short = elapsed(nested(400));
    const long = elapsed(nested(3200));

    expect(long / short, `long ${Math.round(long)}ms vs short ${Math.round(short)}ms`).toBeLessThan(
      20,
    );
  });

  test('a genuinely long span still closes', () => {
    // The budget must stay well clear of anything a person would write: this
    // is one strikethrough wrapping 400 bold spans, about 3KB.
    const inner = Array.from({ length: 400 }, (_, i) => `**b${i}**`).join(' ');
    const runs = blocksFromMarkdown(`~~${inner}~~`)[0]!.content;

    expect(runs.some((run) => (run.marks ?? []).includes('strikethrough'))).toBe(true);
    expect(runs.map((run) => run.text).join('')).not.toContain('~~');
  });

  test('a long line of ordinary links keeps every one of them', () => {
    // The first bound was cumulative and never reset, so it latched: once the
    // SUM of ordinary reaches crossed it, every later span in the block
    // silently stopped closing and its markup stayed as text. Each link here
    // wraps 150 words, well past the window, so each one really does reach
    // back — which is what made the sum grow. Bounding each reach instead
    // leaves a document of any length alone.
    const passage = (n: number): string =>
      Array.from({ length: 150 }, (_, i) => (i % 2 === 1 ? `**w${i}**` : `w${i}`)).join(' ') +
      `](https://x.test/${n})`;
    const source = Array.from({ length: 20 }, (_, n) => `[${passage(n)}`).join(' sep ');

    const runs = blocksFromMarkdown(source)[0]!.content;

    expect(runs.every((run) => run.link !== undefined || run.text.trim() === 'sep')).toBe(true);
    expect(runs.map((run) => run.text).join('')).not.toContain('](https://x.test/');
  });

  test.each([200, 417, 500, 660])('a span wrapping %i formatted pairs still closes', (n) => {
    // Two bounds have been tried here and both were wrong in the same way: a
    // cumulative one that latched, then a per-span ceiling of 800 runs that
    // refused any span past it outright, dropping the mark and leaving the raw
    // delimiters in the text. Neither bought anything measurable. What limits
    // the reach is INLINE_SPAN_LIMIT, which counts characters.
    //
    // Trimmed so the closing `~~` is not preceded by a space, which GFM's
    // flanking rule makes a non-closer. Untrimmed, this measured flanking
    // rather than reach, and would have passed whatever the reach was.
    const runs = blocksFromMarkdown(`~~${'*ab* '.repeat(n).trim()}~~`)[0]!.content;

    expect(runs.filter((run) => (run.marks ?? []).includes('strikethrough')).length).toBe(
      n * 2 - 1,
    );
    expect(runs.map((run) => run.text).join('')).not.toContain('~~');
  });

  test('the limit that does apply is characters, not runs', () => {
    // 1320 runs inside the character limit closes; one single run past it does
    // not. A run-count ceiling would have had these the other way round.
    // Trimmed for the same reason as above: a trailing space would stop both
    // of these closing regardless of length, so the character limit -- the
    // thing under test -- would not be what decided either one.
    const many = blocksFromMarkdown(`~~${'*ab* '.repeat(660).trim()}~~`)[0]!.content;
    const long = blocksFromMarkdown(`~~${'x '.repeat(1100).trim()}~~`)[0]!.content;

    expect(many.some((run) => (run.marks ?? []).includes('strikethrough'))).toBe(true);
    expect(long.some((run) => (run.marks ?? []).includes('strikethrough'))).toBe(false);
  });

  test('ordinary documents never reach the budget at all', () => {
    const links = Array.from({ length: 500 }, (_, i) => `[l${i}](https://a.test/${i})`).join(' ');
    const started = performance.now();
    const runs = blocksFromMarkdown(links)[0]!.content;

    expect(runs.filter((run) => run.link).length).toBe(500);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('a backslash before a triangle', () => {
  test('is a literal backslash in ordinary imported Markdown', () => {
    // `\▾` is not an escape any CommonMark reader honours, so eating the
    // backslash destroyed a real one that no round trip could bring back.
    const runs = blocksFromMarkdown('press \\▾ to expand')[0]!.content;

    expect(runs.map((run) => run.text).join('')).toBe('press \\▾ to expand');
  });

  test('is an escape at the head of a bullet, where the writer emits one', () => {
    const block = blocksFromMarkdown('- \\▾ collapsed')[0]!;

    expect(block.type).toBe('bulleted_list');
    expect(block.content.map((run) => run.text).join('')).toBe('▾ collapsed');
  });

  test('an unescaped triangle there still means a toggle', () => {
    expect(blocksFromMarkdown('- ▾ collapsed')[0]!.type).toBe('toggle');
  });

  test('ASCII escapes are unaffected', () => {
    expect(
      blocksFromMarkdown('\\* not italic \\*')[0]!
        .content.map((r) => r.text)
        .join(''),
    ).toBe('* not italic *');
  });
});

describe('a destination that holds its own "]("', () => {
  const href = (source: string): string | undefined =>
    blocksFromMarkdown(source)[0]?.content.find((run) => run.link)?.link;

  test.each(['https://www.google.com/search?q=[foo](bar)', 'https://a.test/x?ids[](1)'])(
    'round-trips through the angle-bracket form: %s',
    (url) => {
      // The writer emits these in angle brackets; the reader used to resolve the
      // inner `[foo](bar)` as a link of its own and hand back a different,
      // still-valid-looking URL.
      expect(href(`[see](<${url}>)`)).toBe(url);
    },
  );

  // The cases above pass whatever the reader does with the inner pair, because
  // `sanitizeUrl` refuses `bar` and `1`. With a URL it accepts, the inner pair
  // was read as a link of its own once the plain rule stopped matching at the
  // outer `[` -- and the outer link came back pointing somewhere else.
  test.each([
    'https://x.test/?q=[foo](https://y.test/)',
    'https://www.google.com/search?q=[docs](example.com)',
    'https://x.test/?q=[**a**](https://y.test/)z',
  ])('even when the inner pair would be a link of its own: %s', (url) => {
    expect(href(`[see](<${url}>)`)).toBe(url);
    expect(
      blocksFromMarkdown(`[see](<${url}>)`)[0]!
        .content.map((r) => r.text)
        .join(''),
    ).toBe('see');
  });
});

describe('a destination carrying many "](" pairs', () => {
  const url = (n: number): string =>
    'https://x.test/q?z=' + Array.from({ length: n }, (_, i) => `[${i}](p${i})`).join('');
  const href = (source: string): string | undefined =>
    blocksFromMarkdown(source)[0]?.content.find((run) => run.link)?.link;

  test.each([1, 7, 8, 12, 40])('parses with %i of them', (n) => {
    // Enumerating candidate openers needed a bound, and past it the link was
    // not merely mis-resolved but lost outright, leaving the raw Markdown as
    // visible block text. The opener is computed now, so there is no cliff.
    expect(href(`[see](<${url(n)}>)`)).toBe(url(n));
  });

  test('and survives a serializer round trip', () => {
    const source = toMarkdown({
      blocks: [{ id: 'p', type: 'paragraph', depth: 0, content: [{ text: 'see', link: url(12) }] }],
    });

    expect(href(source)).toBe(url(12));
  });
});

describe('a GFM delimiter row as GFM actually defines it', () => {
  /**
   * The cell is `-` one or more times with optional colons. Requiring three
   * turned the compact spellings -- what someone typing a table by hand
   * reaches for, and what several generators emit -- into a paragraph of pipes,
   * while the README promises GFM tables paste as tables.
   */
  test.each([
    ['single hyphens', '| - | - |'],
    ['two hyphens', '| -- | -- |'],
    ['three, as before', '| --- | --- |'],
    ['left and right alignment, compact', '|:-|-:|'],
    ['centred', '| :---: | --- |'],
    ['no padding', '|-|-|'],
  ])('%s makes a table', (_name, divider) => {
    const blocks = blocksFromMarkdown(`| a | b |\n${divider}\n| c | d |`);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('table');
    expect(blocks[0]?.rows?.[1]?.[1]).toEqual([{ text: 'd' }]);
  });

  test('a row of pipes that is not a delimiter is still not a table', () => {
    const blocks = blocksFromMarkdown('| a | b |\n| c | d |');

    expect(blocks.every((one) => one.type !== 'table')).toBe(true);
  });
});

describe('an escaped character in a link destination is that character', () => {
  /**
   * Rules are matched against a projection in which an escaped character is a
   * placeholder, so that it can never be read as a delimiter -- and the link
   * rule took its href from that projection, placeholder and all. CommonMark
   * reads `\(` in a destination as `(`; the href came out with `%00` in its
   * place, which is a link to a page that does not exist.
   */
  const href = (source: string): string | undefined =>
    blocksFromMarkdown(source)[0]?.content.find((run) => run.link)?.link;

  test.each([
    [
      '[Mercury](https://en.wikipedia.org/wiki/Mercury_\\(planet\\))',
      'https://en.wikipedia.org/wiki/Mercury_(planet)',
    ],
    ['[x](https://a.test/snake\\_case)', 'https://a.test/snake_case'],
    ['[x](<https://a.test/a\\>b>)', 'https://a.test/a%3Eb'],
    ['[x](https://a.test/?q=a\\\\b)', 'https://a.test/?q=a\\b'],
  ])('%s', (source, expected) => {
    expect(href(source)).toBe(expected);
  });

  test('the label keeps its text, and the escape is still not a delimiter', () => {
    expect(blocksFromMarkdown('[a](https://a.test/\\*x\\*)')[0]?.content).toEqual([
      { text: 'a', link: 'https://a.test/*x*' },
    ]);
  });

  test('a backslash that escapes nothing stays', () => {
    expect(href('[x](https://a.test/?q=a\\b)')).toBe('https://a.test/?q=a\\b');
  });
});

describe('a long line on which no rule fires stays linear', () => {
  /**
   * The text the rules match against is cut only behind runs that a firing
   * rule has folded and parked, so on a line where nothing ever fires it grew
   * to the whole line, and every closer's test sliced it afresh:
   * `'*b '.repeat(80000)` took 4.4 seconds. Each `*`, `>` or `)` there is a
   * closer that closes nothing.
   *
   * Measured as growth rather than against a stopwatch: four times the line
   * should cost about four times as much. Unfixed these ratios were near 50;
   * fixed they sit near 4. The best of three runs, as the HTML growth tests do,
   * so one stalled run cannot decide it.
   *
   * `>` and `)` rather than the finding's `*`, though `*b ` was fixed by the
   * same change (1.8 s to 0.4 s at 80,000 repeats): every `*` also runs the
   * emphasis patterns across the whole rule window, a linear cost large enough
   * that its unfixed ratio, about 16, sat too close to the bound to pin it on
   * a loaded machine. The cheaper closers leave only the growth to measure.
   */
  function elapsed(source: string): number {
    let best = Infinity;

    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();

      parseInlineMarkdown(source);
      best = Math.min(best, performance.now() - started);
    }

    return Math.max(best, 0.1);
  }

  test.each(['<b> ', '(b) '])('%j repeated', (unit) => {
    const n = 20000;
    const short = elapsed(unit.repeat(n));
    const long = elapsed(unit.repeat(4 * n));

    expect(long / short, `long ${Math.round(long)}ms vs short ${Math.round(short)}ms`).toBeLessThan(
      10,
    );
  });

  test('and still reads what it holds', () => {
    // Folding is a layout: the text and every span that does close survive it.
    const line = `${'<b> '.repeat(2000)}**x**${' *b'.repeat(2000)} [l](https://a.test/)`;
    const runs = parseInlineMarkdown(line);

    expect(richToPlainText(runs)).toBe(`${'<b> '.repeat(2000)}x${' *b'.repeat(2000)} l`);
    expect(runs.filter((run) => run.marks?.includes('bold'))).toEqual([
      { text: 'x', marks: ['bold'] },
    ]);
    expect(runs.at(-1)).toEqual({ text: 'l', link: 'https://a.test/' });
  });

  test('a span opened before the folded stretch still closes over it', () => {
    // A full window is kept, so a `~~` a rule can still reach is never folded
    // away from its closer.
    const inner = '<b> '.repeat(400).trim();
    const runs = parseInlineMarkdown(`${'<b> '.repeat(3000)}~~${inner}~~`);

    expect(runs.at(-1)).toEqual({ text: inner, marks: ['strikethrough'] });
  });
});

describe('a pipe in a link destination in a table cell', () => {
  test('an escaped pipe is part of the URL, not the end of the cell', () => {
    const [table] = blocksFromMarkdown(
      '| [a](https://x.test/a\\|b) | h |\n| --- | --- |\n| c | d |',
    );

    expect(table?.rows?.[0]).toEqual([
      [{ text: 'a', link: 'https://x.test/a|b' }],
      [{ text: 'h' }],
    ]);
  });
});

describe('a backtick in a link destination', () => {
  /**
   * A backtick that begins inside a destination opens nothing:
   * CommonMark parses the destination when its `]` is reached, so the
   * backtick is part of the URL. Read bare, `[a](https://x.test/?q=`) and
   * `code`` is a link and then the code `code` -- see "a backtick that begins
   * inside a link destination" below. The writer escapes it anyway; that is
   * correct and costs nothing, since the reader resolves the escape, and it is
   * what these tests pin.
   */
  test('is escaped by the writer, and reads back as the same link', () => {
    const block: Block = {
      ...createBlock('paragraph'),
      content: [
        { text: 'a', link: 'https://x.test/?q=`' },
        { text: ' and ' },
        { text: 'code', marks: ['code'] },
      ],
    };
    const markdown = toMarkdown({ blocks: [block] });

    expect(markdown).toBe('[a](https://x.test/?q=\\`) and `code`');
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(block.content);
  });

  test('reads back from the angle-bracketed form too', () => {
    // In the query, where the URL parser leaves a backtick alone; in the path
    // it is percent-encoded before the writer ever sees it.
    expect(blocksFromMarkdown('[a](<https://x.test/?q=(\\`)>) `c`')[0]?.content).toEqual([
      { text: 'a', link: 'https://x.test/?q=(`)' },
      { text: ' ' },
      { text: 'c', marks: ['code'] },
    ]);
  });
});

describe('a code span keeps what CommonMark keeps', () => {
  /**
   * The cases of this branch's code-span suite that `main`'s reader shares.
   * Straight through `parseInlineMarkdown`: a block reader would trim the
   * spaces before the span rules were ever asked.
   */
  test.each([
    ['an escaped backtick opens nothing', '\\`a`', [{ text: '`a`' }]],
    [
      'content of nothing but spaces keeps its padding',
      'a `  ` b',
      [{ text: 'a ' }, { text: '  ', marks: ['code'] }, { text: ' b' }],
    ],
    ['so does a span that is the whole line', '`  `', [{ text: '  ', marks: ['code'] }]],
  ])('%s', (_name, source, expected) => {
    expect(parseInlineMarkdown(source)).toEqual(expected);
  });
});

describe('a plain destination never begins with "<"', () => {
  /**
   * CommonMark's plain destination "does not start with `<`": a `<` there opens
   * the bracketed form, and a bracketed form that fails is no link at all. The
   * reader took the plain form at the first `)` instead, so the angled
   * destination the writer emits for any URL holding a paren -- here what
   * `sanitizeUrl` makes of `mailto:a@x.test?subject=Re: (draft)` -- closed
   * early, became `https://%3Cmailto:…` and left `>)` in the text.
   */
  const runs = (source: string) => blocksFromMarkdown(source)[0]?.content;

  test('a mailto destination holding a paren reads back whole', () => {
    expect(runs('[call](<mailto:a@x.test?subject=Re:%20(draft)>)')).toEqual([
      { text: 'call', link: 'mailto:a@x.test?subject=Re:%20(draft)' },
    ]);
  });

  test('so does any bracketed destination with a ")" before its ">"', () => {
    expect(runs('[a](<mailto:a@x.test?s=)>)')).toEqual([
      { text: 'a', link: 'mailto:a@x.test?s=)' },
    ]);
  });

  test('and the writer’s own output survives the trip', () => {
    const block: Block = {
      ...createBlock('paragraph'),
      content: [{ text: 'call', link: 'mailto:a@x.test?subject=Re:%20(draft)' }],
    };
    const markdown = toMarkdown({ blocks: [block] });

    expect(markdown).toBe('[call](<mailto:a@x.test?subject=Re:%20(draft)>)');
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(block.content);
  });

  test('a bracketed form that never closes is not a plain link either', () => {
    // `<u` reads as userinfo in front of the host `x.test`, so `sanitizeUrl`
    // accepts it, and the plain rule made this a link to `https://%3Cu@x.test/`.
    expect(parseInlineMarkdown('[a](<u@x.test)')).toEqual([{ text: '[a](<u@x.test)' }]);
  });

  test('an escaped "<" is a plain destination’s first character like any other', () => {
    // An escaped `<` opens no bracketed form, so CommonMark reads it as the
    // start of a plain destination. The href is re-read from the content when a
    // destination holds an escape, and the content holds the `<` itself: asked
    // there which form this was, the reader took the angled one and sliced off
    // a character at each end -- `https://u@x.tes/`, a link to another host.
    // Read as content, a destination with no scheme names no host at all
    // (`sanitizeReadUrl`): the span stays the text it was, every character.
    expect(parseInlineMarkdown('[a](\\<u@x.test)')).toEqual([{ text: '[a](<u@x.test)' }]);
    expect(parseInlineMarkdown('[a](\\<u@x.test/p)')).toEqual([{ text: '[a](<u@x.test/p)' }]);
  });

  test('an escape inside a bracketed destination still reads as one', () => {
    // The other side of the same question: the angled form, with an escape in
    // it, keeps its brackets out of the URL.
    expect(parseInlineMarkdown('[a](<https://x.test/a\\>b>)')).toEqual([
      { text: 'a', link: 'https://x.test/a%3Eb' },
    ]);
  });

  test('the "](<" that opens nothing does not hide a link after it', () => {
    // The first `](` in reach is not where a plain destination can open when a
    // `<` follows it, so the later one is the link.
    expect(parseInlineMarkdown('[a](<x[b](https://y.test/)')).toEqual([
      { text: '[a](<x' },
      { text: 'b', link: 'https://y.test/' },
    ]);
  });
});

describe('a backtick that begins inside a link destination', () => {
  /**
   * A destination is parsed from the input when its `]` is reached, so a
   * backtick in it is part of the URL and opens no code span -- in cmark and
   * commonmark.js `[a](https://x.test/?q=`) and `code`` is a link followed by
   * the code `code`. The reader paired the destination's backtick with the next
   * one in the line, swallowed the link's `)` into a span and left the
   * remaining backtick literal. A destination that does not close is no
   * destination.
   *
   * Not covered, and not what this reader does: in CommonMark a span that
   * opens in the link TEXT wins over the link (`[foo`](/uri)``, its own
   * example). This reader makes the link, with the backtick in its text. The
   * writer never emits that shape -- it escapes a backtick in text -- so it
   * only reaches foreign Markdown.
   */
  const runs = (source: string) => parseInlineMarkdown(source);

  test('a pair of them is part of the URL too, not a code span inside it', () => {
    // The code rule fired at the second backtick, while the destination was
    // still open, and took both backticks out of the URL: `?q=x`.
    expect(runs('[t](https://a.test/?q=`x`)')).toEqual([
      { text: 't', link: 'https://a.test/?q=`x`' },
    ]);
    expect(runs('[t](<https://a.test/?q=`x`>)')).toEqual([
      { text: 't', link: 'https://a.test/?q=`x`' },
    ]);
  });

  test('a pair in a destination that never closes is still code', () => {
    expect(runs('[t](https://a.test/?q=`x` y')).toEqual([
      { text: '[t](https://a.test/?q=' },
      { text: 'x', marks: ['code'] },
      { text: ' y' },
    ]);
  });

  test('in a plain destination it is part of the URL', () => {
    expect(runs('[a](https://x.test/?q=`) and `code`')).toEqual([
      { text: 'a', link: 'https://x.test/?q=`' },
      { text: ' and ' },
      { text: 'code', marks: ['code'] },
    ]);
  });

  test('in a bracketed destination too', () => {
    expect(runs('[a](<https://x.test/?q=`>) and `code`')).toEqual([
      { text: 'a', link: 'https://x.test/?q=`' },
      { text: ' and ' },
      { text: 'code', marks: ['code'] },
    ]);
  });

  test('right after the "(" as anywhere else', () => {
    expect(runs('[a](/x?q=`) `b`')).toEqual([
      { text: 'a', link: '/x?q=`' },
      { text: ' ' },
      { text: 'b', marks: ['code'] },
    ]);
  });

  test('a destination that a space has already ended is not one', () => {
    expect(runs('[a](x `b`)')).toEqual([
      { text: '[a](x ' },
      { text: 'b', marks: ['code'] },
      { text: ')' },
    ]);
  });

  test('a destination that never closes holds nothing literal', () => {
    expect(runs('[a](https://x.test/?q=`b` c')).toEqual([
      { text: '[a](https://x.test/?q=' },
      { text: 'b', marks: ['code'] },
      { text: ' c' },
    ]);
  });

  test('the writer’s escaped spelling still reads the same', () => {
    expect(runs('[a](https://x.test/?q=\\`) and `code`')).toEqual(
      runs('[a](https://x.test/?q=`) and `code`'),
    );
  });

  /**
   * Measured as growth, best of three, as the other growth tests here are:
   * eight times the line should cost about eight times as much.
   *
   * A backtick that is part of a URL is an escaped character to the rules, and
   * reading one back out of a destination used to fold the unparsed tail of
   * the line into the runs -- for every link candidate, including the ones
   * `sanitizeUrl` refuses. Nothing then folded it away again, so on a line of
   * `[a](x\`)`, the writer's own spelling, every `)` joined the whole line:
   * 5,000 repeats took 27 ms and 20,000 took 318. Making the bare backtick
   * literal sent `[a](x`)` down the same path. Unfixed the 8x ratio is about
   * 30; fixed it sits near 8.
   */
  const elapsed = (source: string): number => {
    let best = Infinity;

    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();

      parseInlineMarkdown(source);
      best = Math.min(best, performance.now() - started);
    }

    return Math.max(best, 0.1);
  };

  test.each([
    ['a refused link holding a bare backtick', (n: number) => '[a](x`)'.repeat(n)],
    ['a refused link holding an escaped one', (n: number) => '[a](x\\`)'.repeat(n)],
    ['one destination of many backticks', (n: number) => `[a](${'x`'.repeat(n)})`],
  ])(
    '%s, repeated, stays linear',
    (_name, line) => {
      const n = 5000;
      const short = elapsed(line(n));
      const long = elapsed(line(8 * n));

      expect(
        long / short,
        `long ${Math.round(long)}ms vs short ${Math.round(short)}ms`,
      ).toBeLessThan(20);
      // About 2 s here and over 5 s on a shared CI runner: the time a growth
      // test needs, as the others have it, not vitest's 5 s default.
    },
    60_000,
  );
});

describe('an escaped character in a link destination is that character', () => {
  /**
   * CommonMark lets a backslash escape any ASCII punctuation in a
   * destination. The reader honoured only the characters its own writer
   * protects in prose, so `\$` and `\@` kept their backslashes in the href.
   */
  const href = (source: string): string | undefined =>
    blocksFromMarkdown(source)[0]?.content.find((run) => run.link)?.link;

  test.each([
    [
      '[Mercury](https://en.wikipedia.org/wiki/Mercury_\\(planet\\))',
      'https://en.wikipedia.org/wiki/Mercury_(planet)',
    ],
    ['[x](https://a.test/snake\\_case)', 'https://a.test/snake_case'],
    ['[x](<https://a.test/a\\>b>)', 'https://a.test/a%3Eb'],
    ['[x](https://a.test/?q=a\\\\b)', 'https://a.test/?q=a\\b'],
    ['[x](https://a.test/?q=a\\$b)', 'https://a.test/?q=a$b'],
    ['[x](https://a.test/?q=a\\$b&c=\\@d)', 'https://a.test/?q=a$b&c=@d'],
    // An escaped backslash is a backslash, and does not escape what follows.
    ['[x](https://a.test/?q=a\\\\$b)', 'https://a.test/?q=a\\$b'],
  ])('%s', (source, expected) => {
    expect(href(source)).toBe(expected);
  });

  test('a backslash that escapes nothing stays', () => {
    expect(href('[x](https://a.test/?q=a\\b)')).toBe('https://a.test/?q=a\\b');
  });

  // `$` opens a formula, so `\$` is a literal dollar in prose, as the writer
  // escapes one (the README's Math section).
  test('in prose an escaped dollar is a dollar', () => {
    expect(richToPlainText(parseInlineMarkdown('cost \\$5'))).toBe('cost $5');
  });
});

describe('every line break is a newline', () => {
  /**
   * Plain text from Windows carries `\r\n`, and a lone `\r` is a break too.
   * One left in the model was a character the caret stepped over and the
   * writer emitted as a hard break.
   */
  test.each([
    ['a\r\nb', 'a\nb'],
    ['a\rb', 'a\nb'],
    ['a\r\n\r\nb\r', 'a\n\nb\n'],
    ['plain', 'plain'],
  ])('%j', (input, expected) => {
    expect(normalizeLineBreaks(input)).toBe(expected);
  });

  test('the reader folds them, block and inline', () => {
    expect(texts('one\r\ntwo\rthree')).toEqual(['one', 'two', 'three']);
    expect(parseInlineMarkdown('a\r\nb')).toEqual([{ text: 'a\nb' }]);
  });
});

describe('a backtick fence has no backtick in its info string', () => {
  /**
   * ```` ```npm install``` ```` on a line of its own is how Slack and Discord
   * write inline code. Read as an opening fence, the line's text was dropped
   * as an info string and every line after it became one code block. A
   * backtick fence's info string may not contain a backtick (CommonMark), so
   * the line is a paragraph with a code span.
   */
  test('the chat idiom is a code span, and the lines after it are prose', () => {
    expect(blocksFromMarkdown('```npm install```\nthen run it\n- and this')).toEqual([
      expect.objectContaining({
        type: 'paragraph',
        content: [{ text: 'npm install', marks: ['code'] }],
      }),
      expect.objectContaining({ type: 'paragraph', content: [{ text: 'then run it' }] }),
      expect.objectContaining({ type: 'bulleted_list', content: [{ text: 'and this' }] }),
    ]);
  });

  test.each(['```a`', '````a`', '``` js `x`'])('%j opens no fence', (line) => {
    expect(types(`${line}\nb`)).toEqual(['paragraph', 'paragraph']);
  });

  test('an info string without a backtick still opens one', () => {
    expect(blocksFromMarkdown('```js\nconst a = 1;\n```\nafter')).toEqual([
      expect.objectContaining({ type: 'code', content: [{ text: 'const a = 1;' }] }),
      expect.objectContaining({ type: 'paragraph', content: [{ text: 'after' }] }),
    ]);
  });

  test('the typed rule asks the same of the text after the caret', () => {
    expect(matchInputRule('```', '```')?.type).toBe('code');
    expect(matchInputRule('```', '```js\nx`y')?.type).toBe('code');
    expect(matchInputRule('```', '```npm install```')).toBeNull();
    expect(matchInputRule('```', '```a`b\nc')).toBeNull();
  });
});

describe("a finished code span's dollar is code to a formula", () => {
  const atom = '\uFFFC';

  // Audit round 2: the span's `$` stayed a `$` to the rules, and against the
  // opener of a formula straight after it read as `$$`.
  test('a formula straight after a code span ending in a dollar is a formula', () => {
    expect(parseInlineMarkdown('`x$`$y$')).toEqual([
      { text: 'x$', marks: ['code'] },
      { text: atom, math: 'y' },
    ]);
    expect(parseInlineMarkdown('<code>$</code>$y$ z')).toEqual([
      { text: '$', marks: ['code'] },
      { text: atom, math: 'y' },
      { text: ' z' },
    ]);
  });

  test('a $$ that is not code still opens no inline formula', () => {
    expect(parseInlineMarkdown('x$$y$')).toEqual([{ text: 'x$$y$' }]);
  });

  test("the span's dollars open nothing and are not reached back over", () => {
    expect(parseInlineMarkdown('`$a`,$b$')).toEqual([
      { text: '$a', marks: ['code'] },
      { text: ',' },
      { text: atom, math: 'b' },
    ]);
    expect(parseInlineMarkdown('\\$b `a$`c$')).toEqual([
      { text: '$b ' },
      { text: 'a$', marks: ['code'] },
      { text: 'c$' },
    ]);
  });

  // A backtick that begins inside a destination is the URL's own character,
  // as in CommonMark (inline-rules.ts: "A span whose opening run is inside a
  // link destination is part of the URL"), so no code span forms there and
  // the `$` between two of them is the URL's too -- in the path and in the
  // host alike. The formula after the link is still a formula.
  test('a link destination holding a dollar between backticks keeps its dollar', () => {
    expect(parseInlineMarkdown('[x](https://a.test/`$`) $y$')).toEqual([
      { text: 'x', link: 'https://a.test/%60$%60' },
      { text: ' ' },
      { text: atom, math: 'y' },
    ]);
    expect(parseInlineMarkdown('[x](https://`$`.test/)')).toEqual([
      { text: 'x', link: 'https://`$`.test/' },
    ]);
  });

  // Audit round 3: a formula closed inside an angled destination, and its
  // atom, read back as a code span's `$`, made a link to
  // `https://a.test/p%20q%20$`. A formula is no URL's characters: where the
  // angled destination never closes there is no link and the formula
  // stands; where it does close, the destination holds a space in the
  // angled form (CommonMark, and `inOpenDestination`), so no formula closes
  // inside it and the URL is the text as written -- never an atom.
  test('a formula inside an angled destination is no part of a URL', () => {
    expect(parseInlineMarkdown('[x](<https://a.test/p q $y$')).toEqual([
      { text: '[x](<https://a.test/p q ' },
      { text: atom, math: 'y' },
    ]);
    expect(parseInlineMarkdown('[x](<https://a.test/p q $y$>)')).toEqual([
      { text: 'x', link: 'https://a.test/p%20q%20$y$' },
    ]);
    expect(parseInlineMarkdown('[x](<https://a.test/p q `$`>)')).toEqual([
      { text: 'x', link: 'https://a.test/p%20q%20%60$%60' },
    ]);
    // The character a code span's `$` is projected to is the text's own
    // where the text holds it: the href is read from the content.
    expect(parseInlineMarkdown('[x](https://a.test/\uFFFF)')).toEqual([
      { text: 'x', link: 'https://a.test/%EF%BF%BF' },
    ]);
  });
});

/** Each block as its type and what it shows: an image its source, else its text. */
const shown = (markdown: string): Array<readonly [string, number, string]> =>
  blocksFromMarkdown(markdown).map((block) => [
    block.type,
    block.depth,
    block.type === 'image' ? `${block.alt ?? ''}@${block.src ?? ''}` : blockText(block),
  ]);

describe('a relative destination is no host (CB1)', () => {
  test('a file name links nowhere, and the span stays the text it was', () => {
    const blocks = blocksFromMarkdown(
      'See [the guide](README.md), [setup](setup.py), [download](release.zip) and ![logo](logo.png)',
    );

    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.content.some((run) => run.link !== undefined)).toBe(false);
    expect(blockText(blocks[0]!)).toBe(
      'See [the guide](README.md), [setup](setup.py), [download](release.zip) and ![logo](logo.png)',
    );
  });

  test('an image line with a relative source is no image either', () => {
    expect(shown('![logo](logo.png)')).toEqual([['paragraph', 0, '![logo](logo.png)']]);
  });

  test('absolute, site-relative and in-page destinations still link', () => {
    expect(parseInlineMarkdown('[a](https://a.test/) [b](/b) [c](#c)')).toEqual([
      { text: 'a', link: 'https://a.test/' },
      { text: ' ' },
      { text: 'b', link: '/b' },
      { text: ' ' },
      { text: 'c', link: '#c' },
    ]);
  });
});

describe('an image inside a line is an image (CB2)', () => {
  test('a badge in a sentence cuts the paragraph, as an inline <img> does', () => {
    expect(shown('Build ![ci](https://ci.test/badge.png) passing')).toEqual([
      ['paragraph', 0, 'Build'],
      ['image', 0, 'ci@https://ci.test/badge.png'],
      ['paragraph', 0, 'passing'],
    ]);
  });

  test('two images on a line are two images, with no "!" invented', () => {
    expect(shown('![a](https://i.test/a.png) ![b](https://i.test/b.png)')).toEqual([
      ['image', 0, 'a@https://i.test/a.png'],
      ['image', 0, 'b@https://i.test/b.png'],
    ]);
  });

  test('a linked badge is its picture', () => {
    expect(shown('[![ci](https://ci.test/b.png)](https://ci.test/)')).toEqual([
      ['image', 0, 'ci@https://ci.test/b.png'],
    ]);
    expect(shown('Status: [![ci](https://ci.test/b.png)](https://ci.test/) ok')).toEqual([
      ['paragraph', 0, 'Status:'],
      ['image', 0, 'ci@https://ci.test/b.png'],
      ['paragraph', 0, 'ok'],
    ]);
  });

  test('a badge whose link is relative is its picture too (VR1)', () => {
    // A link refused as no host leaves its span as text, but the picture it
    // held is still a picture: no "[" and "](LICENSE)" either side of it.
    expect(shown('[![a](https://a.test/b.png)](CONTRIBUTING.md)')).toEqual([
      ['image', 0, 'a@https://a.test/b.png'],
    ]);
    expect(
      shown(
        '[![npm](https://img.shields.io/npm/v/x.svg)](https://npmjs.com/package/x) ' +
          '[![License](https://img.shields.io/badge/l-MIT-blue.svg)](LICENSE)',
      ),
    ).toEqual([
      ['image', 0, 'npm@https://img.shields.io/npm/v/x.svg'],
      ['image', 0, 'License@https://img.shields.io/badge/l-MIT-blue.svg'],
    ]);
    expect(shown('- see [![a](https://a.test/b.png)](<docs/a b.md>) now')).toEqual([
      ['bulleted_list', 0, 'see now'],
      ['image', 1, 'a@https://a.test/b.png'],
    ]);
    // A label holding more than the picture is a link like any other, and an
    // escaped bracket opens nothing.
    expect(shown('[![a](https://a.test/b.png) more](LICENSE)')).toEqual([
      ['paragraph', 0, '['],
      ['image', 0, 'a@https://a.test/b.png'],
      ['paragraph', 0, 'more](LICENSE)'],
    ]);
    expect(shown('\\[![a](https://a.test/b.png)](LICENSE)')).toEqual([
      ['paragraph', 0, '['],
      ['image', 0, 'a@https://a.test/b.png'],
      ['paragraph', 0, '](LICENSE)'],
    ]);
  });

  test('a list item of many pictures is joined in linear time (VR-P3-1)', () => {
    expect(
      growth(
        (size) => blocksFromMarkdown(`- ${'*x* ![a](https://a.test/b.png) '.repeat(size)}`),
        250,
      ),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  test('a list item keeps its text whole and the picture goes inside it', () => {
    expect(shown('- a ![x](https://i.test/x.png) b')).toEqual([
      ['bulleted_list', 0, 'a b'],
      ['image', 1, 'x@https://i.test/x.png'],
    ]);
    expect(shown('## a ![x](https://i.test/x.png) b')).toEqual([
      ['heading2', 0, 'a b'],
      ['image', 0, 'x@https://i.test/x.png'],
    ]);
  });

  test('a span around the picture is read where it stands', () => {
    const blocks = blocksFromMarkdown('*a ![x](https://i.test/x.png) b*');

    expect(blocks.map((block) => block.content)).toEqual([
      [{ text: 'a', marks: ['italic'] }],
      [],
      [{ text: 'b', marks: ['italic'] }],
    ]);
  });

  test('an image nobody can show stays text, never "!" and a link', () => {
    expect(parseInlineMarkdown('x ![a](mailto:me@a.test) y')).toEqual([
      { text: 'x ![a](mailto:me@a.test) y' },
    ]);
    expect(shown('`![x](https://i.test/x.png)`')).toEqual([
      ['paragraph', 0, '![x](https://i.test/x.png)'],
    ]);
    // The writer's own spelling of a "!" before a link.
    expect(parseInlineMarkdown('Wow\\![l](https://a.test/)')).toEqual([
      { text: 'Wow!' },
      { text: 'l', link: 'https://a.test/' },
    ]);
  });

  test('a line of unclosed openers stays linear', () => {
    expect(growth((size) => blocksFromMarkdown('![a'.repeat(size)), 2_000)).toBeLessThan(LINEAR);
  }, 60_000);
});

describe('a list keeps the numbers it was written with (CB3)', () => {
  const numbered = (markdown: string): Array<readonly [string, number, string, number | null]> =>
    blocksFromMarkdown(markdown).map((block) => [
      block.type,
      block.depth,
      blockText(block),
      block.start ?? null,
    ]);

  test('a list written from 5 is a list from 5, and is written so', () => {
    const blocks = blocksFromMarkdown('5. five\n6. six');

    expect(numbered('5. five\n6. six')).toEqual([
      ['numbered_list', 0, 'five', 5],
      ['numbered_list', 0, 'six', null],
    ]);
    expect(toMarkdown({ blocks })).toBe('5. five\n6. six');
  });

  test('0 is a start, and a number of ten digits is no list item (CommonMark)', () => {
    expect(numbered('0. zero\n1. one')).toEqual([
      ['numbered_list', 0, 'zero', 0],
      ['numbered_list', 0, 'one', null],
    ]);
    expect(toMarkdown({ blocks: blocksFromMarkdown('0. zero\n1. one') })).toBe('0. zero\n1. one');
    expect(numbered('999999999. x')).toEqual([['numbered_list', 0, 'x', 999_999_999]]);
    expect(numbered('1234567890. x')).toEqual([['paragraph', 0, '1234567890. x', null]]);
  });

  test('a lone dated line is a list from its number; under a line of prose it is that prose', () => {
    expect(numbered('1986. A great year')).toEqual([['numbered_list', 0, 'A great year', 1986]]);
    expect(numbered('We met in\n1986. A great year')).toEqual([
      ['paragraph', 0, 'We met in', null],
      ['paragraph', 0, '1986. A great year', null],
    ]);
    // From 1 an ordered list does interrupt prose.
    expect(numbered('Steps:\n1. one')).toEqual([
      ['paragraph', 0, 'Steps:', null],
      ['numbered_list', 0, 'one', null],
    ]);
  });

  test('a list resumed after a paragraph starts where it was written; one from 1 is a list', () => {
    expect(numbered('1. one\n2. two\n\nnote\n\n3. three')).toEqual([
      ['numbered_list', 0, 'one', null],
      ['numbered_list', 0, 'two', null],
      ['paragraph', 0, 'note', null],
      ['numbered_list', 0, 'three', 3],
    ]);
    expect(numbered('1. a\n   3. sub\n2. b')).toEqual([
      ['numbered_list', 0, 'a', null],
      ['numbered_list', 1, 'sub', 3],
      ['numbered_list', 0, 'b', null],
    ]);
  });

  test('only a list’s first number is its start: the rest count on (CommonMark)', () => {
    expect(numbered('3. a\n9. b\n2. c')).toEqual([
      ['numbered_list', 0, 'a', 3],
      ['numbered_list', 0, 'b', null],
      ['numbered_list', 0, 'c', null],
    ]);
    expect(toMarkdown({ blocks: blocksFromMarkdown('3. a\n9. b\n2. c') })).toBe('3. a\n4. b\n5. c');
  });

  test('a written list comes back the same', () => {
    for (const markdown of ['5. five\n6. six', '1. a\n   3. sub\n2. b', '12. x\n    40. y']) {
      const blocks = blocksFromMarkdown(markdown);
      const again = blocksFromMarkdown(toMarkdown({ blocks }));

      expect(
        again.map((block) => [block.type, block.depth, blockText(block), block.start]),
      ).toEqual(blocks.map((block) => [block.type, block.depth, blockText(block), block.start]));
    }
  });
});

describe('the dialects of the other readers (CB P3)', () => {
  test('a setext underline makes the line above it a heading', () => {
    expect(shown('Setext\n======')).toEqual([['heading1', 0, 'Setext']]);
    expect(shown('Other\n-----')).toEqual([['heading2', 0, 'Other']]);
  });

  test('only directly under a paragraph: a blank line or a list item before it is a divider', () => {
    expect(shown('a\n\n---')).toEqual([
      ['paragraph', 0, 'a'],
      ['divider', 0, ''],
    ]);
    expect(shown('- item\n---')).toEqual([
      ['bulleted_list', 0, 'item'],
      ['divider', 0, ''],
    ]);
    expect(shown('# H\n===')).toEqual([
      ['heading1', 0, 'H'],
      ['paragraph', 0, '==='],
    ]);
  });

  test('a tilde fence is a code block, closed only by tildes', () => {
    expect(shown('~~~\ncode\n  x\n~~~\nafter')).toEqual([
      ['code', 0, 'code\n  x'],
      ['paragraph', 0, 'after'],
    ]);
    expect(shown('~~~py\na\n```\nb\n~~~')).toEqual([['code', 0, 'a\n```\nb']]);
    expect(shown('```\n~~~\n```')).toEqual([['code', 0, '~~~']]);
  });

  test('what the writer makes of "===", "---" and "~~~" as text comes back as text', () => {
    const blocks = ['a', '===', 'b', '---', '~~~', 'c'].map((text) =>
      createBlock('paragraph', [{ text }], 0),
    );

    expect(blocksFromMarkdown(toMarkdown({ blocks })).map(blockText)).toEqual(
      blocks.map(blockText),
    );
  });
});

describe('a badge inside another link (VV-2)', () => {
  test('the inner badge wins as its picture, and the outer brackets stay text', () => {
    // Links do not nest (CommonMark): the badge is the inner link, so the
    // outer `[` opens nothing, and nothing of the source is dropped.
    expect(shown('[label [![a](https://a.test/b.png)](LICENSE)](https://x.test/)')).toEqual([
      ['paragraph', 0, '[label'],
      ['image', 0, 'a@https://a.test/b.png'],
      ['paragraph', 0, '](https://x.test/)'],
    ]);
    expect(shown('[[![a](https://a.test/b.png)](LICENSE)](https://x.test/)')).toEqual([
      ['paragraph', 0, '['],
      ['image', 0, 'a@https://a.test/b.png'],
      ['paragraph', 0, '](https://x.test/)'],
    ]);
    // The same with an inner destination the link rule accepts (VW-2).
    expect(shown('[x [![a](https://a.test/b.png)](https://c.test/)](https://x.test/)')).toEqual([
      ['paragraph', 0, '[x'],
      ['image', 0, 'a@https://a.test/b.png'],
      ['paragraph', 0, '](https://x.test/)'],
    ]);
  });
});

describe('an image has the precedence of a link (VW-1)', () => {
  const badge = '[![a](https://a.test/b.png)]';

  test('a "[" that opens no label leaves a later relative badge its picture', () => {
    expect(shown(`[0, 1) ${badge}(LICENSE)`)).toEqual([
      ['paragraph', 0, '[0, 1)'],
      ['image', 0, 'a@https://a.test/b.png'],
    ]);

    const [formula, picture, ...rest] = blocksFromMarkdown(`$x \\in [0,1)$ ${badge}(LICENSE)`);

    expect(formula!.content).toEqual([{ text: MATH_ATOM, math: 'x \\in [0,1)' }]);
    expect([picture!.type, picture!.src, rest]).toEqual(['image', 'https://a.test/b.png', []]);

    const [linked, image, ...after] = blocksFromMarkdown(
      `[t](https://x.test/?q=[) ${badge}(LICENSE)`,
    );

    expect(linked!.content).toEqual([{ text: 't', link: 'https://x.test/?q=[' }]);
    expect([image!.type, image!.src, after]).toEqual(['image', 'https://a.test/b.png', []]);
    expect(shown(`<https://x.test/[> ${badge}(LICENSE)`)).toEqual([
      ['paragraph', 0, 'https://x.test/['],
      ['image', 0, 'a@https://a.test/b.png'],
    ]);
    expect(
      shown(`[0, 1) ${badge}(https://c.test/) and [![b](https://a.test/c.png)](LICENSE)`),
    ).toEqual([
      ['paragraph', 0, '[0, 1)'],
      ['image', 0, 'a@https://a.test/b.png'],
      ['paragraph', 0, 'and'],
      ['image', 0, 'b@https://a.test/c.png'],
    ]);
  });

  test('an image inside an autolink is part of its URL', () => {
    const line = '<https://a.test/![a](https://a.test/b.png)>';

    expect(shown(line)).toEqual([['paragraph', 0, 'https://a.test/![a](https://a.test/b.png)']]);
  });

  test('an image inside a formula or a destination is its text', () => {
    // A second picture on the line is still a picture: the one the formula or
    // the destination holds is forgotten, never a reason to read the whole
    // line as text.
    const [formula, picture, ...rest] = blocksFromMarkdown(
      '$a ![x](https://a.test/x.png) b$ ![c](https://a.test/c.png)',
    );

    expect(formula!.content).toEqual([{ text: MATH_ATOM, math: 'a ![x](https://a.test/x.png) b' }]);
    expect([picture!.type, picture!.src, rest]).toEqual(['image', 'https://a.test/c.png', []]);

    const line = '[t](https://x.test/![a](https://a.test/b.png))';
    const [linked, image, ...after] = blocksFromMarkdown(`${line} ![c](https://a.test/c.png)`);

    expect(linked!.content).toEqual(parseInlineMarkdown(line));
    expect([image!.type, image!.src, after]).toEqual(['image', 'https://a.test/c.png', []]);
  });

  test('an escaped "!" or "[" makes no picture', () => {
    expect(blocksFromMarkdown('Wow \\![a](https://a.test/b.png)').map((b) => b.content)).toEqual([
      [{ text: 'Wow !' }, { text: 'a', link: 'https://a.test/b.png' }],
    ]);
    expect(shown('Wow !\\[a](https://a.test/b.png)')).toEqual([
      ['paragraph', 0, 'Wow ![a](https://a.test/b.png)'],
    ]);
  });

  test('a picture inside alt text is its alt text', () => {
    expect(shown('![![a](https://a.test/b.png)](https://a.test/c.png)')).toEqual([
      ['image', 0, 'a@https://a.test/c.png'],
    ]);
  });

  test('a picture with no alt text is a picture', () => {
    expect(shown('Build ![](https://ci.test/b.png) ok')).toEqual([
      ['paragraph', 0, 'Build'],
      ['image', 0, '@https://ci.test/b.png'],
      ['paragraph', 0, 'ok'],
    ]);
  });

  test('two relative badges in a row are two pictures', () => {
    expect(shown(`${badge}(LICENSE)${badge}(CONTRIBUTING.md)`)).toEqual([
      ['image', 0, 'a@https://a.test/b.png'],
      ['image', 0, 'a@https://a.test/b.png'],
    ]);
  });

  test('brackets, badges and openers stay linear', () => {
    expect(
      growth((size) => blocksFromMarkdown(`${'[0, 1) * '.repeat(size)}${badge}(LICENSE)`), 2_000),
    ).toBeLessThan(LINEAR);
    expect(
      growth((size) => blocksFromMarkdown(`${`* [x ${badge}(LICENSE) `.repeat(size)}`), 250),
    ).toBeLessThan(LINEAR);
  }, 60_000);
});

describe('a `!` that is no image is no URL opener (VY-1)', () => {
  test('`!www.` is not a bare URL, so the underscores after it are emphasis', () => {
    expect(blocksFromMarkdown('!www.a.test/_y_')[0]?.content).toEqual([
      { text: '!www.a.test/' },
      { text: 'y', marks: ['italic'] },
    ]);
  });

  test('a `!` in a destination is still a `!` (VZ-1)', () => {
    expect(blocksFromMarkdown('[x](https://a!b.test/) y')[0]?.content).toEqual([
      { text: 'x', link: 'https://a!b.test/' },
      { text: ' y' },
    ]);
    expect(blocksFromMarkdown('[x](<https://a!b.test/p q>)')[0]?.content).toEqual([
      { text: 'x', link: 'https://a!b.test/p%20q' },
    ]);
  });

  test('an escaped `*` before `www.` still opens one', () => {
    expect(blocksFromMarkdown('\\*www.a.test/_y_')[0]?.content).toEqual([
      { text: '*www.a.test/_y_' },
    ]);
  });
});

describe('a list is written tight wherever every reader still starts the item there', () => {
  const item = (
    type: Block['type'],
    text: string,
    depth = 0,
    extra: Partial<Block> = {},
  ): Block => ({ ...createBlock(type, text), depth, ...extra });

  // Each is written as shown and reads back as the blocks it came from; the
  // blank lines that stay are the ones CommonMark needs (checked against the
  // commonmark and markdown-it readers when this went in).
  test.each([
    [
      'items of one list, a nested list, a numbered list from 1 and a to-do',
      [
        item('bulleted_list', 'a'),
        item('bulleted_list', 'b'),
        item('bulleted_list', 'c', 1),
        item('numbered_list', 'd'),
        item('numbered_list', 'e'),
        item('todo', 'f'),
      ],
      '- a\n- b\n  - c\n1. d\n2. e\n- [ ] f',
    ],
    [
      'a numbered list going on past a nested one',
      [item('numbered_list', 'a'), item('bulleted_list', 'x', 1), item('numbered_list', 'b')],
      '1. a\n   - x\n2. b',
    ],
    [
      'a paragraph nested under an item, and the item after it',
      [item('bulleted_list', 'a'), item('paragraph', 'p', 1), item('bulleted_list', 'b')],
      '- a\n\n  p\n\n- b',
    ],
    [
      'a numbered list opening at 5 under a bullet (it cannot interrupt the bullet’s text)',
      [item('bulleted_list', 'a'), item('numbered_list', 'b', 0, { start: 5 })],
      '- a\n\n5. b',
    ],
    [
      'a nested numbered list opening at 3',
      [item('bulleted_list', 'a'), item('numbered_list', 'b', 1, { start: 3 })],
      '- a\n\n  3. b',
    ],
    [
      'an empty item, and the item nested in it',
      [item('bulleted_list', 'a'), item('bulleted_list', ''), item('bulleted_list', 'x', 1)],
      '- a\n\n-\n  - x',
    ],
    [
      'a toggle, which is no list',
      [item('bulleted_list', 'a'), item('toggle', 't')],
      '- a\n\n- ▾ t',
    ],
  ])('%s', (_, blocks, markdown) => {
    expect(toMarkdown({ blocks })).toBe(markdown);

    const back = blocksFromMarkdown(markdown);
    expect(back.map((block) => [block.type, block.depth, blockText(block)])).toEqual(
      blocks.map((block) => [block.type, block.depth, blockText(block)]),
    );
  });
});
