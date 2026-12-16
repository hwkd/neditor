// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { Block, NEditor, NEditorOptions, UploadedImage } from './index.ts';
import {
  blocksFromHtml,
  blocksFromMarkdown,
  blocksToHtml,
  createEditor,
  normalizeDocument,
  toMarkdown,
  validateDocument,
} from './index.ts';
import { setBlockType } from './model/document.ts';
import { LINEAR, growth } from './test-timing.ts';

/** An image's width, `setImage`, and `uploadImage` from the popover, a paste and a drop. */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

const SRC = 'https://a.test/x.png';
const text = (id: string, value: string, over: Partial<Block> = {}): Block => ({
  id,
  type: 'paragraph',
  depth: 0,
  content: value === '' ? [] : [{ text: value }],
  ...over,
});
const image = (over: Partial<Block> = {}): Block => ({
  id: 'i',
  type: 'image',
  depth: 0,
  content: [],
  src: SRC,
  alt: 'cat',
  ...over,
});

function mount(blocks: Block[], options: Partial<NEditorOptions> = {}): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, ...options });
  editors.push(editor);

  return editor;
}

const hostOf = (editor: NEditor, id: string): HTMLElement =>
  editor.element.querySelector<HTMLElement>(`[data-block-id="${id}"] .neditor-block__content`)!;
const shape = (editor: NEditor): string[] =>
  editor
    .getDocument()
    .blocks.map((block) =>
      block.type === 'image'
        ? `image ${block.src}`
        : `${block.type} ${block.content.map((run) => run.text).join('')}`,
    );
const errorCodes = (doc: unknown): string[] => {
  const result = validateDocument(doc);

  return result.ok ? [] : [result.error.code];
};
const spoken = (editor: NEditor): string =>
  editor.element.querySelector('[role="status"]')?.textContent ?? '';
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 10; turn += 1) {
    await Promise.resolve();
  }
};
const PNG = (name = 'shot.png'): File => new File(['png'], name, { type: 'image/png' });

/** An uploader answered by hand, in whatever order a test wants. */
function uploader() {
  const calls: {
    file: File;
    land: (answer: string | UploadedImage) => void;
    fail: (error: Error) => void;
  }[] = [];
  const uploadImage = vi.fn<(file: File) => Promise<string | UploadedImage>>(
    (file) =>
      new Promise<string | UploadedImage>((land, fail) => {
        calls.push({ file, land, fail });
      }),
  );

  return { uploadImage, calls };
}

describe('an image’s width', () => {
  test('is a whole percentage of the column, or is dropped', () => {
    for (const [width, kept] of [
      [1, 1],
      [100, 100],
      [0, undefined],
      [101, undefined],
      [33.3, undefined],
      ['50', undefined],
    ] as const) {
      const { blocks } = normalizeDocument({ blocks: [image({ width: width as number })] });
      expect(blocks[0]!.width).toBe(kept);
      expect(errorCodes({ blocks: [image({ width: width as number })] })).toEqual(
        kept === undefined ? ['width'] : [],
      );
    }
  });

  test('belongs to a picture: not to an empty image, nor to another type', () => {
    expect(
      normalizeDocument({ blocks: [image({ src: '', width: 50 })] }).blocks[0],
    ).not.toHaveProperty('width');
    expect(setBlockType([image({ width: 50 })], 'i', 'paragraph')[0]).not.toHaveProperty('width');
  });

  test('is drawn, redrawn, and taken off again', () => {
    const editor = mount([image({ width: 50 })]);
    const img = (): HTMLImageElement => editor.element.querySelector('.neditor-image__img')!;

    expect(img().style.width).toBe('50%');
    expect(editor.setImage('i', { width: 25 })).toBe(true);
    expect(img().style.width).toBe('25%');
    editor.setImage('i', { width: null });
    expect(img().style.width).toBe('');
    expect(img().hasAttribute('data-neditor-width')).toBe(false);
  });

  test('goes out in Markdown as the tag, and a plain image as before', () => {
    expect(toMarkdown({ blocks: [image({ width: 50 })] })).toBe(
      `<img src="${SRC}" alt="cat" width="50%" />`,
    );
    expect(toMarkdown({ blocks: [image()] })).toBe(`![cat](${SRC})`);
  });

  test('comes in from a tag as other tools write it', () => {
    const read = (line: string): Partial<Block> => {
      const { id: _id, ...rest } = blocksFromMarkdown(line)[0]!;
      return rest;
    };

    expect(read(`<img width="30%" SRC="${SRC}" class="x">`)).toMatchObject({
      type: 'image',
      src: SRC,
      alt: '',
      width: 30,
    });
    // Pixels are of a page laid out somewhere else.
    expect(read(`<img src="${SRC}" alt="a" width="300">`)).not.toHaveProperty('width');

    for (const line of [
      '<img src="javascript:alert(1)" width="50%">',
      '<img alt="no source">',
      `<img src="${SRC}"> and text`,
      `<img src='${SRC}'>`,
    ]) {
      expect([line, read(line).type]).toEqual([line, 'paragraph']);
    }
  });

  test('a long line of near-attributes is refused in linear time', () => {
    expect(
      growth((size) => {
        blocksFromMarkdown(`<img${' a="b"'.repeat(size)} !`);
        blocksFromMarkdown(`<img${' '.repeat(size)}`);
      }, 2_000),
    ).toBeLessThan(LINEAR);
  });

  test('goes out in HTML as a style, and no foreign percentage comes in', () => {
    const html = blocksToHtml(document, [image({ width: 50 })]);

    expect(html).toMatch(/<img [^>]*style="width: 50%;?"/);
    expect(blocksFromHtml(document, html)[0]!.width).toBe(50);
    expect(blocksFromHtml(document, `<img src="${SRC}" width="50%">`)[0]).not.toHaveProperty(
      'width',
    );
    expect(
      blocksFromHtml(document, `<img src="${SRC}" data-neditor-width="900">`)[0],
    ).not.toHaveProperty('width');
  });

  test('survives a copy of the page’s own rendering', () => {
    const editor = mount([image({ width: 75 })]);
    const view = editor.element.querySelector('.neditor-block')!.outerHTML;

    expect(blocksFromHtml(document, view)[0]).toMatchObject({ type: 'image', src: SRC, width: 75 });
  });
});

describe('setImage', () => {
  test('changes what it is given, as one undo step', () => {
    const onChange = vi.fn<(doc: unknown) => void>();
    const editor = mount([image({ width: 50 })], { onChange });

    expect(editor.setImage('i', { src: '/y.png' })).toBe(true);
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: '/y.png', alt: 'cat', width: 50 });
    expect(editor.setImage('i', { src: '/y.png', width: 50 })).toBe(true);
    expect(onChange).toHaveBeenCalledOnce();
    editor.undo();
    expect(editor.getDocument().blocks[0]!.src).toBe(SRC);
  });

  test('refuses what an image cannot have', () => {
    const editor = mount([image(), text('p', 'x')]);

    expect(editor.setImage('i', { src: 'javascript:alert(1)' })).toBe(false);
    expect(editor.setImage('i', { width: 0 })).toBe(false);
    expect(editor.setImage('p', { alt: 'x' })).toBe(false);
    expect(editor.setImage('none', { alt: 'x' })).toBe(false);
    editor.setEditable(false);
    expect(editor.setImage('i', { alt: 'x' })).toBe(false);
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'cat' });
  });
});

describe('uploading from the popover', () => {
  const dialog = (): HTMLElement => document.querySelector('.neditor-image-editor')!;
  const button = (): HTMLButtonElement | undefined =>
    [...dialog().querySelectorAll('button')].find((item) => /Upload/.test(item.textContent ?? ''));
  const alt = (): HTMLInputElement => dialog().querySelector('input[aria-label="Alt text"]')!;

  function open(editor: NEditor): void {
    editor.element
      .querySelector<HTMLElement>('.neditor-image__placeholder, .neditor-image__trigger')!
      .click();
  }

  function choose(file: File): void {
    const picker = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(picker, 'files', { configurable: true, value: [file] });
    picker.dispatchEvent(new Event('change'));
  }

  const empty = (): Block => image({ src: '', alt: '' });

  test('there is a button only where the host can store a file', () => {
    open(mount([empty()]));
    expect(button()).toBeUndefined();
    expect(dialog().querySelector('input[type="file"]')).toBeNull();
  });

  test('puts the picture in its block with the alt text typed meanwhile', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty()], { uploadImage });
    open(editor);
    choose(PNG());

    expect(button()!.textContent).toBe('Uploading…');
    expect(button()!.getAttribute('aria-disabled')).toBe('true');
    expect(spoken(editor)).toBe('Uploading…');

    alt().value = 'a cat';
    calls[0]!.land({ src: SRC, alt: 'shot.png' });
    await settle();

    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'a cat' });
    expect(dialog().hidden).toBe(true);
    editor.undo();
    expect(editor.getDocument().blocks[0]!.src).toBe('');
  });

  test('lands in its block after a press elsewhere closed the popover', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage });
    open(editor);
    alt().value = 'kept';
    choose(PNG());
    hostOf(editor, 'p').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(dialog().hidden).toBe(true);
    editor.focus('p', 1);
    calls[0]!.land(SRC);
    await settle();

    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'kept' });
    expect(editor.getSelectionState()?.blockId).toBe('p');
  });

  test('is dropped by Escape, and by a source applied instead', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty()], { uploadImage });
    open(editor);
    choose(PNG());
    alt().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    calls[0]!.land(SRC);
    await settle();
    expect(editor.getDocument().blocks[0]!.src).toBe('');

    open(editor);
    expect(button()!.textContent).toBe('Upload a file');
    choose(PNG());
    dialog().querySelector<HTMLInputElement>('input[aria-label="Image URL"]')!.value = '/mine.png';
    alt().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    calls[1]!.land(SRC);
    await settle();
    expect(editor.getDocument().blocks[0]!.src).toBe('/mine.png');
  });

  test('a failure is said in the popover and reported, and can be tried again', async () => {
    const onError = vi.fn<(error: unknown) => void>();
    const { uploadImage, calls } = uploader();
    const editor = mount([empty()], { uploadImage, onError });
    open(editor);
    choose(PNG());
    calls[0]!.fail(new Error('offline'));
    await settle();

    expect(onError).toHaveBeenCalledOnce();
    expect(dialog().hidden).toBe(false);
    expect(dialog().querySelector('[role="alert"]')!.textContent).toBe(
      'The image could not be uploaded',
    );
    expect(button()!.hasAttribute('aria-disabled')).toBe(false);

    choose(PNG());
    calls[1]!.land('javascript:alert(1)');
    await settle();
    expect(onError).toHaveBeenCalledTimes(2);
    expect(editor.getDocument().blocks[0]!.src).toBe('');
  });

  test('writes nothing once the editor is locked or destroyed', async () => {
    const onChange = vi.fn<(doc: unknown) => void>();
    const { uploadImage, calls } = uploader();
    const editor = mount([empty()], { uploadImage, onChange });
    open(editor);
    choose(PNG());
    editor.setEditable(false);
    calls[0]!.land(SRC);
    await settle();
    editor.setEditable(true);
    open(editor);
    choose(PNG());
    editor.destroy();
    calls[1]!.land(SRC);
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  test('the width chosen is applied with the picture', () => {
    const editor = mount([image({ width: 33 })]);
    open(editor);
    const select = dialog().querySelector('select')!;

    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Own size',
      '25%',
      '33%',
      '50%',
      '75%',
      '100%',
    ]);
    expect(select.value).toBe('33');
    select.value = '75';
    dialog().querySelector('button')!.click();
    expect(editor.getDocument().blocks[0]!.width).toBe(75);
  });
});

describe('uploading what is pasted or dropped', () => {
  function transfer(files: File[], flavours: Record<string, string>): DataTransfer {
    const data = new DataTransfer();

    for (const file of files) {
      data.items.add(file);
    }

    for (const [type, value] of Object.entries(flavours)) {
      data.setData(type, value);
    }

    return data;
  }

  function paste(target: EventTarget, files: File[], flavours: Record<string, string> = {}): void {
    target.dispatchEvent(
      new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer(files, flavours),
      }),
    );
  }

  test('adds the images below the block, in order, in one step, and moves no caret', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one'), text('b', 'two')], { uploadImage });
    editor.focus('a', 1);
    paste(hostOf(editor, 'a'), [PNG('1.png'), PNG('2.png')]);
    expect(spoken(editor)).toBe('Uploading images: 2');
    editor.focus('b', 2);
    calls[1]!.land('/2.png');
    calls[0]!.land({ src: '/1.png', alt: 'first' });
    await settle();

    expect(shape(editor)).toEqual([
      'paragraph one',
      'image /1.png',
      'image /2.png',
      'paragraph two',
    ]);
    expect(editor.getDocument().blocks[1]!.alt).toBe('first');
    expect(editor.getSelectionState()).toMatchObject({ blockId: 'b' });
    expect(spoken(editor)).toBe('Images added: 2');
    editor.undo();
    expect(shape(editor)).toEqual(['paragraph one', 'paragraph two']);
  });

  test('goes above an empty line, and at the end where its block is gone', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', ''), text('b', 'two')], { uploadImage });
    editor.focus('a');
    paste(hostOf(editor, 'a'), [PNG()]);
    calls[0]!.land(SRC);
    await settle();
    expect(shape(editor)).toEqual([`image ${SRC}`, 'paragraph ', 'paragraph two']);

    paste(hostOf(editor, 'a'), [PNG()]);
    editor.setDocument({ blocks: [text('b', 'two')] });
    calls[1]!.land(SRC);
    await settle();
    expect(shape(editor)).toEqual(['paragraph two', `image ${SRC}`]);
  });

  test('keeps the ones that landed, and says how many did not', async () => {
    const onError = vi.fn<(error: unknown) => void>();
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one')], { uploadImage, onError });
    editor.focus('a');
    paste(hostOf(editor, 'a'), [PNG(), PNG()]);
    calls[0]!.fail(new Error('offline'));
    calls[1]!.land(SRC);
    await settle();

    expect(shape(editor)).toEqual(['paragraph one', `image ${SRC}`]);
    expect(spoken(editor)).toBe('Images that could not be uploaded: 1');
    expect(onError).toHaveBeenCalledOnce();
  });

  test('takes an image copied from a page, but not a picture of text or a table', () => {
    const { uploadImage } = uploader();
    const editor = mount([text('a', 'one')], { uploadImage });
    editor.focus('a');
    paste(hostOf(editor, 'a'), [PNG()], {
      'text/html': `<meta charset="utf-8"><img src="${SRC}">`,
    });
    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(shape(editor)).toEqual(['paragraph one']);

    paste(hostOf(editor, 'a'), [PNG()], { 'text/html': '<table><tr><td>x</td></tr></table>' });
    paste(hostOf(editor, 'a'), [PNG()], { 'text/plain': ' words' });
    paste(hostOf(editor, 'a'), [new File(['x'], 'a.pdf', { type: 'application/pdf' })]);
    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(shape(editor).join()).toContain('words');
  });

  test('asks onFiles first', () => {
    const { uploadImage } = uploader();
    const onFiles = vi.fn<() => boolean>(() => true);
    const editor = mount([text('a', 'one')], { uploadImage, onFiles });
    editor.focus('a');
    paste(hostOf(editor, 'a'), [PNG()]);
    expect(onFiles).toHaveBeenCalledOnce();
    expect(uploadImage).not.toHaveBeenCalled();
  });

  test('a drop is uploaded too, and a file drag is accepted over the margin', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one')], { uploadImage });

    for (const type of ['dragover', 'drop']) {
      const data = transfer([PNG()], {});
      Object.defineProperty(data, 'types', { value: ['Files'] });
      const event = new DragEvent(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: data });
      editor.element.dispatchEvent(event);
      expect([type, event.defaultPrevented]).toEqual([type, true]);
    }

    calls[0]!.land(SRC);
    await settle();
    expect(shape(editor)).toEqual(['paragraph one', `image ${SRC}`]);
  });

  test('waits for a composition to end, so undo never returns to half a word', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', '')], { uploadImage });
    const host = hostOf(editor, 'a');
    editor.focus('a');
    paste(host, [PNG()]);
    host.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    host.textContent = 'に';
    host.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText' }),
    );
    calls[0]!.land(SRC);
    await settle();
    expect(shape(editor)).toHaveLength(1);
    host.textContent = '日';
    host.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日' }));
    await settle();
    expect(shape(editor)).toEqual(['paragraph 日', `image ${SRC}`]);
    editor.undo();
    expect(shape(editor)).toEqual(['paragraph 日']);
  });

  test('a composition whose block a setDocument takes away holds no upload back', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one')], { uploadImage });
    const host = hostOf(editor, 'a');
    editor.focus('a');
    paste(host, [PNG()]);
    host.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    calls[0]!.land(SRC);
    await settle();
    expect(shape(editor)).toEqual(['paragraph one']);
    // Its host is gone, and the `compositionend` with it.
    editor.setDocument({ blocks: [text('b', 'two')] });
    await settle();
    expect(shape(editor)).toEqual(['paragraph two', `image ${SRC}`]);
  });

  test('setImage refuses a bad argument rather than throwing', () => {
    const editor = mount([image()]);

    for (const bad of [undefined, null, 'x', { src: 5 }, { alt: 5 }, { width: '50' }]) {
      expect([bad, editor.setImage('i', bad as never)]).toEqual([bad, false]);
    }

    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'cat' });
    expect(editor.canUndo).toBe(false);
  });

  test('pasted in a block with children, it goes below them', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount(
      [
        text('a', 'one', { type: 'bulleted_list' }),
        text('b', 'under it', { type: 'bulleted_list', depth: 1 }),
        text('c', 'next'),
      ],
      { uploadImage },
    );
    editor.focus('a', 1);
    paste(hostOf(editor, 'a'), [PNG()]);
    calls[0]!.land(SRC);
    await settle();
    expect(editor.getDocument().blocks.map((block) => [block.type, block.depth])).toEqual([
      ['bulleted_list', 0],
      ['bulleted_list', 1],
      ['image', 0],
      ['paragraph', 0],
    ]);
  });
});
