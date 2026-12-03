// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { Block, FilesContext, NEditorOptions } from './index.ts';
import { blockText, createEditor } from './index.ts';
import type { NEditor } from './editor.ts';

/**
 * `insertBlocks` and `onFiles`: the public way in for a host's own content,
 * and the hook that hands it a paste's or a drop's files first.
 *
 * Both stand in for what a host used to do by dispatching a synthetic paste of
 * `<img>` HTML at the editor, so the tests ask what that paste gave: one undo
 * step, the sanitizer, the place a paste lands, and the caret after it.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

function block(id: string, over: Partial<Block> = {}): Block {
  return { id, type: 'paragraph', depth: 0, content: [], ...over } as Block;
}

const text = (id: string, value: string, over: Partial<Block> = {}): Block =>
  block(id, { content: [{ text: value }], ...over });

const IMAGE = 'https://example.test/cat.png';
const image = (): Block => block('pic', { type: 'image', src: IMAGE, alt: 'a cat' });

function mount(blocks: Block[], options: Partial<NEditorOptions> = {}): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, ...options });
  editors.push(editor);

  return editor;
}

/** The document as `[type, text, depth]`, which is what each case asks about. */
const shape = (editor: NEditor): [string, string, number][] =>
  editor.getDocument().blocks.map((item) => [item.type, blockText(item), item.depth]);

function hostOf(editor: NEditor, id: string): HTMLElement {
  const host = editor.element.querySelector<HTMLElement>(
    `[data-block-id="${id}"] .neditor-block__content`,
  );

  if (!host) {
    throw new Error(`no host for ${id}`);
  }

  return host;
}

describe('insertBlocks', () => {
  test('an image at an offset splits the paragraph there, as one undo step', () => {
    const editor = mount([text('a', 'Hello world')]);
    const changes = vi.fn<(doc: unknown) => void>();
    editor.on('change', changes);

    expect(editor.insertBlocks([image()], { at: { blockId: 'a', offset: 5 } })).toBe(true);
    expect(shape(editor)).toEqual([
      ['paragraph', 'Hello', 0],
      ['image', '', 0],
      ['paragraph', ' world', 0],
    ]);
    expect(changes).toHaveBeenCalledTimes(1);

    editor.undo();

    expect(shape(editor)).toEqual([['paragraph', 'Hello world', 0]]);
  });

  test('the blocks are sanitized and renamed, never trusted', () => {
    const editor = mount([text('a', 'x')]);
    const given: Block[] = [
      text('a', 'linked', { content: [{ text: 'linked', link: 'javascript:alert(1)' }] }),
      block('pic', { type: 'image', src: 'javascript:alert(1)', alt: '' }),
      text('a', 'twin'),
    ];

    editor.insertBlocks(given, { at: { blockId: 'a' } });

    const blocks = editor.getDocument().blocks;
    const ids = blocks.map((item) => item.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(1)).not.toContain('a');
    expect(ids).not.toContain('pic');
    expect(blocks[1]?.content).toEqual([{ text: 'linked' }]);
    expect(blocks[2]?.src ?? '').toBe('');
    // What the host handed in is not written to.
    expect(given[0]?.id).toBe('a');
  });

  test('a lone paragraph joins the text at the offset, as a pasted phrase does', () => {
    const editor = mount([text('a', 'Hello world')]);

    editor.insertBlocks([text('x', 'big ')], { at: { blockId: 'a', offset: 6 } });

    expect(shape(editor)).toEqual([['paragraph', 'Hello big world', 0]]);
    expect(editor.getSelectionState()?.range).toEqual({ start: 10, end: 10 });

    // A cell means nothing outside a table, and is not a reason to refuse.
    editor.insertBlocks([text('y', '!')], {
      at: { blockId: 'a', offset: 15, cell: { row: 0, column: 0 } },
    });

    expect(shape(editor)).toEqual([['paragraph', 'Hello big world!', 0]]);
  });

  test('with no offset the blocks go after the block and its children, at its depth', () => {
    const editor = mount([
      text('a', 'parent', { type: 'bulleted_list' }),
      text('b', 'child', { type: 'bulleted_list', depth: 1 }),
      text('c', 'after'),
    ]);

    editor.insertBlocks([image()], { at: { blockId: 'a' } });

    expect(shape(editor)).toEqual([
      ['bulleted_list', 'parent', 0],
      ['bulleted_list', 'child', 1],
      ['image', '', 0],
      ['paragraph', 'after', 0],
    ]);
    // Nothing in it holds text to put a caret in, so the image is selected.
    expect(editor.getSelectedBlocks()).toEqual([editor.getDocument().blocks[2]?.id]);
  });

  test('at the reader’s caret when no place is named, and at a range’s end, deleting nothing', () => {
    const editor = mount([text('a', 'Hello world')]);

    expect(editor.focusRange('a', 0, 5)).toBe(true);
    editor.insertBlocks([image()]);

    expect(shape(editor)).toEqual([
      ['paragraph', 'Hello', 0],
      ['image', '', 0],
      ['paragraph', ' world', 0],
    ]);
  });

  test('after a block selection, whose inserted blocks are then the selection', () => {
    const editor = mount([text('a', 'one'), text('b', 'two'), text('c', 'three')]);

    editor.selectBlocks(['a', 'b']);
    editor.insertBlocks([text('x', 'new')]);

    expect(shape(editor).map(([, value]) => value)).toEqual(['one', 'two', 'new', 'three']);
    expect(editor.getSelectedBlocks()).toEqual([editor.getDocument().blocks[2]?.id]);
  });

  test('with no caret, in place of an empty last paragraph, or else at the end', () => {
    const empty = mount([text('a', 'kept'), block('b')]);

    empty.insertBlocks([image()]);

    expect(shape(empty)).toEqual([
      ['paragraph', 'kept', 0],
      ['image', '', 0],
    ]);

    const full = mount([
      text('a', 'kept', { type: 'bulleted_list' }),
      text('b', 'deep', { type: 'bulleted_list', depth: 1 }),
    ]);

    full.insertBlocks([image()]);

    expect(shape(full)).toEqual([
      ['bulleted_list', 'kept', 0],
      ['bulleted_list', 'deep', 1],
      ['image', '', 0],
    ]);
  });

  test('a table cell takes the blocks’ text; a table with no cell is stepped over', () => {
    const rows = [
      [[{ text: 'h1' }], [{ text: 'h2' }]],
      [[{ text: 'b1' }], [{ text: 'b2' }]],
    ];
    const editor = mount([block('t', { type: 'table', rows }), text('z', 'after')]);

    editor.insertBlocks([text('x', 'X')], {
      at: { blockId: 't', offset: 1, cell: { row: 1, column: 0 } },
    });

    expect(editor.getDocument().blocks[0]?.rows?.[1]?.[0]).toEqual([{ text: 'bX1' }]);

    editor.insertBlocks([image()], { at: { blockId: 't', offset: 0 } });

    expect(shape(editor).map(([type]) => type)).toEqual(['table', 'image', 'paragraph']);
  });

  test('refuses, changing nothing, where it cannot insert', () => {
    const editor = mount([
      text('a', 'x'),
      text('t', 'fold', { type: 'toggle', collapsed: true }),
      text('h', 'hidden', { depth: 1 }),
    ]);
    const before = editor.getDocument();

    expect(editor.insertBlocks([])).toBe(false);
    expect(editor.insertBlocks([image()], { at: { blockId: 'gone' } })).toBe(false);
    expect(editor.insertBlocks([image()], { at: { blockId: 'h', offset: 0 } })).toBe(false);
    // Nor after a block the reader cannot see: the inserted blocks would be
    // hidden in the fold with it.
    expect(editor.insertBlocks([image()], { at: { blockId: 'h' } })).toBe(false);
    expect(editor.getDocument()).toEqual(before);
    expect(editor.canUndo).toBe(false);

    const table = mount([block('t', { type: 'table', rows: [[[{ text: 'a' }]]] })]);

    expect(
      table.insertBlocks([image()], {
        at: { blockId: 't', offset: 0, cell: { row: 4, column: 0 } },
      }),
    ).toBe(false);

    const locked = mount([text('a', 'x')], { editable: false });

    expect(locked.insertBlocks([image()], { at: { blockId: 'a' } })).toBe(false);
    expect(shape(locked)).toEqual([['paragraph', 'x', 0]]);

    const gone = mount([text('a', 'x')]);
    gone.destroy();

    expect(gone.insertBlocks([image()], { at: { blockId: 'a' } })).toBe(false);
  });
});

/** A paste carrying `files` and the flavours given, dispatched at `target`. */
function paste(
  target: EventTarget,
  files: File[],
  flavours: Record<string, string> = {},
): ClipboardEvent {
  const data = new DataTransfer();

  for (const file of files) {
    data.items.add(file);
  }

  for (const [type, value] of Object.entries(flavours)) {
    data.setData(type, value);
  }

  const event = new ClipboardEvent('paste', {
    bubbles: true,
    cancelable: true,
    clipboardData: data,
  });
  target.dispatchEvent(event);

  return event;
}

/** A drag event of `type` at `target`, its data carrying `files`, at `clientY`. */
function drag(
  type: 'drop' | 'dragover',
  target: EventTarget,
  files: File[],
  html = '',
  clientY = 0,
): DragEvent {
  const data = new DataTransfer();

  for (const file of files) {
    data.items.add(file);
  }

  if (html) {
    data.setData('text/html', html);
  }

  // happy-dom lists a file by its own type; a browser lists `Files`.
  Object.defineProperty(data, 'types', {
    value: [...(files.length > 0 ? ['Files'] : []), ...(html ? ['text/html'] : [])],
  });

  const event = new DragEvent(type, { bubbles: true, cancelable: true });
  // happy-dom drops `dataTransfer` and the point from the event init.
  Object.defineProperty(event, 'dataTransfer', { value: data });
  Object.defineProperties(event, { clientX: { value: 0 }, clientY: { value: clientY } });
  target.dispatchEvent(event);

  return event;
}

const PNG = (): File => new File(['png'], 'shot.png', { type: 'image/png' });

describe('onFiles', () => {
  test('a paste’s files are offered with where the paste would go, and taken whole', () => {
    const onFiles = vi.fn<NonNullable<NEditorOptions['onFiles']>>(() => true);
    const editor = mount([text('a', 'Hello world')], { onFiles });

    editor.focusRange('a', 2, 5);
    paste(hostOf(editor, 'a'), [PNG()], { 'text/html': '<p>ignored</p>' });

    expect(onFiles).toHaveBeenCalledTimes(1);
    const [files, context] = onFiles.mock.calls[0]!;
    expect(files.map((file) => file.name)).toEqual(['shot.png']);
    expect(context.source).toBe('paste');
    expect(context.at).toEqual({ blockId: 'a', offset: 5 });
    expect(context.data.getData('text/html')).toBe('<p>ignored</p>');
    expect(shape(editor)).toEqual([['paragraph', 'Hello world', 0]]);
  });

  test('declined, the editor reads the paste as it always did', () => {
    const onFiles = vi.fn<NonNullable<NEditorOptions['onFiles']>>(() => false);
    const editor = mount([text('a', 'ab')], { onFiles });

    editor.focus('a', 1);
    paste(hostOf(editor, 'a'), [PNG()], { 'text/html': '<b>X</b>' });

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(editor.getDocument().blocks[0]?.content).toEqual([
      { text: 'a' },
      { text: 'X', marks: ['bold'] },
      { text: 'b' },
    ]);
  });

  test('not offered a paste with no files, nor anything in a read-only editor', () => {
    const onFiles = vi.fn<NonNullable<NEditorOptions['onFiles']>>(() => true);
    const editor = mount([text('a', 'ab')], { onFiles });

    editor.focus('a', 1);
    paste(hostOf(editor, 'a'), [], { 'text/plain': 'X' });

    expect(onFiles).not.toHaveBeenCalled();
    expect(shape(editor)).toEqual([['paragraph', 'aXb', 0]]);

    const locked = mount([text('a', 'ab')], { onFiles, editable: false });
    paste(hostOf(locked, 'a'), [PNG()]);
    drag('drop', hostOf(locked, 'a'), [PNG()]);

    expect(onFiles).not.toHaveBeenCalled();
  });

  test('a drop’s files are offered with the place it landed, and the host inserts there later', async () => {
    let offered: FilesContext | null = null;
    const editor = mount([text('a', 'Hello'), text('b', 'other')], {
      onFiles: (_files, context) => {
        offered = context;
        return true;
      },
    });

    drag('drop', hostOf(editor, 'a'), [PNG()], '<p>ignored</p>');

    expect(offered!.source).toBe('drop');
    expect(offered!.at).toEqual({ blockId: 'a', offset: 5 });
    expect(shape(editor)).toEqual([
      ['paragraph', 'Hello', 0],
      ['paragraph', 'other', 0],
    ]);

    // The reader moves on while the file is read; the image still goes where
    // it was dropped.
    editor.focus('b', 2);
    await Promise.resolve();
    editor.insertBlocks([image()], { at: offered!.at! });

    expect(shape(editor).map(([type, value]) => `${type}:${value}`)).toEqual([
      'paragraph:Hello',
      'image:',
      'paragraph:other',
    ]);
  });

  test('a drop on a picture is offered as after it', () => {
    const onFiles = vi.fn<NonNullable<NEditorOptions['onFiles']>>(() => true);
    const editor = mount([image(), text('b', 'x')], { onFiles });
    const picture = editor.element.querySelector('[data-block-id="pic"]')!;

    drag('drop', picture, [PNG()]);

    expect(onFiles.mock.calls[0]?.[1]).toMatchObject({ at: { blockId: 'pic' } });
  });

  test('a drop in the margin is offered where a press there puts the caret, never the reader’s caret', () => {
    const onFiles = vi.fn<NonNullable<NEditorOptions['onFiles']>>(() => true);
    const editor = mount(
      [
        text('a', 'Hello'),
        text('t', 'fold', { type: 'toggle' }),
        text('c', 'child', { depth: 1 }),
        text('d', 'deeper', { depth: 2 }),
      ],
      { onFiles },
    );
    const at = () => onFiles.mock.calls.at(-1)?.[1].at;

    editor.focus('a', 2);
    // happy-dom lays nothing out, so every block's box ends at 0 and a drop
    // on the root at 0 is below the last one: after everything, at depth 0,
    // where a press there opens a paragraph.
    drag('drop', editor.element, [PNG()]);

    expect(at()).toEqual({ blockId: 't' });

    // Level with a block, the text nearest the point.
    const boxes: Record<string, [number, number]> = {
      a: [0, 20],
      t: [20, 40],
      c: [40, 60],
      d: [60, 80],
    };

    for (const [id, [top, bottom]] of Object.entries(boxes)) {
      const view = editor.element.querySelector<HTMLElement>(`[data-block-id="${id}"]`)!;
      view.getBoundingClientRect = () => new DOMRect(0, top, 100, bottom - top);
    }

    drag('drop', editor.element, [PNG()], '', 30);

    expect(at()).toEqual({ blockId: 't', offset: 0 });

    // Below an empty last paragraph, into it.
    const empty = mount([text('a', 'Hello'), block('e')], { onFiles });
    empty.focus('a', 2);
    drag('drop', empty.element, [PNG()]);

    expect(at()).toEqual({ blockId: 'e', offset: 0 });
  });

  test('with a hook, a file drag is accepted anywhere over the editor; without one, not in its margin', () => {
    const editor = mount([text('a', 'x')], { onFiles: () => true });

    expect(drag('dragover', editor.element, [PNG()]).defaultPrevented).toBe(true);
    expect(drag('dragover', editor.element, [], '<p>x</p>').defaultPrevented).toBe(false);

    const plain = mount([text('a', 'x')]);

    expect(drag('dragover', plain.element, [PNG()]).defaultPrevented).toBe(false);
  });

  test('a hook that throws is reported, and the paste goes on without it', () => {
    const onError = vi.fn<(error: unknown) => void>();
    const failure = new Error('hook');
    const editor = mount([text('a', 'ab')], {
      onError,
      onFiles: () => {
        throw failure;
      },
    });

    editor.focus('a', 1);
    paste(hostOf(editor, 'a'), [PNG()], { 'text/plain': 'X' });

    expect(onError).toHaveBeenCalledWith(failure);
    expect(shape(editor)).toEqual([['paragraph', 'aXb', 0]]);
  });
});
