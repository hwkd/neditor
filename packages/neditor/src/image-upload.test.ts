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
/** Long enough for an upload held back by the reader to ask again. */
const rest = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 120);
  });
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

  test('a tag’s references are undone, an apostrophe’s included', () => {
    expect(
      blocksFromMarkdown('<img src="/a.png" alt="Bob&#39;s &amp;#39; &apos;cat&apos;">')[0],
    ).toMatchObject({ alt: "Bob's &#39; 'cat'" });
  });

  test('is read back from digits alone', () => {
    const width = (written: string): number | undefined =>
      blocksFromHtml(document, `<img src="/a.png" data-neditor-width="${written}">`)[0]!.width;

    expect(['50', '5e1', '0x32', ' 50 ', '50.0', ''].map(width)).toEqual([
      50,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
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
  const url = (): HTMLInputElement => dialog().querySelector('input[aria-label="Image URL"]')!;
  const enter = (): void => {
    alt().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  };

  function press(editor: NEditor, id: string): void {
    for (const type of ['pointerdown', 'pointerup']) {
      hostOf(editor, id).dispatchEvent(new PointerEvent(type, { bubbles: true }));
    }
  }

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
    expect(spoken(editor)).toBe('Uploading images: 1');

    alt().value = 'a cat';
    calls[0]!.land({ src: SRC, alt: 'shot.png' });
    await settle();

    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'a cat' });
    editor.undo();
    expect(editor.getDocument().blocks[0]!.src).toBe('');
  });

  // The popover closed under the reader, and "n a mat" went into the caption.
  test('landing leaves the popover open, with focus and what is being typed', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage });
    open(editor);
    choose(PNG());
    alt().focus();
    alt().value = 'a cat o';
    calls[0]!.land(SRC);
    await settle();

    expect(dialog().hidden).toBe(false);
    expect(document.activeElement).toBe(alt());
    expect(alt().value).toBe('a cat o');
    expect(url().value).toBe(SRC);
    expect(button()!.textContent).toBe('Upload a file');

    alt().value = 'a cat on a mat';
    enter();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'a cat on a mat' });
    expect(dialog().hidden).toBe(true);
  });

  test('what is typed after it lands is kept by a press elsewhere, and dropped by Escape', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage });
    open(editor);
    choose(PNG());
    alt().value = 'a cat o';
    calls[0]!.land(SRC);
    await settle();
    alt().value = 'a cat on a mat';
    press(editor, 'p');
    await rest();
    expect(dialog().hidden).toBe(true);
    expect(editor.getDocument().blocks[0]!.alt).toBe('a cat on a mat');

    open(editor);
    expect(button()!.textContent).toBe('Upload a file');
    choose(PNG());
    calls[1]!.land('/b.png');
    await settle();
    alt().value = 'no';
    alt().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await rest();
    expect(editor.getDocument().blocks[0]).toMatchObject({
      src: '/b.png',
      alt: 'a cat on a mat',
    });
  });

  // R2-V-1: every field was written when the popover closed, typed in or not.
  test('a field nobody typed in is the document’s, whoever changed it there', async () => {
    const { uploadImage, calls } = uploader();
    const onChange = vi.fn<() => void>();
    const editor = mount([empty(), text('p', 'x')], { uploadImage, onChange });
    open(editor);
    choose(PNG());
    editor.setImage('i', { alt: 'told meanwhile' });
    calls[0]!.land(SRC);
    await settle();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'told meanwhile' });
    expect(alt().value).toBe('told meanwhile');

    editor.setImage('i', { alt: 'told by the host', width: 50 });
    dialog().querySelector('select')!.value = '75';
    press(editor, 'p');
    await rest();
    expect(editor.getDocument().blocks[0]).toMatchObject({ alt: 'told by the host', width: 75 });

    open(editor);
    choose(PNG());
    calls[1]!.land('/b.png');
    await settle();
    onChange.mockClear();
    editor.setDocument(
      { blocks: [image({ src: '/b.png', alt: 'a peer’s', width: 25 }), text('p', 'x')] },
      { silent: true },
    );
    await rest();
    expect(editor.getDocument().blocks[0]).toMatchObject({ alt: 'a peer’s', width: 25 });
    expect(onChange).not.toHaveBeenCalled();
  });

  // R3-V-1: an image with no source holds no width, and Enter let go of it.
  test('a width applied before the picture is there is the picture’s', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage });
    open(editor);
    choose(PNG());
    dialog().querySelector('select')!.value = '50';
    enter();
    calls[0]!.land(SRC);
    await settle();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, width: 50 });

    // A host's too, with the popover open; and once it is in the document it
    // is not written again.
    editor.setDocument({ blocks: [empty(), text('p', 'x')] });
    open(editor);
    choose(PNG());
    editor.setImage('i', { width: 25 });
    calls[1]!.land(SRC);
    await settle();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, width: 25 });
    editor.setDocument({ blocks: [image({ width: 75 }), text('p', 'x')] });
    await rest();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, width: 75 });
  });

  // R3-V-3.
  test('Apply writes what was typed and leaves the rest as the document has it', () => {
    const editor = mount([image({ alt: 'a cat' })]);
    open(editor);
    editor.setImage('i', { alt: 'told by the host' });
    dialog().querySelector('select')!.value = '50';
    enter();
    expect(editor.getDocument().blocks[0]).toMatchObject({ alt: 'told by the host', width: 50 });
  });

  // R3-V-4: the field shows the alt text without its line break.
  test('alt text of two lines is not typed text', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([image({ alt: 'A cat\non a mat' }), text('p', 'x')], { uploadImage });
    open(editor);
    // As every browser does; happy-dom keeps it.
    alt().value = alt().value.replace('\n', '');
    choose(PNG());
    editor.setImage('i', { alt: 'told by the host' });
    calls[0]!.land('/b.png');
    await settle();
    expect(editor.getDocument().blocks[0]).toMatchObject({
      src: '/b.png',
      alt: 'told by the host',
    });
  });

  // R3-V-5.
  test('a second file is uploaded where the first one’s save closes the popover', async () => {
    const { uploadImage, calls } = uploader();
    const made: { editor?: NEditor; echo: boolean } = { echo: false };
    const editor = mount([empty(), text('p', 'x')], {
      uploadImage,
      onChange: (doc) => {
        if (made.echo) {
          made.echo = false;
          made.editor?.setDocument(structuredClone(doc), { silent: true });
        }
      },
    });
    made.editor = editor;
    open(editor);
    choose(PNG());
    calls[0]!.land(SRC);
    await settle();
    alt().value = 'typed';
    made.echo = true;
    choose(PNG());
    expect(dialog().hidden).toBe(true);
    calls[1]!.land('/b.png');
    await settle();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: '/b.png', alt: 'typed' });
  });

  // R2-V-2: the press closed the popover, the click opened it with the old text.
  test('a click on the picture itself opens the popover with what was typed there', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage });
    open(editor);
    choose(PNG());
    alt().value = 'a cat o';
    calls[0]!.land(SRC);
    await settle();
    alt().value = 'a cat on a mat';

    const trigger = editor.element.querySelector<HTMLElement>('.neditor-image button')!;

    for (const type of ['pointerdown', 'pointerup']) {
      trigger.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, button: 0 }));
    }

    trigger.click();
    expect(alt().value).toBe('a cat on a mat');
    expect(button()!.textContent).toBe('Upload a file');
    await rest();
    alt().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(editor.getDocument().blocks[0]!.alt).toBe('a cat on a mat');
  });

  // R2-V-3: Safari gives a clicked button no focus, so after a click on the
  // upload button the popover holds none.
  test('a landing closes no popover for want of focus', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage });
    open(editor);
    choose(PNG());
    (document.activeElement as HTMLElement).blur();
    calls[0]!.land(SRC);
    await settle();
    expect(dialog().hidden).toBe(false);

    editor.focus('p');
    paste(hostOf(editor, 'p'), [PNG()]);
    open(editor);
    alt().value = 'typed';
    (document.activeElement as HTMLElement).blur();
    calls[1]!.land('/b.png');
    await settle();
    expect(editor.getDocument().blocks).toHaveLength(3);
    expect(dialog().hidden).toBe(false);
    expect(alt().value).toBe('typed');
  });

  // R2-V-5.
  test('a second file that fails takes nothing typed after the first', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage, onError: () => undefined });
    open(editor);
    choose(PNG());
    calls[0]!.land(SRC);
    await settle();
    alt().value = 'typed';
    choose(PNG());
    calls[1]!.fail(new Error('offline'));
    await settle();
    press(editor, 'p');
    await rest();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'typed' });
  });

  // Enter finishes the alt text; the URL field is empty only because the file
  // is still on its way. It made the block a paragraph.
  test('Enter while it is on its way keeps the alt text and the upload', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), image({ id: 'j', src: '/old.png', alt: 'old' })], {
      uploadImage,
    });
    open(editor);
    choose(PNG());
    alt().value = 'a cat';
    enter();
    expect(dialog().hidden).toBe(true);
    expect(editor.getDocument().blocks[0]).toMatchObject({ type: 'image', alt: 'a cat' });
    calls[0]!.land(SRC);
    await settle();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'a cat' });

    // An image that has a picture: its old URL in the field is no other source.
    editor.element.querySelector<HTMLElement>('[data-block-id="j"] .neditor-image button')!.click();
    choose(PNG());
    alt().value = 'new';
    enter();
    expect(editor.getDocument().blocks[1]).toMatchObject({ src: '/old.png', alt: 'new' });
    calls[1]!.land('/new.png');
    await settle();
    expect(editor.getDocument().blocks[1]).toMatchObject({ src: '/new.png', alt: 'new' });
  });

  test('Remove while it is on its way drops it', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([image()], { uploadImage });
    open(editor);
    choose(PNG());
    [...dialog().querySelectorAll('button')].find((item) => item.textContent === 'Remove')!.click();
    calls[0]!.land('/b.png');
    await settle();
    expect(editor.getDocument().blocks[0]!.type).toBe('paragraph');
  });

  test('opened again on the way, the popover shows what was typed', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage });
    open(editor);
    choose(PNG());
    alt().value = 'a cat';
    press(editor, 'p');
    open(editor);
    expect(alt().value).toBe('a cat');
    expect(button()!.textContent).toBe('Uploading…');
    press(editor, 'p');
    calls[0]!.land(SRC);
    await rest();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'a cat' });
  });

  test('a source given through setImage is newer, and other fields are kept', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage });
    open(editor);
    choose(PNG());
    press(editor, 'p');
    editor.setImage('i', { src: '/mine.png' });
    calls[0]!.land(SRC);
    await rest();
    expect(editor.getDocument().blocks[0]!.src).toBe('/mine.png');

    open(editor);
    choose(PNG());
    press(editor, 'p');
    editor.setImage('i', { alt: 'told' });
    calls[1]!.land(SRC);
    await rest();
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: SRC, alt: 'told' });
  });

  test('a file name is no URL, and is reported', async () => {
    const onError = vi.fn<(error: unknown) => void>();
    const { uploadImage, calls } = uploader();
    const editor = mount([empty()], { uploadImage, onError });
    open(editor);
    choose(PNG());
    calls[0]!.land('x.png');
    await settle();
    expect(onError).toHaveBeenCalledOnce();
    expect(editor.getDocument().blocks[0]!.src).toBe('');
  });

  // A `<select>` after the editor changes where Chromium's Tab goes (A8).
  test('the width list is in the page only while the popover is open', () => {
    const editor = mount([empty(), text('p', 'x')]);
    expect(dialog().querySelector('select')).toBeNull();
    open(editor);
    expect(dialog().querySelector('select')).not.toBeNull();
    press(editor, 'p');
    expect(dialog().querySelector('select')).toBeNull();
  });

  test('lands in its block after a press elsewhere closed the popover', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([empty(), text('p', 'x')], { uploadImage });
    open(editor);
    alt().value = 'kept';
    choose(PNG());
    press(editor, 'p');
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
    expect(spoken(editor)).toBe('Images added: 1. Images that could not be uploaded: 1');
    expect(onError).toHaveBeenCalledOnce();
  });

  test('never goes into another document the host opened meanwhile', async () => {
    const { uploadImage, calls } = uploader();
    const onChange = vi.fn<(doc: unknown) => void>();
    const editor = mount([text('a', 'note A')], { uploadImage, onChange });
    editor.focus('a');
    paste(hostOf(editor, 'a'), [PNG()]);
    editor.setDocument({ blocks: [text('b', 'note B')] }, { silent: true });
    calls[0]!.land(SRC);
    await settle();
    expect(shape(editor)).toEqual(['paragraph note B']);
    expect(onChange).not.toHaveBeenCalled();
    expect(spoken(editor)).toBe('Images that could not be uploaded: 1');
  });

  test('two pastes at one place stand in the order they were pasted in', async () => {
    for (const order of [
      [0, 1, 2],
      [2, 0, 1],
      [1, 2, 0],
    ]) {
      for (const at of ['one', '']) {
        const { uploadImage, calls } = uploader();
        const editor = mount([text('a', at), text('b', 'two')], { uploadImage });
        editor.focus('a');

        for (let count = 0; count < 3; count += 1) {
          paste(hostOf(editor, 'a'), [PNG()]);
        }

        for (const index of order) {
          calls[index]!.land(`/${index}.png`);
          await settle();
        }

        expect([order, at, shape(editor).filter((line) => line.startsWith('image'))]).toEqual([
          order,
          at,
          ['image /0.png', 'image /1.png', 'image /2.png'],
        ]);
      }
    }
  });

  // R3-V-2: judged two at a time, the third paste knew nothing of the first.
  test('pastes that overlap in a chain keep their order', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one'), text('b', 'two')], { uploadImage });
    const put = (): void => {
      editor.focus('a');
      paste(hostOf(editor, 'a'), [PNG()]);
    };
    const land = async (index: number): Promise<void> => {
      calls[index]!.land(`/${index}.png`);
      await settle();
    };
    put();
    put();
    await land(0);
    put();
    await land(1);
    await land(2);
    expect(shape(editor).slice(1, 4)).toEqual(['image /0.png', 'image /1.png', 'image /2.png']);
  });

  /*
   * R5-V-1, and R2-V-4, R3-V-2 and R4-V-1 before it: each was one order of
   * pasting and landing that the last fix had not been tried with. So all of
   * them, for four files, at each kind of place one after another can go.
   */
  test('files that overlap keep their order, whatever order they land in', async () => {
    const runs: ('paste' | number)[][] = [];
    const walk = (run: ('paste' | number)[], pasted: number, flying: number[]): void => {
      if (pasted === 4 && flying.length === 0) {
        runs.push(run);
        return;
      }

      // One on its way throughout: with none, the next begins a new batch.
      if (pasted < 4 && (pasted === 0 || flying.length > 0)) {
        walk([...run, 'paste'], pasted + 1, [...flying, pasted]);
      }

      for (const index of flying) {
        if (pasted === 4 || flying.length > 1) {
          walk(
            [...run, index],
            pasted,
            flying.filter((other) => other !== index),
          );
        }
      }
    };
    walk([], 0, []);
    expect(runs.length).toBeGreaterThan(50);

    const wrong: unknown[] = [];

    for (const place of ['in a text', 'in an empty line', 'below the document', 'block gone']) {
      for (const run of runs) {
        const { uploadImage, calls } = uploader();
        const editor = mount(
          [text('a', 'one'), text('e', ''), text('b', 'two'), text('z', 'last')],
          { uploadImage },
        );
        let pasted = 0;

        for (const step of run) {
          if (step === 'paste') {
            const { blocks } = editor.getDocument();
            const id = {
              'in a text': 'a',
              'in an empty line': 'e',
              'below the document': blocks.at(-1)!.id,
              'block gone': 'a',
            }[place]!;
            editor.focus(id);
            paste(hostOf(editor, id), [PNG()]);
            pasted += 1;

            if (place === 'block gone' && pasted === 4) {
              editor.setDocument({
                blocks: editor.getDocument().blocks.filter((block) => block.id !== 'a'),
              });
            }
          } else if (place !== 'block gone' || pasted === 4) {
            calls[step]!.land(`/${step}.png`);
            await settle();
          }
        }

        const landed = shape(editor).filter((line) => line.startsWith('image'));

        if (landed.join() !== [...landed].sort().join() || landed.length === 0) {
          wrong.push([place, run, landed]);
        }

        editor.destroy();
      }
    }

    expect(wrong).toEqual([]);
  });

  // R4-V-1: a paste stepped over a picture aimed at the block after its own.
  test('a paste goes above the pictures aimed at the next block', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one'), text('e', ''), text('b', 'two')], { uploadImage });

    for (const id of ['e', 'b']) {
      editor.focus(id);
      paste(hostOf(editor, id), [PNG()]);
    }

    calls[0]!.land('/0.png');
    await settle();
    editor.focus('a');
    paste(hostOf(editor, 'a'), [PNG()]);
    calls[2]!.land('/2.png');
    await settle();
    expect(shape(editor).slice(0, 3)).toEqual(['paragraph one', 'image /2.png', 'image /0.png']);
  });

  // R6-V-1: a picture whose block was gone stepped back over any at the end.
  test('a picture whose block is gone goes below the pictures of another', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one'), text('b', 'two')], { uploadImage });

    for (const id of ['a', 'b', 'b']) {
      editor.focus(id);
      paste(hostOf(editor, id), [PNG()]);
    }

    editor.setDocument({ blocks: [text('b', 'two')] });

    for (const index of [1, 0, 2]) {
      calls[index]!.land(`/${index}.png`);
      await settle();
    }

    expect(shape(editor)).toEqual([
      'paragraph two',
      'image /1.png',
      'image /2.png',
      'image /0.png',
    ]);
  });

  // R2-V-4: every picture ever pasted there was passed over.
  test('a paste made after the others landed goes directly below its block', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one'), text('b', 'two')], { uploadImage });

    for (const index of [0, 1, 2]) {
      editor.focus('a');
      paste(hostOf(editor, 'a'), [PNG()]);
      calls[index]!.land(`/${index}.png`);
      await settle();
    }

    expect(shape(editor)).toEqual([
      'paragraph one',
      'image /2.png',
      'image /1.png',
      'image /0.png',
      'paragraph two',
    ]);
  });

  test('a picture copied from a page keeps its alt text, and the uploader’s wins', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one')], { uploadImage });
    editor.focus('a');
    const html = { 'text/html': '<img src="https://w.test/c.png" alt="A cat">' };
    paste(hostOf(editor, 'a'), [PNG()], html);
    calls[0]!.land(SRC);
    await settle();
    paste(hostOf(editor, 'a'), [PNG()], html);
    calls[1]!.land({ src: SRC, alt: 'said' });
    await settle();
    expect(editor.getDocument().blocks.map((block) => block.alt)).toEqual([
      undefined,
      'said',
      'A cat',
    ]);
  });

  test('HTML of more pictures than there are files is read as HTML', () => {
    const { uploadImage } = uploader();
    const editor = mount([text('a', 'one')], { uploadImage });
    editor.focus('a', 3);
    paste(hostOf(editor, 'a'), [PNG()], { 'text/html': '<img src="/1.png"><img src="/2.png">' });
    expect(uploadImage).not.toHaveBeenCalled();
    expect(shape(editor)).toEqual(['paragraph one', 'image /1.png', 'image /2.png']);
  });

  test('waits for a drag to end, which the edit would end', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one'), text('b', 'two')], { uploadImage });
    const host = hostOf(editor, 'a');
    editor.focus('a');
    paste(host, [PNG()]);
    host.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    calls[0]!.land(SRC);
    await rest();
    expect(shape(editor)).toHaveLength(2);
    host.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await rest();
    expect(shape(editor)).toEqual(['paragraph one', `image ${SRC}`, 'paragraph two']);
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
    await rest();
    expect(shape(editor)).toEqual(['paragraph 日', `image ${SRC}`]);
    editor.undo();
    expect(shape(editor)).toEqual(['paragraph 日']);
  });

  test('a composition whose block a setDocument takes away holds no upload back', async () => {
    const { uploadImage, calls } = uploader();
    const editor = mount([text('a', 'one'), text('c', '')], { uploadImage });
    const host = hostOf(editor, 'a');
    editor.focus('a');
    paste(host, [PNG()]);
    host.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    calls[0]!.land(SRC);
    await settle();
    expect(shape(editor)).toEqual(['paragraph one', 'paragraph ']);
    // Its host is gone, and the `compositionend` with it.
    editor.setDocument({ blocks: [text('b', 'two'), text('c', '')] });
    await rest();
    expect(shape(editor)).toEqual(['paragraph two', 'paragraph ', `image ${SRC}`]);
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
