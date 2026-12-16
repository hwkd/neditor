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
        expect(await host.evaluate((element) => element.childNodes.length)).toBe(1);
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
