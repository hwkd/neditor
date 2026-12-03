// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block, BlockType } from './index.ts';
import {
  blocksFromHtml,
  blocksFromMarkdown,
  blocksToHtml,
  createEditor,
  normalizeDocument,
  toMarkdown,
} from './index.ts';
import type { NEditor } from './editor.ts';

/**
 * Headings of the fourth to sixth level (`heading4` to `heading6`): their own
 * level in both serializers both ways, typed with `#### `, drawn as `<h4>` to
 * `<h6>`, and not offered by the command menu.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

const LEVELS = [
  [4, 'heading4'],
  [5, 'heading5'],
  [6, 'heading6'],
] as const;

const heading = (type: BlockType, text: string): Block => ({
  id: type,
  type,
  depth: 0,
  content: [{ text }],
});

function mount(blocks: Block[]): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks } });
  editors.push(editor);

  return editor;
}

const shape = (blocks: readonly Block[]): [BlockType, string][] =>
  blocks.map((block) => [block.type, block.content.map((run) => run.text).join('')]);

describe('Markdown', () => {
  test.each(LEVELS)('level %i is written with as many hashes, and read back', (level, type) => {
    const blocks: Block[] = [
      { ...heading(type, ''), content: [{ text: 'Deep ' }, { text: 'bold', marks: ['bold'] }] },
    ];
    const written = toMarkdown({ blocks });

    expect(written).toBe(`${'#'.repeat(level)} Deep **bold**`);
    expect(blocksFromMarkdown(written).map(({ type, content }) => ({ type, content }))).toEqual(
      blocks.map(({ type, content }) => ({ type, content })),
    );
  });

  test('a closing sequence is no part of a deep heading, and seven hashes are text', () => {
    expect(shape(blocksFromMarkdown('###### six ###'))).toEqual([['heading6', 'six']]);
    expect(shape(blocksFromMarkdown('####### seven'))).toEqual([['paragraph', '####### seven']]);
  });

  test('a deep heading whose text ends in hashes keeps them', () => {
    const blocks = [heading('heading5', 'C#')];

    expect(shape(blocksFromMarkdown(toMarkdown({ blocks })))).toEqual([['heading5', 'C#']]);
  });
});

describe('HTML', () => {
  test.each(LEVELS)('level %i is written as its own element, and read back', (level, type) => {
    const html = blocksToHtml(document, [heading(type, 'x')]);

    expect(html).toContain(`<h${level}`);
    expect(shape(blocksFromHtml(document, html))).toEqual([[type, 'x']]);
  });
});

describe('the model', () => {
  test('normalizeDocument keeps every level', () => {
    const blocks = LEVELS.map(([, type]) => heading(type, 'x'));

    expect(normalizeDocument({ blocks }).blocks.map((block) => block.type)).toEqual([
      'heading4',
      'heading5',
      'heading6',
    ]);
  });
});

describe('the editor', () => {
  test.each(LEVELS)('level %i is drawn as an <h%i>', (level, type) => {
    const editor = mount([heading(type, 'x')]);
    const content = editor.element.querySelector('.neditor-block__content');

    expect(content?.tagName).toBe(`H${level}`);
  });

  test.each(LEVELS)('%i hashes and a space typed at the start convert the block', (level, type) => {
    const editor = mount([{ id: 'p', type: 'paragraph', depth: 0, content: [] }]);
    const host = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    host.focus();
    host.textContent = `${'#'.repeat(level)} `;
    const range = document.createRange();
    range.setStart(host.firstChild!, level + 1);
    range.collapse(true);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    host.dispatchEvent(new InputEvent('input', { inputType: 'insertText', bubbles: true }));

    expect(editor.getDocument().blocks[0]?.type).toBe(type);
    expect(editor.getDocument().blocks[0]?.content).toEqual([]);
  });

  test('setBlockType converts to a deep heading and announces it by name', () => {
    const editor = mount([{ id: 'p', type: 'paragraph', depth: 0, content: [{ text: 'x' }] }]);
    editor.setBlockType('p', 'heading5');

    expect(editor.getDocument().blocks[0]?.type).toBe('heading5');
    expect(editor.element.querySelector('.neditor-live-region')?.textContent).toContain(
      'Heading 5',
    );
  });

  test('the command menu does not offer them', () => {
    const editor = mount([{ id: 'p', type: 'paragraph', depth: 0, content: [] }]);
    const host = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    host.focus();
    host.textContent = '/';
    const range = document.createRange();
    range.setStart(host.firstChild!, 1);
    range.collapse(true);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'insertText', data: '/', bubbles: true }),
    );

    const options = [...document.querySelectorAll('[role="option"]')].map(
      (option) => option.textContent ?? '',
    );

    expect(options.some((option) => option.includes('Heading 3'))).toBe(true);
    expect(options.some((option) => /Heading [456]/.test(option))).toBe(false);
  });
});
