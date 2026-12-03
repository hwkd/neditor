// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block } from './index.ts';
import {
  MAX_LIST_START,
  blockText,
  computeListNumbers,
  createEditor,
  normalizeDocument,
  toMarkdown,
} from './index.ts';
import type { NEditor } from './editor.ts';
import { setBlockType } from './model/document.ts';

/**
 * A numbered list can start from a number other than 1 (`start` on the item
 * that begins it). The readers are pinned in `markdown.test.ts` and
 * `rich-dom.test.ts`; this file holds the model and the editor.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

const item = (id: string, text: string, over: Partial<Block> = {}): Block => ({
  id,
  type: 'numbered_list',
  depth: 0,
  content: [{ text }],
  ...over,
});

function mount(blocks: Block[]): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks } });
  editors.push(editor);

  return editor;
}

const hosts = (editor: NEditor): HTMLElement[] => [
  ...editor.element.querySelectorAll<HTMLElement>('.neditor-block__content'),
];

const labels = (editor: NEditor): string[] =>
  [...editor.element.querySelectorAll<HTMLElement>('.neditor-block__marker')].map(
    (marker) => marker.textContent ?? '',
  );

describe('the model', () => {
  test('a list counts from its first item’s start; an item that continues one ignores its own', () => {
    const blocks = [
      item('a', 'five', { start: 5 }),
      item('b', 'six', { start: 40 }),
      item('c', 'sub', { depth: 1, start: 0 }),
      item('d', 'seven'),
    ];

    expect([...computeListNumbers(blocks).values()]).toEqual([5, 6, 0, 7]);
  });

  test('normalizeDocument keeps a start a list begins with, and only that', () => {
    const { blocks } = normalizeDocument({
      blocks: [
        item('a', 'five', { start: 5 }),
        item('b', 'idle', { start: 9 }),
        { id: 'p', type: 'paragraph', depth: 0, content: [], start: 3 } as Block,
        item('c', 'one', { start: 1 }),
        item('d', 'fraction', { start: 2.5 }),
        item('e', 'negative', { start: -1 }),
        item('f', 'huge', { start: MAX_LIST_START + 1 }),
        item('g', 'text', { start: '5' as unknown as number }),
        item('h', 'max', { start: MAX_LIST_START }),
      ],
    });

    expect(blocks.map((block) => block.start ?? null)).toEqual([
      5,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    // Only an item that begins a run keeps one; `h` continues `c`.
    expect(
      normalizeDocument({
        blocks: [
          { id: 'p', type: 'paragraph', depth: 0, content: [] },
          item('h', 'max', { start: MAX_LIST_START }),
        ],
      }).blocks[1]?.start,
    ).toBe(MAX_LIST_START);
  });

  test('a block that stops being a numbered item drops its start', () => {
    const [retyped] = setBlockType([item('a', 'five', { start: 5 })], 'a', 'bulleted_list');

    expect(retyped).not.toHaveProperty('start');
  });

  test('toMarkdown writes the start, and nests a child at the wider marker’s column', () => {
    expect(
      toMarkdown({
        blocks: [
          item('a', 'ten', { start: 10 }),
          { ...item('b', 'child'), type: 'paragraph', depth: 1 },
        ],
      }),
    ).toBe('10. ten\n\n    child');
  });
});

describe('the editor', () => {
  test('draws a list from its start', () => {
    const editor = mount([item('a', 'five', { start: 5 }), item('b', 'six')]);

    expect(labels(editor)).toEqual(['5.', '6.']);
  });

  test('Enter at the start of the first item opens the list’s first number above it', () => {
    const editor = mount([item('a', 'five', { start: 5 }), item('b', 'six')]);
    const host = hosts(editor)[0]!;

    editor.focus('a', 0);
    host.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );

    const blocks = editor.getDocument().blocks;

    expect(blocks.map((block) => [blockText(block), block.start ?? null])).toEqual([
      ['', 5],
      ['five', null],
      ['six', null],
    ]);
    expect(labels(editor)).toEqual(['5.', '6.', '7.']);
  });

  test('a numbered line pasted into a sentence keeps its number as text', () => {
    const editor = mount([{ id: 'dst', type: 'paragraph', depth: 0, content: [{ text: 'Xy' }] }]);
    const data = new DataTransfer();
    data.setData('text/html', '<ol start="5"><li>five</li></ol>');

    editor.focusRange('dst', 1, 1);
    hosts(editor)[0]!.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );

    expect(editor.getDocument().blocks.map(blockText)).toEqual(['X5. fivey']);
  });

  test('pasted into an empty line, a list from 5 is the list itself', () => {
    const editor = mount([{ id: 'dst', type: 'paragraph', depth: 0, content: [] }]);
    const data = new DataTransfer();
    data.setData('text/plain', '5. five\n6. six');

    editor.focus('dst', 0);
    hosts(editor)[0]!.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );

    expect(labels(editor)).toEqual(['5.', '6.']);
    expect(editor.getDocument().blocks.map(blockText)).toEqual(['five', 'six']);
  });
});
