import type { Page } from '@playwright/test';
import { expect, MOD, test } from '../helpers/test.ts';

// A 1×1 transparent PNG.
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test.describe('15 · images', () => {
  test('I1 /image opens the editor; a URL renders a real, loaded picture', async ({
    editor,
    page,
  }) => {
    await editor.load({ doc: 'empty' });
    await editor.placeCaret('p1', 0);
    await editor.type('/image');
    await page.keyboard.press('Enter');
    const dialog = editor.portal('image-editor');
    await expect(dialog).toBeVisible();
    const url = dialog.getByRole('textbox', { name: 'Image URL' });
    await expect(url).toBeFocused();
    await url.fill('/sample.png');
    await dialog.getByRole('textbox', { name: 'Alt text' }).fill('A sample');
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();

    const image = editor.root.locator('img.neditor-image__img');
    await expect(image).toHaveAttribute('src', '/sample.png');
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    // Focus moves to the caption.
    await expect(editor.root.locator('figcaption.neditor-block__content')).toBeFocused();
  });

  for (const unsafe of ['javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zy8+']) {
    test(`I2 "${unsafe.slice(0, 22)}…" is refused with a visible error`, async ({
      editor,
      page,
    }) => {
      await editor.load({ doc: 'image-empty' });
      await editor.clickControl(editor.block('img').locator('.neditor-image__placeholder'));
      const dialog = editor.portal('image-editor');
      const url = dialog.getByRole('textbox', { name: 'Image URL' });
      await url.fill(unsafe);
      await page.keyboard.press('Enter');
      await expect(dialog).toBeVisible();
      await expect(url).toHaveAttribute('aria-invalid', 'true');
      await expect(dialog.locator('.neditor-image-editor__error')).toBeVisible();
      expect((await editor.blockData('img'))?.src).toBe('');
      await page.keyboard.press('Escape');
    });
  }

  test('I2b a base64 PNG data URL is accepted', async ({ editor, page }) => {
    await editor.load({ doc: 'image-empty' });
    await editor.clickControl(editor.block('img').locator('.neditor-image__placeholder'));
    await editor.portal('image-editor').getByRole('textbox', { name: 'Image URL' }).fill(PNG);
    await page.keyboard.press('Enter');
    expect((await editor.blockData('img'))?.src).toBe(PNG);
  });

  test('I3 the alt text is the picture’s accessible name; the trigger sits over it, not around it', async ({
    editor,
    page,
  }) => {
    await editor.load({ doc: 'image' });
    await expect(page.getByRole('img', { name: 'A blue gradient' })).toBeVisible();
    const structure = await editor.block('img').evaluate((view) => {
      const img = view.querySelector('img')!;
      const trigger = view.querySelector('.neditor-image__trigger')!;
      const a = img.getBoundingClientRect();
      const b = trigger.getBoundingClientRect();
      return {
        wrapped: trigger.contains(img),
        siblings: img.parentElement === trigger.parentElement,
        covers:
          b.left <= a.left + 1 &&
          b.right >= a.right - 1 &&
          b.top <= a.top + 1 &&
          b.bottom >= a.bottom - 1,
      };
    });
    expect(structure).toEqual({ wrapped: false, siblings: true, covers: true });
    await expect(
      page.getByRole('button', { name: 'Edit image source and alt text' }),
    ).toBeVisible();
  });

  test('I4 Remove, or an empty URL, turns the block back into a paragraph', async ({
    editor,
    page,
  }) => {
    await editor.load({ doc: 'image' });
    const trigger = editor.block('img').locator('.neditor-image__trigger');
    await editor.clickControl(trigger);
    await editor.portal('image-editor').getByRole('button', { name: 'Remove' }).click();
    expect(await editor.blockData('img')).toMatchObject({ type: 'paragraph' });

    await page.keyboard.press(`${MOD}+z`);
    await editor.clickControl(editor.block('img').locator('.neditor-image__trigger'));
    await editor.portal('image-editor').getByRole('textbox', { name: 'Image URL' }).fill('');
    await page.keyboard.press('Enter');
    expect((await editor.blockData('img'))?.type).toBe('paragraph');
  });

  test('I5 the caption is rich text; Backspace at its start selects the image', async ({
    editor,
    page,
  }) => {
    await editor.load({ doc: 'image' });
    await editor.placeCaret('img', 0, 1);
    await page.keyboard.press(`${MOD}+b`);
    expect((await editor.blockData('img'))?.content[0]).toEqual({ text: 'A', marks: ['bold'] });
    await editor.placeCaret('img', 0);
    await page.keyboard.press('Backspace');
    expect(await editor.selected()).toEqual(['img']);
    expect((await editor.blockData('img'))?.src).toBe('/sample.png');
  });

  test('I6 read-only disables the image trigger and draws no "Add an image" prompt', async ({
    editor,
  }) => {
    await editor.load({ doc: 'image', editable: false });
    await expect(editor.block('img').locator('.neditor-image__trigger')).toBeDisabled();
    // A disabled authoring prompt is still an authoring prompt (AGENTS.md:
    // "A control is an offer"), so a read-only empty image draws none.
    await editor.load({ doc: 'image-empty', editable: false });
    await expect(editor.block('img').locator('.neditor-image__placeholder')).toHaveCount(0);
  });

  // e2e only: the defect is WebKit's own Tab order, which skips any button
  // without an explicit tabindex; happy-dom has no Tab order to ask.
  test('I7 the image trigger and the "Add an image" button are Tab stops in every engine', async ({
    editor,
    page,
  }) => {
    // Was A11Y-4: WebKit left the trigger out of the Tab order, so the alt
    // text could not be corrected from the keyboard there.
    await editor.load({ doc: 'image' });
    await editor.caretAtEnd('before');
    await page.keyboard.press('Tab');
    await expect(editor.block('img').locator('.neditor-image__trigger')).toBeFocused();

    await editor.load({ doc: 'image-empty' });
    await editor.caretAtEnd('before');
    await page.keyboard.press('Tab');
    await expect(editor.block('img').locator('.neditor-image__placeholder')).toBeFocused();

    // Read-only the trigger is disabled, and the explicit tabindex does not
    // put it back.
    await editor.load({ doc: 'image', editable: false });
    await page.locator('#before').focus();
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press('Tab');
      await expect(editor.block('img').locator('.neditor-image__trigger')).not.toBeFocused();
    }
  });

  test('I8 an empty caption does not name its figure after the placeholder', async ({ editor }) => {
    // Was UI-9: the placeholder is generated content, which is part of the
    // accessible name, so the figure announced itself as "Add a caption".
    await editor.load({ doc: 'image' });
    await editor.setDocument({
      blocks: [
        {
          id: 'img',
          type: 'image',
          content: [],
          depth: 0,
          src: '/sample.png',
          alt: 'A blue gradient',
        },
      ],
    });
    const caption = editor.block('img').locator('figcaption');
    // Still drawn for a sighted author...
    expect(
      await caption.evaluate((element) => getComputedStyle(element, '::before').content),
    ).toContain('Add a caption');
    // ...and named only by what is really there.
    const tree = await editor.block('img').ariaSnapshot();
    expect(tree).not.toContain('Add a caption');
    expect(tree).toContain('img "A blue gradient"');
  });

  const FILE = {
    name: 'shot.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG.slice(PNG.indexOf(',') + 1), 'base64'),
  };
  const finishUpload = (page: Page, src: string | null): Promise<void> =>
    page.evaluate((src) => {
      const { __upload } = window as unknown as {
        __upload: { land(src: string): void; fail(): void };
      };

      if (src === null) {
        __upload.fail();
      } else {
        __upload.land(src);
      }
    }, src);

  /*
   * R1-U-2: landing closed the popover under the reader, and the rest of the
   * alt text was typed into the caption.
   */
  test('IU1 a file chosen in the popover lands without taking the keyboard', async ({
    editor,
    page,
  }) => {
    await editor.load({ doc: 'image-empty', upload: true });
    await editor.clickControl(editor.block('img').locator('.neditor-image__placeholder'));
    const dialog = editor.portal('image-editor');
    const chooser = page.waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Upload a file' }).click();
    await (await chooser).setFiles(FILE);
    await expect(dialog.getByRole('button', { name: 'Uploading…' })).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Alt text' }).click();
    await page.keyboard.type('A sh');
    await finishUpload(page, '/sample.png');
    await expect(editor.block('img').locator('img')).toHaveAttribute('src', '/sample.png');
    await expect(dialog.getByRole('textbox', { name: 'Image URL' })).toHaveValue('/sample.png');
    await page.keyboard.type('ot');
    await expect(dialog.getByRole('textbox', { name: 'Alt text' })).toHaveValue('A shot');
    await page.keyboard.press('Enter');

    await expect(dialog).toBeHidden();
    expect(await editor.blockData('img')).toMatchObject({
      src: '/sample.png',
      alt: 'A shot',
      content: [],
    });
    await expect(editor.root.locator('figcaption.neditor-block__content')).toBeFocused();
  });

  test('IU4 a press elsewhere keeps the alt text typed after it landed', async ({
    editor,
    page,
  }) => {
    await editor.load({ doc: 'image-empty', upload: true });
    await editor.clickControl(editor.block('img').locator('.neditor-image__placeholder'));
    const dialog = editor.portal('image-editor');
    // By its button, which Safari gives no focus: the picture landing closed a
    // popover that held none.
    const chooser = page.waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Upload a file' }).click();
    await (await chooser).setFiles(FILE);
    await finishUpload(page, '/sample.png');
    await expect(editor.block('img').locator('img')).toHaveAttribute('src', '/sample.png');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Alt text' }).fill('A shot');
    await page.mouse.click(1090, 790);
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await editor.blockData('img'))?.alt).toBe('A shot');
  });

  test('IU2 a failed upload says so and leaves the popover open', async ({ editor, page }) => {
    await editor.load({ doc: 'image-empty', upload: true });
    await editor.clickControl(editor.block('img').locator('.neditor-image__placeholder'));
    const dialog = editor.portal('image-editor');
    await dialog.locator('input[type="file"]').setInputFiles(FILE);
    await finishUpload(page, null);
    await expect(dialog.locator('.neditor-image-editor__error')).toHaveText(
      'The image could not be uploaded',
    );
    await expect(dialog.getByRole('button', { name: 'Upload a file' })).toBeVisible();
    expect(await page.evaluate(() => window.__e2e.errors.splice(0).map(String))).toEqual([
      'Error: offline',
    ]);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('IU3 the width chosen is how wide the picture is drawn', async ({ editor }) => {
    await editor.load({ doc: 'image' });
    const image = editor.block('img').locator('img');
    const column = editor.block('img').locator('.neditor-image');
    await editor.clickControl(editor.block('img').locator('.neditor-image__trigger'));
    const dialog = editor.portal('image-editor');
    await dialog.getByRole('combobox', { name: 'Width' }).selectOption('50');
    await dialog.getByRole('button', { name: 'Apply' }).click();

    const drawn = (await image.boundingBox())!.width / (await column.boundingBox())!.width;
    expect(drawn).toBeCloseTo(0.5, 2);
    expect(await editor.markdown()).toContain('width="50%"');
  });
});
