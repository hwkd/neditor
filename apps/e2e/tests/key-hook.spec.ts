import { expect, MOD, test } from '../helpers/test.ts';
import type { EditorPage } from '../helpers/editor.ts';

/**
 * `onKeyDown` with a real keyboard: a host's ⌘/Ctrl+Enter, taken and
 * cancelled in a paragraph, and declined in a to-do, where the editor's own
 * binding toggles the check.
 */

async function savingOnModEnter(editor: EditorPage): Promise<void> {
  await editor.page.evaluate(async () => {
    const page = window as unknown as { __saves: unknown[] };
    page.__saves = [];
    await window.__e2e.remount({
      onKeyDown: (event, context) => {
        if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing) {
          return false;
        }

        if (context.blockType === 'todo') {
          return false;
        }

        event.preventDefault();
        page.__saves.push(context);
        return true;
      },
    });
  });
}

const saves = (editor: EditorPage) =>
  editor.page.evaluate(() => (window as unknown as { __saves: unknown[] }).__saves);

test.describe('30 · a host’s own keys', () => {
  test('KH1 ⌘/Ctrl+Enter taken by the host saves, and nothing is typed or split', async ({
    editor,
  }) => {
    await editor.load();
    await savingOnModEnter(editor);
    await editor.clickAt('p1', 5);

    await editor.press(`${MOD}+Enter`);

    expect(await saves(editor)).toEqual([{ blockId: 'p1', blockType: 'paragraph' }]);
    expect(await editor.texts()).toEqual(['Alpha one', 'Bravo two', 'Charlie three']);
    expect(await editor.canUndo()).toBe(false);

    // Every other key is still the editor's.
    await editor.press('Enter');

    expect(await editor.texts()).toEqual(['Alpha', ' one', 'Bravo two', 'Charlie three']);
  });

  test('KH2 declined in a to-do, the editor’s own ⌘/Ctrl+Enter toggles the check', async ({
    editor,
  }) => {
    await editor.load();
    await savingOnModEnter(editor);
    await editor.setDocument({
      blocks: [{ id: 't', type: 'todo', depth: 0, content: [{ text: 'task' }], checked: false }],
    });
    await editor.clickAt('t', 2);

    await editor.press(`${MOD}+Enter`);

    expect(await saves(editor)).toEqual([]);
    expect((await editor.blockData('t'))?.checked).toBe(true);
  });
});
