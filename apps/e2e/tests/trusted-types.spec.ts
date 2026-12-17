import { writeClipboard } from '../helpers/clipboard.ts';
import { expect, MOD, test } from '../helpers/test.ts';

/**
 * The editor on a page that enforces Trusted Types and allows no policy but
 * the editor's own (fixtures/trusted-types.html). happy-dom enforces nothing,
 * so the unit test can only mock the policy; this is the browser's own check.
 * Chromium only: Firefox and WebKit do not enforce the directive yet.
 */
test.describe('33 · Trusted Types', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Trusted Types is enforced in Chromium',
  );

  test('TT1 a paste of HTML lands with no Trusted Types violation', async ({
    page,
    consoleErrors,
  }) => {
    await page.goto('/trusted-types.html');
    const host = page.locator('#stage .neditor-block__content').first();
    await expect(host).toBeVisible();

    // The page really enforces it: a string assigned as HTML is refused.
    const refused = await page.evaluate(() => {
      try {
        document.createElement('div').innerHTML = '<b>x</b>';
        return false;
      } catch (error) {
        return error instanceof TypeError;
      }
    });
    expect(refused).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__violations.length)).toBe(1);
    await page.evaluate(() => {
      window.__violations = [];
    });
    consoleErrors.length = 0;

    await host.click();
    await writeClipboard(page, {
      html: '<p>Hello <b>bold</b> and <a href="https://example.com/">a link</a></p><ul><li>one</li></ul>',
      text: 'Hello bold and a link\none',
    });
    await page.keyboard.press(`${MOD}+v`);

    await expect
      .poll(() => page.evaluate(() => window.__tt.getDocument().blocks.map(({ type }) => type)))
      .toEqual(['paragraph', 'bulleted_list']);
    const [paragraph, item] = await page.evaluate(() => window.__tt.getDocument().blocks);
    expect(paragraph!.content).toEqual([
      { text: 'Hello ' },
      { text: 'bold', marks: ['bold'] },
      { text: ' and ' },
      { text: 'a link', link: 'https://example.com/' },
    ]);
    expect(item!.content).toEqual([{ text: 'one' }]);
    expect(await page.evaluate(() => window.__violations)).toEqual([]);
  });
});
