import type { NEditorDocument } from '@neditor/core';
import { expect, test } from '../helpers/test.ts';

/**
 * What a writer does that only a browser can show: indenting code with `Tab`,
 * a picture that does not load, a mark's button on a drawn toolbar.
 */

const doc = (blocks: object[]): NEditorDocument => ({ blocks }) as unknown as NEditorDocument;
const code = (text: string): NEditorDocument =>
  doc([
    { id: 'c', type: 'code', depth: 0, content: [{ text }] },
    { id: 'p', type: 'paragraph', depth: 0, content: [{ text: 'after' }] },
  ]);

test.describe('34 · writing', () => {
  test.beforeEach(async ({ editor }) => {
    await editor.load();
  });

  // As the first block it could not nest, so Tab moved focus to a button and
  // what was typed next was lost.
  test('W1 Tab in a code block indents, and typing goes on there', async ({ editor, page }) => {
    await editor.setDocument(code('if x:'));
    await editor.caretAtEnd('c');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type('go()');
    expect((await editor.texts())[0]).toBe('if x:\n  go()');
    expect(await editor.focusedBlock()).toBe('c');

    // Shift+Tab takes it off again, and with none left it leaves: to the
    // block's language picker, then out of the editor.
    await page.keyboard.press('Shift+Tab');
    expect((await editor.texts())[0]).toBe('if x:\ngo()');
    expect(await editor.focusedBlock()).toBe('c');
    await page.keyboard.press('Shift+Tab');
    await expect(editor.block('c').getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    expect(await editor.hasFocus()).toBe(false);
  });

  test('W2 Tab over selected lines indents each, and undo takes it back at once', async ({
    editor,
    page,
  }) => {
    await editor.setDocument(code('a\nb\nc'));
    await editor.caretAtEnd('c');
    await page.keyboard.press('Shift+ArrowUp');
    await page.keyboard.press('Tab');
    expect((await editor.texts())[0]).toBe('a\n  b\n  c');
    await page.keyboard.press('ControlOrMeta+z');
    expect((await editor.texts())[0]).toBe('a\nb\nc');
  });

  test('W3 a picture that does not load, with no alt text, says so', async ({ editor, page }) => {
    test.info().annotations.push({ type: 'allow-console-errors' });
    await page.route('**/nope.png', (route) => route.abort());
    await editor.setDocument(
      doc([{ id: 'i', type: 'image', depth: 0, content: [], src: '/nope.png', alt: '' }]),
    );
    const message = editor.block('i').getByText('This image could not be loaded');
    await expect(message).toBeVisible();
    // The block is there to be clicked, and the popover still opens on it.
    expect((await message.boundingBox())!.height).toBeGreaterThan(24);
    await editor.block('i').getByRole('button').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('W4 the toolbar takes a superscript off, and offers it only there', async ({
    editor,
    page,
  }) => {
    await editor.setDocument(
      doc([
        {
          id: 'p',
          type: 'paragraph',
          depth: 0,
          content: [{ text: 'x' }, { text: '2', marks: ['superscript'] }],
        },
      ]),
    );
    const button = page.getByRole('button', { name: 'Superscript' });
    await editor.caretAtEnd('p');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(button).toBeVisible();
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(page.getByRole('button', { name: 'Bold' })).toBeVisible();
    await expect(button).toBeHidden();
    await page.keyboard.press('Shift+ArrowRight');
    await button.click();
    expect((await editor.blockData('p'))!.content).toEqual([{ text: 'x2' }]);
  });

  test('W5 a linked picture opens its editor while editing, and its link read-only', async ({
    editor,
    page,
  }) => {
    const linked = doc([
      {
        id: 'i',
        type: 'image',
        depth: 0,
        content: [],
        src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
        alt: 'dot',
        width: 50,
        href: '#there',
      },
    ]);
    await editor.setDocument(linked);
    await editor.block('i').getByRole('button').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');

    await editor.remount({ editable: false });
    await editor.setDocument(linked);
    const link = editor.block('i').getByRole('link');
    await expect(link).toHaveAttribute('href', '#there');
    // The link is what is under the pointer there, not the trigger over it.
    const box = (await link.boundingBox())!;
    expect(
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x!, y!)?.closest('a')?.getAttribute('href'),
        [box.x + box.width / 2, box.y + box.height / 2],
      ),
    ).toBe('#there');

    // Followed as a text's link is: in a tab of its own, a relative path
    // against the page the editor is in.
    await editor.setDocument(doc([{ ...(linked.blocks[0] as object), href: './docs/other.html' }]));
    const url = page.url();
    const opened = page.waitForEvent('popup');
    await link.click();
    const tab = await opened;
    await tab.waitForURL('**/docs/other.html');
    expect(tab.url()).toBe(new URL('./docs/other.html', url).href);
    expect(page.url()).toBe(url);
    await tab.close();
  });

  test('W6 the clear-formatting key takes a superscript off, then types plain', async ({
    editor,
    page,
  }) => {
    await editor.setDocument(
      doc([
        {
          id: 'p',
          type: 'paragraph',
          depth: 0,
          content: [{ text: 'mc' }, { text: '2', marks: ['superscript'] }],
        },
      ]),
    );
    await editor.caretAtEnd('p');
    await page.keyboard.press('ControlOrMeta+Backslash');
    await page.keyboard.type(' ok');
    expect(await editor.content('p').locator('sup').innerText()).toBe('2');
    expect((await editor.texts())[0]).toBe('mc2 ok');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+Backslash');
    await expect(editor.content('p').locator('sup')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor.content('p').locator('sup')).toHaveText('2');
  });

  // Each run of a link is an anchor of its own, and every engine types outside
  // one at its end: a word at the edge of a bold one cut the link in two.
  test('W7 a word typed in bold inside a link, and a line break there, stay the link’s', async ({
    editor,
    page,
  }) => {
    const link = 'https://a.test/';
    await editor.setDocument(
      doc([{ id: 'p', type: 'paragraph', depth: 0, content: [{ text: 'a link here', link }] }]),
    );
    await editor.placeCaret('p', 2);
    await page.keyboard.press('ControlOrMeta+b');
    await page.keyboard.type('very');
    await page.keyboard.press('ControlOrMeta+b');
    await page.keyboard.type(' big ');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('new ');
    expect((await editor.blockData('p'))!.content).toEqual([
      { text: 'a ', link },
      { text: 'very', marks: ['bold'], link },
      { text: ' big \nnew link here', link },
    ]);

    // However the caret came to the edge of a run: placed there, after a
    // letter taken back, and over a peer's update.
    await editor.placeCaret('p', 6);
    await page.keyboard.type('ly');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => {
      const ed = window.__e2e.editor;
      const { blocks } = ed.getDocument();
      ed.setDocument({ blocks: [...blocks, { ...blocks[0]!, id: 'q' }] });
    });
    await page.keyboard.type('ish');
    expect((await editor.blockData('p'))!.content![1]).toEqual({
      text: 'verylish',
      marks: ['bold'],
      link,
    });

    // With the bold word deleted the text is one run again, but still drawn as
    // two anchors, with the caret between them.
    for (let i = 0; i < 'verylish'.length; i += 1) {
      await page.keyboard.press('Backspace');
    }

    await page.keyboard.type('quite');
    expect((await editor.blockData('p'))!.content).toEqual([
      { text: 'a quite big \nnew link here', link },
    ]);

    // Past its end the text is the paragraph's, as always.
    await editor.caretAtEnd('p');
    await page.keyboard.press('ControlOrMeta+b');
    await page.keyboard.type('xy');
    expect((await editor.blockData('p'))!.content!.at(-1)).toEqual({ text: 'xy', marks: ['bold'] });
  });
});
