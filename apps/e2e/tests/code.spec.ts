import type { Locator, Page } from '@playwright/test';
import { EditorPage, expect, MOD, test } from '../helpers/test.ts';

/**
 * Code blocks in a browser: the colours a host's `highlightCode` asks for, which
 * only an engine that paints CSS custom highlights can show, and the language
 * picker, which is a native control inside the editor.
 */

/** How many pixels of `target` are within a whisker of `colour`. */
async function inked(page: Page, target: Locator, colour: string): Promise<number> {
  const shot = (await target.screenshot({ caret: 'hide' })).toString('base64');

  return page.evaluate(
    async ({ shot, colour }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${shot}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const want = context.getImageData(0, 0, 1, 1).data;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;

      for (let at = 0; at < data.length; at += 4) {
        const off = [0, 1, 2].reduce((sum, i) => sum + Math.abs(data[at + i]! - want[i]!), 0);
        count += off < 24 ? 1 : 0;
      }

      return count;
    },
    { shot, colour },
  );
}

/** A token's colour, as the editor's own theme has it. */
const token = (host: Locator, type: string): Promise<string> =>
  host.evaluate(
    (element, name) => getComputedStyle(element).getPropertyValue(name).trim(),
    `--neditor-code-${type}`,
  );

test.describe('32 · code blocks', () => {
  // So that a letter has pixels of its own colour: at 1, Linux draws 12px code
  // almost wholly in the shades between the ink and the ground.
  test.use({ deviceScaleFactor: 3 });

  for (const mount of ['plain', 'shadow', 'iframe'] as const) {
    for (const theme of ['light', 'dark'] as const) {
      test(`CB1 tokens are painted in the theme's colours (${mount}, ${theme})`, async ({
        page,
      }) => {
        const editor = new EditorPage(
          page,
          0,
          mount === 'iframe' ? page.frameLocator('#frame') : undefined,
        );
        await editor.load({ doc: 'code', mount, theme, highlight: true });
        const host = editor.content('code');

        // "const" and "1" of `const x = 1;`, and no comment in it.
        expect(await inked(page, host, await token(host, 'keyword'))).toBeGreaterThan(20);
        expect(await inked(page, host, await token(host, 'number'))).toBeGreaterThan(0);
        // Coloured by ranges, never by elements: the host holds text alone.
        expect(
          await host.evaluate((element) =>
            [...element.childNodes].every((node) => node.nodeType === Node.TEXT_NODE),
          ),
        ).toBe(true);
      });
    }
  }

  test('CB2 typing in coloured code keeps the caret and colours what it made', async ({
    editor,
    page,
  }) => {
    await editor.load({ doc: 'code', highlight: true });
    const host = editor.content('code');
    const comment = await token(host, 'comment');
    // The edges of plain letters pass through the same grey.
    const plain = await inked(page, host, comment);

    await editor.placeCaret('code', 0);
    await editor.type('// ');
    await editor.type('why ');
    expect(await host.textContent()).toBe('// why const x = 1;');
    expect((await editor.selection())?.range.start).toBe(7);
    expect(await inked(page, host, comment)).toBeGreaterThan(plain * 2 + 40);
    expect(await inked(page, host, await token(host, 'keyword'))).toBe(0);

    await editor.press(`${MOD}+z`);
    expect(await host.textContent()).toBe('const x = 1;');
    expect(await inked(page, host, await token(host, 'keyword'))).toBeGreaterThan(20);
  });

  /*
   * R1-C1: taking a node out of the page empties every live range in it, and
   * a block that moved was left in one colour until it was next edited.
   */
  test('CB6 a code block keeps its colours through every move', async ({ editor, page }) => {
    await editor.load({ doc: 'code', highlight: true });
    const host = editor.content('code');
    const keyword = await token(host, 'keyword');
    const ink = await inked(page, host, keyword);
    const order = async (): Promise<string[]> => (await editor.doc()).blocks.map(({ id }) => id);

    expect(ink).toBeGreaterThan(20);
    await page.evaluate(() => window.__e2e.editor.selectBlocks(['code']));
    await editor.press(`${MOD}+Shift+ArrowUp`);
    expect(await order()).toEqual(['code', 'p1', 'p2']);
    await editor.clickAt('p2', 0);
    expect(await inked(page, host, keyword)).toBe(ink);

    // A peer's reorder, and the mount taken out of the page and put back.
    const doc = await editor.doc();
    await editor.setDocument({ blocks: [doc.blocks[1]!, doc.blocks[2]!, doc.blocks[0]!] });
    expect(await order()).toEqual(['p1', 'p2', 'code']);
    expect(await inked(page, host, keyword)).toBe(ink);
    await editor.root.evaluate((root) => {
      const parent = root.parentNode!;
      const after = root.nextSibling;
      root.remove();
      parent.insertBefore(root, after);
    });
    expect(await inked(page, host, keyword)).toBe(ink);
  });

  test('CB7 the picker holds its text at any root font size', async ({ editor, page }) => {
    await editor.load({ doc: 'code' });
    const picker = editor.block('code').getByRole('combobox', { name: 'Language' });

    for (const size of ['100%', '62.5%', '50%']) {
      const { tall, font, over } = await picker.evaluate((element, size) => {
        document.documentElement.style.fontSize = size;
        const box = element.getBoundingClientRect();
        const code = element.parentElement!.querySelector('code')!.getBoundingClientRect();

        return {
          tall: box.height,
          font: parseFloat(getComputedStyle(element).fontSize),
          over: box.bottom - code.top,
        };
      }, size);

      expect([size, tall >= 24, tall >= font * 1.4, over <= 0]).toEqual([size, true, true, true]);
    }

    await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  });

  test('CB3 the picker names the language, and undo from it takes it back', async ({ editor }) => {
    await editor.load({ doc: 'code' });
    const picker = editor.block('code').getByRole('combobox', { name: 'Language' });
    await expect(picker).toHaveValue('');
    await picker.selectOption({ label: 'TypeScript' });
    expect((await editor.blockData('code'))?.language).toBe('ts');
    expect(await editor.markdown()).toContain('```ts\nconst x = 1;\n```');

    await picker.focus();
    await editor.press(`${MOD}+z`);
    await expect(picker).toHaveValue('');
    expect((await editor.blockData('code'))?.language).toBeUndefined();
  });

  test('CB4 a press on the picker leaves no gesture behind', async ({ editor, page }) => {
    await editor.load({ doc: 'code' });
    const picker = editor.block('code').getByRole('combobox', { name: 'Language' });
    await picker.click();
    await page.keyboard.press('Escape');
    await editor.placeCaret('p1', 2);
    // With a press still held, the first Escape only ended the gesture.
    await editor.press('Escape');
    expect(await editor.selected()).toEqual(['p1']);
  });

  test('CB5 read-only, the language is a label and there is no picker', async ({ editor }) => {
    await editor.load({ doc: 'code', editable: false });
    await expect(editor.block('code').getByRole('combobox')).toHaveCount(0);
    expect(
      await editor
        .block('code')
        .locator('pre')
        .evaluate((pre) => getComputedStyle(pre, '::before').content),
    ).toContain('code');
  });
});
