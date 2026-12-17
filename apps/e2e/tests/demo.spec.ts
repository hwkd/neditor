import { fileURLToPath } from 'node:url';
import { expect, test } from '../helpers/test.ts';

/**
 * A smoke test of the Astro demo site in apps/web. playwright.config.ts starts
 * its dev server on :4391, and a server that fails to start fails the whole
 * run, as any web server in that config does. DEMO_URL points the spec at a
 * demo running elsewhere; if that one is unreachable, its tests skip.
 */
const DEMO_URL = process.env.DEMO_URL ?? `http://localhost:${process.env.DEMO_PORT ?? 4391}/`;

test.describe('27 · demo site smoke', () => {
  test.use({ invariants: false });

  test.beforeEach(async ({ request }) => {
    const up = await request
      .get(DEMO_URL)
      .then((response) => response.ok())
      .catch(() => false);
    test.skip(
      !up,
      `the demo site is not running at ${DEMO_URL} (start it in apps/web with DEMO_NO_TOOLBAR=1 vp run dev and set DEMO_URL to its address)`,
    );
  });

  test('DS1 the demo loads cleanly and renders every seeded block type', async ({ page }) => {
    await page.goto(DEMO_URL);
    const editor = page.locator('#editor.neditor');
    await expect(editor).toBeVisible();
    const types = await editor
      .locator(':scope > .neditor-block')
      .evaluateAll((blocks) =>
        [...new Set(blocks.map((block) => (block as HTMLElement).dataset.blockType ?? ''))].sort(
          (a, b) => a.localeCompare(b),
        ),
      );
    expect(types).toEqual(
      [
        'bulleted_list',
        'callout',
        'code',
        'divider',
        'heading1',
        'heading2',
        'image',
        'math',
        'paragraph',
        'quote',
        'table',
        'todo',
        'toggle',
      ].sort(),
    );
    await expect
      .poll(() => editor.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    // KaTeX, fetched once the editor is up, draws the seeded formulas.
    await expect(editor.locator('[data-block-id="seed-21"] .katex')).toHaveCount(3);
  });

  test('DS2 undo/redo buttons follow history without stealing the caret; the inspector tracks edits', async ({
    page,
  }) => {
    await page.goto(DEMO_URL);
    const undo = page.locator('[data-action="undo"]');
    const redo = page.locator('[data-action="redo"]');
    const markdown = page.locator('[data-output="markdown"]');
    await expect(undo).toBeDisabled();

    await page.locator('[data-block-id="seed-13"] .neditor-block__content').click();
    await page.keyboard.type('smoke test');
    await expect(undo).toBeEnabled();
    await expect(markdown).toContainText('smoke test');

    await undo.click();
    await expect(markdown).not.toContainText('smoke test');
    await expect(redo).toBeEnabled();
    // The caret stayed in the document, so typing goes on where it was.
    await page.keyboard.type('!');
    await expect(markdown).toContainText('!');

    await page.getByRole('tab', { name: 'JSON' }).click();
    await expect(page.locator('[data-output="json"]')).toBeVisible();
    await expect(page.locator('[data-output="json"]')).toContainText('"seed-13"');
  });

  // e2e only: the demo page, real focus and Firefox's form-state restoration.
  test('DS3 pressing Undo from the keyboard until the history is empty hands focus to Redo', async ({
    page,
  }) => {
    // Was A11Y-3: the last undo disabled the button, focus() on it did
    // nothing, focus stayed in the document and the next Space typed there.
    await page.goto(DEMO_URL);
    const undo = page.locator('[data-action="undo"]');
    const redo = page.locator('[data-action="redo"]');
    const markdown = page.locator('[data-output="markdown"]');
    await page.locator('[data-block-id="seed-13"] .neditor-block__content').click();
    await page.keyboard.type('hello');
    await expect(undo).toBeEnabled();

    await undo.focus();
    await page.keyboard.press('Space');
    await expect(undo).toBeDisabled();
    await expect(redo).toBeFocused();
    await expect(markdown).not.toContainText('hello');

    // The next Space redoes rather than typing a space into the document.
    await page.keyboard.press('Space');
    await expect(markdown).toContainText('hello');
    await expect(redo).toBeDisabled();
    await expect(undo).toBeFocused();
  });

  test('DS4 a reload does not bring back enabled history buttons', async ({ page }) => {
    // Was A11Y-6 (Firefox): form-state restoration re-enabled the buttons
    // from before the reload, over a history that no longer existed.
    await page.goto(DEMO_URL);
    await page.locator('[data-block-id="seed-13"] .neditor-block__content').click();
    await page.keyboard.type('abc');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('[data-action="redo"]')).toBeEnabled();

    await page.reload();
    await page.locator('#editor.neditor').waitFor();
    await expect(page.locator('[data-action="undo"]')).toBeDisabled();
    await expect(page.locator('[data-action="redo"]')).toBeDisabled();
  });

  test('DS5 the lede keeps the space before every element that opens a source line', async ({
    page,
  }) => {
    // Astro's compression dropped the line break before them: "Type**bold**".
    await page.goto(DEMO_URL);
    const lede = (await page.locator('.lede').innerText()).replace(/\s+/g, ' ');
    for (const phrase of [
      'Type **bold**',
      'or [text](url)',
      '# , - ,',
      'indents, ',
      'reorder. Esc',
      'type $x^2$',
    ]) {
      expect(lede).toContain(phrase);
    }
  });

  // The copy is written in Apple's glyphs and order (`⇧⌘Z`) and, off Apple
  // platforms, rewritten to the keys the editor takes there. The page asks
  // `navigator.userAgentData` and, where there is none, `navigator.platform`,
  // so each test answers for both: they hold on any host. The second says
  // `MacIntel` too, so only a page that asks `userAgentData` first passes it.
  for (const [platform, agentData] of [
    ['MacIntel', null],
    ['Windows', 'Windows'],
  ] as const) {
    test(`DS6 the shortcuts in the copy name the keys of the platform (${platform})`, async ({
      page,
    }) => {
      await page.addInitScript((value) => {
        Object.defineProperty(Navigator.prototype, 'platform', {
          configurable: true,
          get: () => 'MacIntel',
        });
        Object.defineProperty(Navigator.prototype, 'userAgentData', {
          configurable: true,
          get: () => (value === null ? undefined : { platform: value }),
        });
      }, agentData);
      await page.goto(DEMO_URL);
      await page.locator('#editor.neditor').waitFor();

      const keys = (await page.locator('kbd').allTextContents()).map((text) => text.trim());
      const hint = ((await page.locator('.editor-actions__hint').textContent()) ?? '').trim();
      const all = [...keys, hint];

      if (platform === 'MacIntel') {
        expect(hint).toBe('⌘Z / ⇧⌘Z');
        expect(keys).toEqual(expect.arrayContaining(['⌘B', '⌘K', '⇧⌘↑', '⌘Z', '⇧⌘E']));
        expect(all.filter((text) => /Ctrl|Shift/.test(text))).toEqual([]);
      } else {
        expect(hint).toBe('Ctrl+Z / Ctrl+Shift+Z');
        expect(keys).toEqual(
          expect.arrayContaining(['Ctrl+B', 'Ctrl+K', 'Ctrl+Shift+↑', 'Ctrl+Z', 'Ctrl+Shift+E']),
        );
        expect(all.filter((text) => /[⌘⇧]/.test(text))).toEqual([]);
        expect(all.filter((text) => text.includes('Shift+Ctrl+'))).toEqual([]);
      }
    });
  }

  test("DS7 the page under test does not load Astro's dev toolbar", async ({ page }) => {
    // The toolbar's audit fetches the seed's image, and a reload under that
    // fetch put its error in this page's console: DS4 failed on it 1 run in
    // 30 in WebKit, and 37 in 100 on a busy machine. playwright.config.ts
    // starts the demo without it (DEMO_NO_TOOLBAR). Asked of the script tag
    // the server writes into the page, since the toolbar's own element is
    // only added once that script has run. A demo of your own behind DEMO_URL
    // has to be started the same way.
    await page.goto(DEMO_URL);
    await page.locator('#editor.neditor').waitFor();
    await expect(page.locator('script[src*="dev-toolbar"]')).toHaveCount(0);
    await expect(page.locator('astro-dev-toolbar')).toHaveCount(0);
  });

  test('DS8 the Contents tab lists the headings and goes to one; the code is coloured', async ({
    page,
  }) => {
    await page.goto(DEMO_URL);
    const contents = page.locator('[data-contents]');
    await page.getByRole('tab', { name: 'Contents' }).click();
    await expect(contents.getByRole('button')).toHaveText([
      'A block editor, from scratch',
      'Rich text',
      'Math',
      'Code',
      'Next up',
    ]);
    await contents.getByRole('button', { name: 'Code' }).click();
    await expect(page.locator('[data-block-id="seed-30"] .neditor-block__content')).toBeFocused();

    // Prism's TypeScript, through `highlightCode`: the ranges the editor
    // colours as keywords.
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...(CSS.highlights.get('neditor-code-keyword') ?? [])].map((range) =>
            (range.startContainer as Text).data.slice(range.startOffset, range.endOffset),
          ),
        ),
      )
      .toEqual(expect.arrayContaining(['import', 'from', 'const']));
  });

  test('DS9 the language picker offers only the languages the page can colour', async ({
    page,
  }) => {
    await page.goto(DEMO_URL);
    const picker = page
      .locator('[data-block-id="seed-31"]')
      .getByRole('combobox', { name: 'Language' });
    await expect(picker).toHaveValue('ts');
    const offered = await picker
      .locator('option')
      .evaluateAll((options) =>
        options.map((option) => (option as HTMLOptionElement).value).filter(Boolean),
      );
    expect(offered).toEqual(['bash', 'css', 'html', 'js', 'json', 'python', 'ts']);
  });

  test('DS10 the inspector writes only the panel on show, once a frame, with data: URLs cut short', async ({
    page,
  }) => {
    await page.goto(DEMO_URL);
    const markdown = page.locator('[data-output="markdown"]');
    const json = page.locator('[data-output="json"]');
    await expect(markdown).toContainText('# A block editor, from scratch');
    // Hidden panels wait for their tab.
    await expect(json).toHaveText('');
    await expect(page.locator('[data-contents] li')).toHaveCount(0);

    // Five changes in one task are one write.
    await page.locator('[data-block-id="seed-13"] .neditor-block__content').click();
    const writes = await page.evaluate(async () => {
      const panel = document.querySelector('[data-output="markdown"]')!;
      let count = 0;
      const observer = new MutationObserver((records) => {
        count += records.length;
      });
      observer.observe(panel, { childList: true });

      for (const letter of 'abcde') {
        document.execCommand('insertText', false, letter);
      }

      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      observer.disconnect();
      return count;
    });
    expect(writes).toBe(1);
    await expect(markdown).toContainText('abcde');

    // The demo's uploader keeps the file as a data: URL.
    await page.locator('[data-block-id="seed-18"] .neditor-image__trigger').click();
    await page
      .locator('.neditor-image-editor input[type="file"]')
      .setInputFiles(fileURLToPath(new URL('../../web/public/sample.png', import.meta.url)));
    await expect(page.locator('[data-block-id="seed-18"] img')).toHaveAttribute(
      'src',
      /^data:image\/png;base64,/,
    );
    await page.keyboard.press('Escape');

    const shortened = 'data:image/png;base64,… (6 KB)';
    await expect(markdown).toContainText(`<img src="${shortened}"`);
    await expect(markdown).not.toContainText('iVBORw0KGgo');
    await page.getByRole('tab', { name: 'JSON' }).click();
    await expect(json).toContainText(`"src": "${shortened}"`);
    await expect(json).toContainText('abcde');
    await expect(json).not.toContainText('iVBORw0KGgo');
  });
});
