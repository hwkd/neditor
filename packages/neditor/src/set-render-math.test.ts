// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { Block, MathRenderer, NEditorOptions } from './index.ts';
import { MATH_ATOM, createEditor } from './index.ts';
import type { NEditor } from './editor.ts';

/**
 * `setRenderMath`: a typesetter that arrives after the editor (KaTeX fetched
 * on first use) draws every formula already on screen, and says which
 * equations it refuses, without the document, the caret or history knowing.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

function mount(blocks: Block[], options: Partial<NEditorOptions> = {}): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, ...options });
  editors.push(editor);

  return editor;
}

/** Draws TeX as `<i class="drawn">`, and refuses anything containing `bad`. */
const real: MathRenderer = (tex) => {
  if (tex.includes('bad')) {
    throw new Error('invalid');
  }

  const drawn = document.createElement('i');
  drawn.className = 'drawn';
  drawn.textContent = tex;

  return drawn;
};

/** What a lazy host drew before its typesetter arrived: anything, refusing nothing. */
const placeholder: MathRenderer = (tex) => {
  const held = document.createElement('span');
  held.className = 'held';
  held.textContent = tex;

  return held;
};

const formulaPara = (id: string, tex: string, depth = 0): Block =>
  ({
    id,
    type: 'paragraph',
    depth,
    content: [{ text: 'x ' }, { text: MATH_ATOM, math: tex }, { text: ' y' }],
  }) as Block;

const equation = (id: string, tex: string): Block =>
  ({ id, type: 'math', depth: 0, content: [{ text: tex }] }) as Block;

const formula = (editor: NEditor, id: string): HTMLElement =>
  editor.element.querySelector<HTMLElement>(`[data-block-id="${id}"] [data-neditor-math]`)!;

const equationBox = (editor: NEditor, id: string): HTMLElement =>
  editor.element.querySelector<HTMLElement>(`[data-block-id="${id}"] .neditor-math-block`)!;

describe('setRenderMath', () => {
  test('draws the formulas already on screen, touching no text, caret or history', () => {
    const changes = vi.fn<(doc: unknown) => void>();
    const editor = mount([formulaPara('a', 'x^2')], { onChange: changes });

    expect(formula(editor, 'a').querySelector('.neditor-math__source')?.textContent).toBe('x^2');

    editor.focusRange('a', 1, 4);
    const document_ = editor.getDocument();
    const selection = editor.getSelectionState();

    editor.setRenderMath(real);

    expect(formula(editor, 'a').querySelector('.drawn')?.textContent).toBe('x^2');
    expect(editor.getDocument()).toEqual(document_);
    expect(editor.getSelectionState()).toEqual(selection);
    expect(editor.canUndo).toBe(false);
    expect(changes).not.toHaveBeenCalled();
  });

  test('says which equations the late renderer refuses, though the placeholder drew them', () => {
    const editor = mount([equation('good', 'a+b'), equation('bad', '\\bad{')], {
      renderMath: placeholder,
    });

    expect(equationBox(editor, 'bad').dataset.rendered).toBe('true');

    editor.setRenderMath(real);

    const good = equationBox(editor, 'good');
    const bad = equationBox(editor, 'bad');

    expect(good.dataset.rendered).toBe('true');
    expect(good.querySelector('.drawn')?.textContent).toBe('a+b');
    expect(bad.dataset.rendered).toBe('false');
    expect(bad.querySelector<HTMLElement>('.neditor-math-block__error')?.hidden).toBe(false);
    expect(
      editor.element
        .querySelector('[data-block-id="bad"] .neditor-block__content')
        ?.getAttribute('aria-describedby'),
    ).toBeTruthy();
  });

  test('and what is drawn later -- a fold opened afterwards -- uses it too', () => {
    const editor = mount([
      { id: 't', type: 'toggle', depth: 0, content: [{ text: 'fold' }], collapsed: true } as Block,
      formulaPara('inner', 'k', 1),
    ]);

    editor.setRenderMath(real);
    editor.toggleCollapsed('t');

    expect(formula(editor, 'inner').querySelector('.drawn')?.textContent).toBe('k');
  });

  test('null goes back to showing TeX', () => {
    const editor = mount([formulaPara('a', 'x^2'), equation('e', 'y')], { renderMath: real });

    editor.setRenderMath(null);

    expect(formula(editor, 'a').querySelector('.neditor-math__source')?.textContent).toBe('x^2');
    expect(equationBox(editor, 'e').dataset.rendered).toBe('false');
    expect(
      equationBox(editor, 'e').querySelector<HTMLElement>('.neditor-math-block__error')?.hidden,
    ).toBe(true);
  });

  test('redraws an open equation popover’s preview, marking TeX it refuses', () => {
    const editor = mount(
      [{ id: 'a', type: 'paragraph', depth: 0, content: [{ text: 'ab' }] } as Block],
      {
        renderMath: placeholder,
      },
    );

    editor.focus('a', 1);
    editor.openMathEditor();
    const input = document.querySelector<HTMLInputElement>('.neditor-math-editor input')!;
    input.value = '\\bad{';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    expect(input.getAttribute('aria-invalid')).toBe(null);

    editor.setRenderMath(real);

    expect(input.getAttribute('aria-invalid')).toBe('true');
  });
});
