import { expect, test } from '../helpers/test.ts';

/**
 * `setRenderMath` in a real engine: KaTeX handed over after the editor
 * mounted draws every formula, flags the equation it refuses, and leaves the
 * caret where the reader had it, so the next letter lands there.
 */

test.describe('31 · a typesetter that arrives later', () => {
  test('RM1 KaTeX handed over late draws the formulas, flags bad TeX, and the caret stays', async ({
    editor,
  }) => {
    await editor.load({ doc: 'math' });
    await editor.setDocument({
      blocks: [
        ...(await editor.doc()).blocks,
        { id: 'bad', type: 'math', depth: 0, content: [{ text: '\\frac{' }] },
      ],
    });

    // Without a renderer, TeX source.
    await expect(editor.block('m1').locator('.katex')).toHaveCount(0);

    // A caret between the two formulas: "Area ▢ an|d ▢ end".
    await editor.placeCaret('m1', 9);
    await editor.page.evaluate(() => window.__e2e.editor.setRenderMath(window.__e2e.renderKatex));

    await expect(editor.block('m1').locator('.katex')).toHaveCount(2);
    await expect(editor.block('eq').locator('.neditor-math-block')).toHaveAttribute(
      'data-rendered',
      'true',
    );
    await expect(editor.block('bad').locator('.neditor-math-block')).toHaveAttribute(
      'data-rendered',
      'false',
    );
    await expect(editor.block('bad').locator('.neditor-math-block__error')).toBeVisible();
    expect(await editor.canUndo()).toBe(false);
    expect(await editor.selection()).toMatchObject({ blockId: 'm1', range: { start: 9, end: 9 } });

    await editor.type('Z');

    expect((await editor.texts())[0]).toBe('Area ￼ anZd ￼ end');
  });
});
