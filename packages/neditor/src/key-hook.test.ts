// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { Block, KeyContext, NEditorOptions } from './index.ts';
import { blockText, createEditor } from './index.ts';
import type { NEditor } from './editor.ts';

/**
 * `onKeyDown`: a host's key binding, offered each key before the editor acts
 * on it, so the host no longer has to win a race of capture-phase listeners.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

const text = (id: string, value: string, over: Partial<Block> = {}): Block =>
  ({ id, type: 'paragraph', depth: 0, content: [{ text: value }], ...over }) as Block;

type Hook = NonNullable<NEditorOptions['onKeyDown']>;

function mount(blocks: Block[], options: Partial<NEditorOptions> = {}): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, ...options });
  editors.push(editor);

  return editor;
}

function hostOf(editor: NEditor, id: string, cell?: string): HTMLElement {
  const selector = cell
    ? `[data-block-id="${id}"] [data-cell="${cell}"]`
    : `[data-block-id="${id}"] .neditor-block__content`;
  const host = editor.element.querySelector<HTMLElement>(selector);

  if (!host) {
    throw new Error(`no host for ${id}`);
  }

  return host;
}

function press(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);

  return event;
}

const texts = (editor: NEditor): string[] => editor.getDocument().blocks.map(blockText);

describe('onKeyDown', () => {
  test('a key the hook takes is one the editor never acts on', () => {
    const onKeyDown = vi.fn<Hook>((event) => event.key === 'Enter');
    const editor = mount([text('a', 'Hello world')], { onKeyDown });

    editor.focus('a', 5);
    const event = press(hostOf(editor, 'a'), 'Enter', { metaKey: true });

    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onKeyDown.mock.calls[0]?.[1]).toEqual({ blockId: 'a', blockType: 'paragraph' });
    expect(texts(editor)).toEqual(['Hello world']);
    // Cancelling is the host's to do.
    expect(event.defaultPrevented).toBe(false);
  });

  test('a key it declines is the editor’s as before', () => {
    const editor = mount([text('a', 'Hello world')], { onKeyDown: () => false });

    editor.focus('a', 5);
    press(hostOf(editor, 'a'), 'Enter');

    expect(texts(editor)).toEqual(['Hello', ' world']);
  });

  test('the slash menu does not see a key the hook takes', () => {
    const editor = mount([text('a', '/')], { onKeyDown: (event) => event.key === 'ArrowDown' });

    editor.focus('a', 1);
    hostOf(editor, 'a').dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '/' }),
    );
    const menu = document.querySelector('.neditor-slash-menu');
    const active = () => menu?.querySelector('[aria-selected="true"]')?.id;
    const before = active();

    expect(before).toBeTruthy();

    press(hostOf(editor, 'a'), 'ArrowDown');

    expect(active()).toBe(before);
  });

  test('the context names a to-do, a table cell, and nothing over a block selection', () => {
    const contexts: KeyContext[] = [];
    const rows = [
      [[{ text: 'h1' }], [{ text: 'h2' }]],
      [[{ text: 'b1' }], [{ text: 'b2' }]],
    ];
    const editor = mount(
      [
        text('t', 'task', { type: 'todo' }),
        { id: 'g', type: 'table', depth: 0, content: [], rows } as Block,
        text('p', 'para'),
      ],
      {
        onKeyDown: (_event, context) => {
          contexts.push(context);
        },
      },
    );

    editor.focus('t', 1);
    press(hostOf(editor, 't'), 'Enter', { metaKey: true });
    // A control of the block's, with no caret in it: the block still.
    press(editor.element.querySelector('[data-block-id="t"] .neditor-block__checkbox')!, ' ');
    editor.focusRange('g', 1, 1, { row: 1, column: 1 });
    press(hostOf(editor, 'g', '1:1'), 'x');
    editor.selectBlocks(['p']);
    press(editor.element, 'x');

    expect(contexts).toEqual([
      { blockId: 't', blockType: 'todo' },
      { blockId: 't', blockType: 'todo' },
      { blockId: 'g', blockType: 'table', cell: { row: 1, column: 1 } },
      { blockId: null, blockType: null },
    ]);
  });

  test('offered a composing key and a key in a read-only view', () => {
    const onKeyDown = vi.fn<Hook>(() => false);
    const editor = mount([text('a', 'x')], { onKeyDown });

    editor.focus('a', 1);
    press(hostOf(editor, 'a'), 'Enter', { isComposing: true });

    const locked = mount([text('b', 'y')], { onKeyDown, editable: false });
    press(hostOf(locked, 'b'), 'c', { metaKey: true });

    expect(onKeyDown.mock.calls.map(([event]) => [event.key, event.isComposing])).toEqual([
      ['Enter', true],
      ['c', false],
    ]);
    expect(texts(editor)).toEqual(['x']);
  });

  test('a hook that throws is reported, and the editor takes the key', () => {
    const failure = new Error('hook');
    const onError = vi.fn<(error: unknown) => void>();
    const editor = mount([text('a', 'ab')], {
      onError,
      onKeyDown: () => {
        throw failure;
      },
    });

    editor.focus('a', 1);
    press(hostOf(editor, 'a'), 'Enter');

    expect(onError).toHaveBeenCalledWith(failure);
    expect(texts(editor)).toEqual(['a', 'b']);
  });
});
