import { expect, MOD, test } from '../helpers/test.ts';
import type { EditorPage } from '../helpers/editor.ts';

/**
 * `onFiles` and `insertBlocks` in a real engine: where a drop's point lands
 * is read through `caretPositionFromPoint` / `caretRangeFromPoint`, which
 * happy-dom does not have, and a real `DataTransfer` lists a file as `Files`.
 */

/** A one-pixel PNG, as a host would read a pasted screenshot. */
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Remounts with an `onFiles` that records what it is offered, and takes it. */
async function takingFiles(editor: EditorPage): Promise<void> {
  await editor.page.evaluate(async () => {
    const page = window as unknown as { __offered: unknown[] };
    page.__offered = [];
    await window.__e2e.remount({
      onFiles: (files, context) => {
        page.__offered.push({
          names: files.map((file) => file.name),
          source: context.source,
          at: context.at,
        });
        return true;
      },
    });
  });
}

const offered = (editor: EditorPage) =>
  editor.page.evaluate(() => (window as unknown as { __offered: unknown[] }).__offered);

/** Dispatches a drag event carrying one PNG at a viewport point. */
async function dragFile(
  editor: EditorPage,
  type: 'dragover' | 'drop',
  point: { x: number; y: number },
): Promise<boolean> {
  return editor.page.evaluate(
    ({ type, point }) => {
      const data = new DataTransfer();
      data.items.add(new File(['png'], 'shot.png', { type: 'image/png' }));
      const target = document.elementFromPoint(point.x, point.y)!;
      const event = new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: point.x,
        clientY: point.y,
        dataTransfer: data,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { type, point },
  );
}

const insertImageAt = (editor: EditorPage, at: unknown) =>
  editor.page.evaluate(
    ({ at, src }) =>
      window.__e2e.editor.insertBlocks(
        [{ id: '', type: 'image', depth: 0, content: [], src, alt: 'pixel' }],
        { at: at as never },
      ),
    { at, src: PIXEL },
  );

test.describe('29 · files and inserted blocks', () => {
  test('IF1 a dropped file is offered with the offset under the pointer, and the image goes there later', async ({
    editor,
  }) => {
    await editor.load();
    await takingFiles(editor);

    const point = await editor.pointAt(editor.content('p1'), 5);

    expect(await dragFile(editor, 'drop', point)).toBe(true);
    expect(await offered(editor)).toEqual([
      { names: ['shot.png'], source: 'drop', at: { blockId: 'p1', offset: 5 } },
    ]);
    // Taken: nothing of the drop was inserted.
    expect(await editor.texts()).toEqual(['Alpha one', 'Bravo two', 'Charlie three']);

    // The reader moves on while the file is read.
    await editor.clickAt('p3', 3);
    const [entry] = (await offered(editor)) as { at: unknown }[];

    expect(await insertImageAt(editor, entry!.at)).toBe(true);
    expect(await editor.outline()).toEqual(
      expect.arrayContaining([expect.stringContaining('image')]),
    );
    expect((await editor.doc()).blocks.map((block) => block.type)).toEqual([
      'paragraph',
      'image',
      'paragraph',
      'paragraph',
      'paragraph',
    ]);
    expect((await editor.texts()).filter(Boolean)).toEqual([
      'Alpha',
      ' one',
      'Bravo two',
      'Charlie three',
    ]);
    await expect(editor.root.locator('img[alt="pixel"]')).toHaveCount(1);

    // One undo step, from the keyboard.
    await editor.press(`${MOD}+z`);

    expect(await editor.texts()).toEqual(['Alpha one', 'Bravo two', 'Charlie three']);
  });

  test('IF2 a pasted file is offered with the end of the selected range, and the range stays', async ({
    editor,
    browserName,
  }) => {
    test.skip(
      browserName === 'firefox',
      'Firefox copies a constructed ClipboardEvent’s DataTransfer without its files (1 in, 0 on the event), so no script can paste one',
    );
    await editor.load();
    await takingFiles(editor);
    await editor.placeCaret('p2', 0, 5);

    await editor.page.evaluate(() => {
      const data = new DataTransfer();
      data.items.add(new File(['png'], 'shot.png', { type: 'image/png' }));
      data.setData('text/html', '<p>not this</p>');
      const host = document.activeElement?.shadowRoot?.activeElement ?? document.activeElement;
      host!.dispatchEvent(
        new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          composed: true,
          clipboardData: data,
        }),
      );
    });

    expect(await offered(editor)).toEqual([
      { names: ['shot.png'], source: 'paste', at: { blockId: 'p2', offset: 5 } },
    ]);
    expect(await editor.texts()).toEqual(['Alpha one', 'Bravo two', 'Charlie three']);
  });

  test('IF3 with a hook, a file drag over the editor’s margin is accepted, and offered where a press there puts the caret', async ({
    editor,
  }) => {
    await editor.load();

    const box = (await editor.root.boundingBox())!;
    const margin = { x: box.x + 4, y: box.y + box.height - 4 };

    // Without one the editor leaves it to the browser there.
    expect(await dragFile(editor, 'dragover', margin)).toBe(false);

    await takingFiles(editor);

    expect(await dragFile(editor, 'dragover', margin)).toBe(true);

    // The reader's caret is in p1; a drop in the margin is not offered it.
    await editor.clickAt('p1', 2);

    // Below the last block: after everything, where a press opens a paragraph.
    expect(await dragFile(editor, 'drop', margin)).toBe(true);

    // Beside a block, in the margin left of its text: that text, as a press
    // there puts the caret at its start.
    const second = (await editor.block('p2').boundingBox())!;
    const beside = { x: box.x + 4, y: second.y + second.height / 2 };

    expect(await dragFile(editor, 'drop', beside)).toBe(true);

    const [below, side] = (await offered(editor)) as { at: unknown }[];

    // After p3, in every engine: never p1's caret, and never the end of p3's
    // text, which Firefox's and WebKit's hit test answers there.
    expect(below!.at).toEqual({ blockId: 'p3' });
    expect(side!.at).toEqual({ blockId: 'p2', offset: 0 });
    expect(await editor.texts()).toEqual(['Alpha one', 'Bravo two', 'Charlie three']);
  });
});
