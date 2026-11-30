// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block, NEditor } from './index.ts';
import { MATH_ATOM, createEditor, normalizeDocument, parseInlineMarkdown } from './index.ts';
import { getSelectionEnds } from './view/selection.ts';

/**
 * Regression tests for the keyboard findings of the 29 Nov 2026 audit
 * (KEYS-1 to KEYS-4, KEYS-8, KEYS-9, MD-1, MD-6). Each is the finding's
 * literal scenario where happy-dom can observe it; what only a browser
 * decides -- where an engine leaves the caret, what its own arrow does -- is
 * pinned in `apps/e2e/tests/math.spec.ts` and `input-rules.spec.ts`.
 */

const m = (tex: string) => ({ text: MATH_ATOM, math: tex });
const text = (value: string): Block['content'] => [{ text: value }];

function block(over: Partial<Block> & { id: string }): Block {
  return { type: 'paragraph', depth: 0, content: [], ...over } as Block;
}

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

function mount(blocks: Block[], options: Record<string, unknown> = {}): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, ...options });
  editors.push(editor);
  return editor;
}

const hostOf = (editor: NEditor, id: string): HTMLElement =>
  editor.element.querySelector<HTMLElement>(`[data-block-id="${id}"] .neditor-block__content`)!;

const contentOf = (editor: NEditor, id: string) =>
  editor.getDocument().blocks.find((candidate) => candidate.id === id)?.content;

/** A renderer that draws a lot of text, so an offset counting it is visibly wrong. */
const loud = (tex: string) => `<span class="drawn">${'#'.repeat(20)}${tex}</span>`;

function keydown(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** A real ←/→: keydown, then the keyup after which a move that went nowhere crosses. */
function arrow(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const down = keydown(target, key, init);
  document.activeElement?.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
  return down;
}

function beforeInput(host: HTMLElement, inputType: string, data: string | null = null): InputEvent {
  const event = new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true });
  host.dispatchEvent(event);
  return event;
}

/**
 * Types at the end of a host as a browser does: `beforeinput` first, and
 * only when nobody cancelled it the character in the DOM and an `input`.
 * The older parity tests dispatched `input` alone, which is why they never
 * reached the cancelled `beforeinput` of MD-1.
 */
function type(editor: NEditor, id: string, typed: string): void {
  for (const char of typed) {
    const host = hostOf(editor, id);

    if (beforeInput(host, 'insertText', char).defaultPrevented) {
      continue;
    }

    const filler = host.lastChild?.nodeName === 'BR' ? host.lastChild : null;
    const node = document.createTextNode(char);

    host.insertBefore(node, filler);
    host.focus();
    getSelection()?.collapse(node, 1);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'insertText', data: char, bubbles: true }),
    );
  }
}

describe('KEYS-1: the end of a block that holds a formula is its end', () => {
  const three = (content: Block['content']) => [
    block({ id: 'a', content: text('Above') }),
    block({ id: 'g', content }),
    block({ id: 'z', content: text('Below') }),
  ];

  test('→ at the end of "ab⟨x^2+y⟩cd" goes to the next block', () => {
    const editor = mount(three([{ text: 'ab' }, m('x^2+y'), { text: 'cd' }]), {
      renderMath: loud,
    });

    expect(editor.focus('g', 5)).toBe(true);
    arrow(hostOf(editor, 'g'), 'ArrowRight');

    expect(editor.getSelectionState()).toMatchObject({ blockId: 'z', range: { start: 0, end: 0 } });
  });

  test('Shift+↓ from that caret selects the block and the next', () => {
    const editor = mount(three([{ text: 'ab' }, m('x^2+y'), { text: 'cd' }]), {
      renderMath: loud,
    });

    editor.focus('g', 5);
    expect(keydown(hostOf(editor, 'g'), 'ArrowDown', { shiftKey: true }).defaultPrevented).toBe(
      true,
    );
    expect(editor.getSelectedBlocks()).toEqual(['g', 'z']);
  });

  test('→ at the end of a cell that holds a formula goes to the next cell', () => {
    const editor = mount([
      block({
        id: 'tb',
        type: 'table',
        rows: [[[{ text: 'H' }, m('x^2+y'), { text: 'k' }], text('H2')]],
      }),
    ]);

    expect(editor.focusRange('tb', 3, 3, { row: 0, column: 0 })).toBe(true);
    arrow(editor.element.querySelector('[data-cell="0:0"]')!, 'ArrowRight');

    expect(editor.getSelectionState()).toMatchObject({
      blockId: 'tb',
      cell: { row: 0, column: 1 },
      range: { start: 0, end: 0 },
    });
  });

  test('a formula alone in a block is not an empty block: → from its start stays', () => {
    const editor = mount(three([m('c')]));

    // Mixed with nothing, the step is the editor's: one offset, not a crossing.
    editor.focus('g', 0);
    expect(arrow(hostOf(editor, 'g'), 'ArrowRight').defaultPrevented).toBe(true);
    expect(editor.getSelectionState()).toMatchObject({ blockId: 'g', range: { start: 1, end: 1 } });
  });
});

describe('KEYS-2: Delete before a formula takes the formula, whatever the target reaches', () => {
  // Firefox's target for a plain Delete before a formula that starts its
  // block: from the host's start to one character past the formula.
  function firefoxDelete(editor: NEditor, withKey: boolean): InputEvent {
    const host = hostOf(editor, 'g');
    const after = [...host.childNodes].find((node) => node.nodeType === 3)!;
    const reach = document.createRange();

    reach.setStart(host, 0);
    reach.setEnd(after, 1);

    if (withKey) {
      keydown(host, 'Delete');
    }

    const event = new InputEvent('beforeinput', {
      inputType: 'deleteContentForward',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, 'getTargetRanges', { value: () => [reach] });
    host.dispatchEvent(event);
    return event;
  }

  test('after a Delete keydown: "⟨c⟩yz" becomes "yz"', () => {
    const editor = mount([block({ id: 'g', content: [m('c'), { text: 'yz' }] })]);

    editor.focus('g', 0);
    expect(firefoxDelete(editor, true).defaultPrevented).toBe(true);
    expect(contentOf(editor, 'g')).toEqual([{ text: 'yz' }]);
  });

  test('"⟨c⟩⟨d⟩y" keeps its second formula', () => {
    const editor = mount([block({ id: 'g', content: [m('c'), m('d'), { text: 'y' }] })]);

    editor.focus('g', 0);
    expect(firefoxDelete(editor, true).defaultPrevented).toBe(true);
    expect(contentOf(editor, 'g')).toEqual([m('d'), { text: 'y' }]);
  });

  test('with no such keydown the same target is still the browser’s (an IME)', () => {
    const editor = mount([block({ id: 'g', content: [m('c'), { text: 'yz' }] })]);

    editor.focus('g', 0);
    expect(firefoxDelete(editor, false).defaultPrevented).toBe(false);

    // And a keydown answers for one input only: the next, alone, is not the key's.
    expect(firefoxDelete(editor, true).defaultPrevented).toBe(true);
    editor.setDocument({ blocks: [block({ id: 'g', content: [m('c'), { text: 'yz' }] })] });
    editor.focus('g', 0);
    expect(firefoxDelete(editor, false).defaultPrevented).toBe(false);
  });

  test('a key released without an input of its own answers for none', () => {
    const editor = mount([block({ id: 'g', content: [m('c'), { text: 'yz' }] })]);
    const host = hostOf(editor, 'g');

    editor.focus('g', 0);
    keydown(host, 'Delete');
    host.dispatchEvent(new KeyboardEvent('keyup', { key: 'Delete', bubbles: true }));
    expect(firefoxDelete(editor, false).defaultPrevented).toBe(false);
  });

  test('a Backspace keydown does not answer for a forward deletion', () => {
    const editor = mount([block({ id: 'g', content: [m('c'), { text: 'yz' }] })]);

    editor.focus('g', 0);
    keydown(hostOf(editor, 'g'), 'Backspace');
    expect(firefoxDelete(editor, false).defaultPrevented).toBe(false);
  });
});

describe('KEYS-3: a caret the browser left inside a formula is written back at its edge', () => {
  test('on the selectionchange that reports it, in the host that holds focus', () => {
    const editor = mount([block({ id: 'g', content: [m('x^2+y'), { text: 'yz' }] })]);
    const host = hostOf(editor, 'g');
    const formula = host.querySelector('[data-neditor-math]')!;
    const inside = document.createTreeWalker(formula, NodeFilter.SHOW_TEXT).nextNode()!;

    editor.focus('g', 2);
    getSelection()!.collapse(inside, 0);
    document.dispatchEvent(new Event('selectionchange'));

    const selection = getSelection()!;
    expect(formula.contains(selection.anchorNode)).toBe(false);
    expect(selection.anchorNode).toBe(host);
    expect(selection.anchorOffset).toBe(0);
    expect(editor.getSelectionState()).toMatchObject({ range: { start: 0, end: 0 } });
  });

  test('at the release of the click that put it there', () => {
    const editor = mount([block({ id: 'g', content: [m('x^2+y'), { text: 'yz' }] })]);
    const host = hostOf(editor, 'g');
    const formula = host.querySelector('[data-neditor-math]')!;
    const inside = document.createTreeWalker(formula, NodeFilter.SHOW_TEXT).nextNode()!;

    editor.focus('g', 2);
    host.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    getSelection()!.collapse(inside, 0);
    document.dispatchEvent(new Event('selectionchange'));
    // Not under the held press: the browser's own drag selection is live.
    expect(getSelection()!.anchorNode).toBe(inside);

    host.dispatchEvent(new Event('pointerup', { bubbles: true }));
    expect(getSelection()!.anchorNode).toBe(host);
    expect(getSelection()!.anchorOffset).toBe(0);
  });

  test('never into a host that does not hold focus, and never in a read-only view', () => {
    const editor = mount([
      block({ id: 'g', content: [m('x^2+y'), { text: 'yz' }] }),
      block({ id: 'z', content: text('Below') }),
    ]);
    const formula = hostOf(editor, 'g').querySelector('[data-neditor-math]')!;
    const inside = document.createTreeWalker(formula, NodeFilter.SHOW_TEXT).nextNode()!;

    editor.focus('z', 0);
    getSelection()!.collapse(inside, 0);
    document.dispatchEvent(new Event('selectionchange'));
    expect(getSelection()!.anchorNode).toBe(inside);

    editor.focus('g', 2);
    editor.setEditable(false);
    getSelection()!.collapse(inside, 0);
    document.dispatchEvent(new Event('selectionchange'));
    expect(getSelection()!.anchorNode).toBe(inside);
  });
});

describe('KEYS-4: ←/→ beside a formula step over it, one offset, placed by the editor', () => {
  const doc = (content: Block['content']) => [
    block({ id: 'a', content: text('Above') }),
    block({ id: 'g', content }),
    block({ id: 'z', content: text('Below') }),
  ];
  const range = (editor: NEditor) => editor.getSelectionState()?.range;

  test('← from after a formula that starts its block reaches offset 0, then the block above', () => {
    const editor = mount(doc([m('c'), { text: 'yz' }]));
    const host = hostOf(editor, 'g');

    editor.focus('g', 1);
    expect(arrow(host, 'ArrowLeft').defaultPrevented).toBe(true);
    expect(range(editor)).toMatchObject({ start: 0, end: 0 });

    // No formula before the caret now: the key is the browser's, and the
    // move that goes nowhere crosses.
    expect(arrow(host, 'ArrowLeft').defaultPrevented).toBe(false);
    expect(editor.getSelectionState()).toMatchObject({ blockId: 'a', range: { start: 5 } });
  });

  test('← after a lone formula goes back over it, not forward into the next block', () => {
    const editor = mount(doc([m('c')]));

    editor.focus('g', 1);
    arrow(hostOf(editor, 'g'), 'ArrowLeft');
    expect(editor.getSelectionState()).toMatchObject({ blockId: 'g', range: { start: 0, end: 0 } });
  });

  test('two formulas side by side are two steps, either way', () => {
    const editor = mount(doc([{ text: 'a' }, m('c'), m('d'), { text: 'b' }]));
    const host = hostOf(editor, 'g');

    editor.focus('g', 1);
    arrow(host, 'ArrowRight');
    expect(range(editor)).toMatchObject({ start: 2, end: 2 });
    arrow(host, 'ArrowRight');
    expect(range(editor)).toMatchObject({ start: 3, end: 3 });
    arrow(host, 'ArrowLeft');
    expect(range(editor)).toMatchObject({ start: 2, end: 2 });
  });

  test('Shift+← selects the formula, backward, and Shift+→ gives it back', () => {
    const editor = mount(doc([m('c'), { text: 'yz' }]));
    const host = hostOf(editor, 'g');

    editor.focus('g', 1);
    expect(arrow(host, 'ArrowLeft', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(range(editor)).toMatchObject({ start: 0, end: 1 });
    // Backward: the anchor stays where the caret was.
    expect(getSelectionEnds(host)).toEqual({ anchor: 1, focus: 0 });

    expect(arrow(host, 'ArrowRight', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(range(editor)).toMatchObject({ start: 1, end: 1 });
  });

  test('a range is the browser’s to collapse, and so is a modified arrow', () => {
    const editor = mount(doc([{ text: 'ab' }, m('c'), { text: 'yz' }]));
    const host = hostOf(editor, 'g');

    editor.focusRange('g', 1, 2);
    expect(arrow(host, 'ArrowRight').defaultPrevented).toBe(false);

    editor.focus('g', 2);
    expect(arrow(host, 'ArrowRight', { altKey: true }).defaultPrevented).toBe(false);
    expect(arrow(host, 'ArrowRight', { ctrlKey: true, metaKey: true }).defaultPrevented).toBe(
      false,
    );
  });

  test('in a right-to-left host ← is the key that goes forward', () => {
    const host = document.createElement('div');
    host.dir = 'rtl';
    host.style.direction = 'rtl';
    document.body.append(host);
    const editor = createEditor({
      element: host,
      doc: { blocks: [block({ id: 'g', content: [{ text: 'אב' }, m('c'), { text: 'גד' }] })] },
    });
    editors.push(editor);

    editor.focus('g', 2);
    expect(arrow(hostOf(editor, 'g'), 'ArrowLeft').defaultPrevented).toBe(true);
    expect(range(editor)).toMatchObject({ start: 3, end: 3 });
    expect(arrow(hostOf(editor, 'g'), 'ArrowRight').defaultPrevented).toBe(true);
    expect(range(editor)).toMatchObject({ start: 2, end: 2 });
  });

  // Where a host holds text of the other direction the engines disagree
  // about every arrow (measured: Chromium by the block's direction, Firefox
  // and WebKit by where the text is drawn), so the key stays the browser's.
  test('in mixed-direction text the key is left to the browser', () => {
    const editor = mount(doc([{ text: 'אב' }, m('c'), { text: 'cd' }]));

    editor.focus('g', 2);
    expect(arrow(hostOf(editor, 'g'), 'ArrowRight').defaultPrevented).toBe(false);
    editor.focus('g', 3);
    expect(arrow(hostOf(editor, 'g'), 'ArrowLeft').defaultPrevented).toBe(false);
  });
});

describe('MD-1: the character typed straight after an inline rule fired runs the rules too', () => {
  test.each(['k ***bold italic***', 'k *`c`*', 'k _**x**_', 'k *$x$*', 'k *a **b***'])(
    'typed %s is what the same line pastes as',
    (source) => {
      const editor = mount([block({ id: 'p' })]);

      editor.focus('p', 0);
      type(editor, 'p', source);

      expect(contentOf(editor, 'p')).toEqual(parseInlineMarkdown(source));
    },
  );

  test('Mod+B and then "/" in an empty paragraph opens the slash menu', () => {
    const editor = mount([block({ id: 'p' })]);

    editor.focus('p', 0);
    editor.toggleMark('bold');
    type(editor, 'p', '/');

    expect(contentOf(editor, 'p')).toEqual([{ text: '/', marks: ['bold'] }]);
    const menu = document.querySelector<HTMLElement>('.neditor-slash-menu');
    expect(menu).not.toBeNull();
    expect(menu!.hidden).toBe(false);
  });
});

describe('MD-6: a line break typed straight after an inline rule takes the armed marks', () => {
  test('"_x_" then Shift+Enter leaves the break plain, as the pasted line does', () => {
    const editor = mount([block({ id: 'p' })]);

    editor.focus('p', 0);
    type(editor, 'p', '_x_');
    expect(keydown(hostOf(editor, 'p'), 'Enter', { shiftKey: true }).defaultPrevented).toBe(true);

    expect(contentOf(editor, 'p')).toEqual([{ text: 'x', marks: ['italic'] }, { text: '\n' }]);
  });

  test('and Enter in a table cell the same', () => {
    const editor = mount([block({ id: 't', type: 'table', rows: [[[], []]] })]);
    const cell = (): HTMLElement => editor.element.querySelector('[data-cell="0:0"]')!;

    editor.focusRange('t', 0, 0, { row: 0, column: 0 });

    for (const char of '_x_') {
      const host = cell();

      if (!beforeInput(host, 'insertText', char).defaultPrevented) {
        const node = document.createTextNode(char);
        host.insertBefore(node, host.lastChild?.nodeName === 'BR' ? host.lastChild : null);
        getSelection()?.collapse(node, 1);
        host.dispatchEvent(
          new InputEvent('input', { inputType: 'insertText', data: char, bubbles: true }),
        );
      }
    }

    keydown(cell(), 'Enter');
    expect(editor.getDocument().blocks[0]?.rows?.[0]?.[0]).toEqual([
      { text: 'x', marks: ['italic'] },
      { text: '\n' },
    ]);
  });

  test('away from an armed caret the break still continues the text it is typed in', () => {
    const editor = mount([block({ id: 'p', content: [{ text: 'xy', marks: ['italic'] }] })]);

    editor.focus('p', 1);
    keydown(hostOf(editor, 'p'), 'Enter', { shiftKey: true });
    expect(contentOf(editor, 'p')).toEqual([{ text: 'x\ny', marks: ['italic'] }]);
  });
});

describe('KEYS-8: a read-only Backspace on the root with blocks selected goes nowhere', () => {
  test('it is cancelled where it is aimed at the root, and only there', () => {
    const editor = mount([block({ id: 'a', content: text('Alpha') })], { editable: false });

    editor.selectBlocks(['a']);
    expect(editor.getSelectedBlocks()).toEqual(['a']);
    expect(keydown(editor.element, 'Backspace').defaultPrevented).toBe(true);
    // Nothing was deleted, and the selection stands.
    expect(editor.getDocument().blocks).toHaveLength(1);
    expect(editor.getSelectedBlocks()).toEqual(['a']);

    // A Backspace on the page is the page's.
    expect(keydown(document.body, 'Backspace').defaultPrevented).toBe(false);
    // And any other key on the root is the browser's.
    expect(keydown(editor.element, 'Delete').defaultPrevented).toBe(false);
  });
});

describe('KEYS-9: destroy leaves no empty style attribute it did not find', () => {
  // Firefox draws its find-as-you-type outline as an inline style on the
  // focused root and takes the declarations away again, leaving `style=""`.
  // No engine here does that, so the attribute is put there as Firefox
  // leaves it and the artifact is pinned: the mount's attributes after
  // `destroy()`.
  test('an empty style the mount did not come with is removed', () => {
    const editor = mount([block({ id: 'a', content: text('Alpha') })]);
    const element = editor.element;

    element.setAttribute('style', '');
    editor.destroy();
    expect(element.hasAttribute('style')).toBe(false);
  });

  test('a host’s own inline style stays, and so does an empty one it came with', () => {
    const own = document.createElement('div');
    own.setAttribute('style', '');
    document.body.append(own);
    const first = createEditor({ element: own, doc: { blocks: [] } });
    first.destroy();
    expect(own.getAttribute('style')).toBe('');

    const editor = mount([block({ id: 'a', content: text('Alpha') })]);
    const element = editor.element;
    element.style.color = 'red';
    editor.destroy();
    expect(element.getAttribute('style')).toContain('red');
  });
});

describe('KEYS-7: redo after a formula was taken back lands where the edit left the caret', () => {
  /** `type`, with the microtask each keystroke settles its history entry in. */
  async function typeSettled(editor: NEditor, id: string, typed: string): Promise<void> {
    for (const char of typed) {
      type(editor, id, char);
      await Promise.resolve();
    }
  }

  test('"x $a$5", undo, redo: the caret is after the 5', async () => {
    const editor = mount([block({ id: 'p' })]);

    editor.focus('p', 0);
    await typeSettled(editor, 'p', 'x $a$');
    expect(contentOf(editor, 'p')).toEqual([{ text: 'x ' }, m('a')]);

    await typeSettled(editor, 'p', '5');
    expect(contentOf(editor, 'p')).toEqual([{ text: 'x $a$5' }]);
    expect(editor.getSelectionState()?.range).toMatchObject({ start: 6, end: 6 });

    // One step back, to before the typing: the formula was never a step.
    editor.undo();
    expect(contentOf(editor, 'p')).toEqual([]);
    expect(editor.canUndo).toBe(false);

    editor.redo();
    expect(contentOf(editor, 'p')).toEqual([{ text: 'x $a$5' }]);
    expect(editor.getSelectionState()?.range).toMatchObject({ start: 6, end: 6 });
  });
});

describe('MODEL-6: setCalloutIcon applies the one icon rule the model has', () => {
  const callout = () =>
    mount([block({ id: 'c', type: 'callout', icon: '💡', content: text('Note') })]);
  const iconOf = (editor: NEditor) => editor.getDocument().blocks[0]?.icon;

  test('a control character is no icon: the callout keeps the one it has', () => {
    const editor = callout();

    editor.setCalloutIcon('c', '\u0000');
    expect(iconOf(editor)).toBe('💡');
    // Nothing was written, so nothing was recorded.
    expect(editor.canUndo).toBe(false);

    editor.setCalloutIcon('c', '  \n ');
    expect(iconOf(editor)).toBe('💡');
  });

  test('what is written is what a reload keeps', () => {
    const editor = callout();

    for (const [given, kept] of [
      ['\u0000🔥', '🔥'],
      ['\u0007A', 'A'],
      [' ⚠️ ', '⚠️'],
      ['B\nC', 'B'],
    ] as const) {
      editor.setCalloutIcon('c', given);
      expect(iconOf(editor)).toBe(kept);
      expect(normalizeDocument(editor.getDocument()).blocks[0]?.icon).toBe(kept);
    }
  });
});

describe('the icon picker offers what setCalloutIcon keeps', () => {
  test('a control character in front of the icon typed in the field is not the icon', () => {
    const editor = mount([block({ id: 'c', type: 'callout', icon: '💡', content: text('Note') })]);

    editor.element
      .querySelector<HTMLElement>('.neditor-block__icon')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const input = document.querySelector<HTMLInputElement>('.neditor-icon-picker__input')!;

    // Cut to its first grapheme before the rule ran, the field offered the
    // control character, which the rule then refused: nothing was set.
    input.value = '\u0000🔥';
    keydown(input, 'Enter');

    expect(editor.getDocument().blocks[0]?.icon).toBe('🔥');
  });
});

describe('V2E-1: the placeholder <br> a deletion leaves before a formula is not a line break', () => {
  // What Chromium and WebKit do with a renderer's formula; happy-dom edits
  // nothing, so the DOM is left as they leave it and the `input` dispatched.
  function deleted(editor: NEditor, remains: string | null): HTMLElement {
    const host = hostOf(editor, 'g');
    const formula = host.querySelector('[data-neditor-math]')!;
    const first = host.firstChild as Text;

    if (remains === null) {
      first.remove();
    } else {
      first.data = remains;
    }

    formula.before(document.createElement('br'));
    getSelection()!.collapse(host, [...host.childNodes].indexOf(formula) - 1);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true }),
    );
    return host;
  }

  test('"ab⏎Z⟨x⟩cd" less its "Z": one break and one change', () => {
    const editor = mount([
      block({ id: 'g', content: [{ text: 'ab\nZ' }, m('x'), { text: 'cd' }] }),
    ]);
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    editor.focus('g', 4);
    const host = deleted(editor, 'ab\n');

    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab\n' }, m('x'), { text: 'cd' }]);
    expect(changes).toHaveLength(1);
    expect(host.querySelectorAll('br')).toHaveLength(0);
    // Nothing else of the host is touched: no separator is drawn there.
    expect(host.querySelectorAll('img')).toHaveLength(0);
  });

  test('typing behind a formula that ends its block leaves the separator and filler the renderer drew', () => {
    const editor = mount([block({ id: 'g', content: [{ text: 'ab' }, m('x')] })]);
    const host = hostOf(editor, 'g');
    const drawn = () => [...host.childNodes].map((node) => node.nodeName);

    expect(drawn()).toEqual(['#text', 'SPAN', 'IMG', 'BR']);
    editor.focus('g', 3);

    // A letter typed after the formula, as the browser writes it, and then
    // its Backspace: the editor rewrites nothing of the host on either.
    const typed = document.createTextNode('Z');
    host.querySelector('img')!.after(typed);
    getSelection()!.collapse(typed, 1);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'insertText', data: 'Z', bubbles: true }),
    );
    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab' }, m('x'), { text: 'Z' }]);
    expect(drawn()).toEqual(['#text', 'SPAN', 'IMG', '#text', 'BR']);

    typed.remove();
    getSelection()!.collapse(host, 3);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true }),
    );
    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab' }, m('x')]);
    expect(drawn()).toEqual(['#text', 'SPAN', 'IMG', 'BR']);
  });

  test('"Z⟨c⟩yz" less its "Z", at the start of a block and of a table cell', () => {
    const editor = mount([block({ id: 'g', content: [{ text: 'Z' }, m('c'), { text: 'yz' }] })]);

    editor.focus('g', 1);
    deleted(editor, null);
    expect(contentOf(editor, 'g')).toEqual([m('c'), { text: 'yz' }]);

    const table = mount([
      block({ id: 't', type: 'table', rows: [[[{ text: 'Z' }, m('c'), { text: 'yz' }], []]] }),
    ]);
    const cell = table.element.querySelector<HTMLElement>('[data-cell="0:0"]')!;

    table.focusRange('t', 1, 1, { row: 0, column: 0 });
    cell.firstChild!.remove();
    cell.querySelector('[data-neditor-math]')!.before(document.createElement('br'));
    getSelection()!.collapse(cell, 0);
    cell.dispatchEvent(
      new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true }),
    );
    expect(table.getDocument().blocks[0]?.rows?.[0]?.[0]).toEqual([m('c'), { text: 'yz' }]);
  });
});

describe('V2E-2, V3E-2: the letter after a line break has the marks the caret had before it', () => {
  const typedAfterBreak = (editor: NEditor, host: () => HTMLElement, key: KeyboardEventInit) => {
    keydown(host(), 'Enter', key);
    // The editor's, not the browser's guess: Chromium and WebKit typed it
    // plain after a bold break, Firefox bold.
    expect(beforeInput(host(), 'insertText', 'y').defaultPrevented).toBe(true);
  };

  test('Mod+B, Shift+Enter, a letter: a plain break and a bold letter', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);

    editor.focus('p', 2);
    editor.toggleMark('bold');
    typedAfterBreak(editor, () => hostOf(editor, 'p'), { shiftKey: true });
    expect(contentOf(editor, 'p')).toEqual([{ text: 'ab\n' }, { text: 'y', marks: ['bold'] }]);
  });

  test('at the end of bold text the break and the letter are bold; in plain text, plain', () => {
    const editor = mount([
      block({
        id: 'p',
        content: [{ text: 'ab' }, { text: 'cd', marks: ['bold'] }, { text: 'ef' }],
      }),
    ]);

    editor.focus('p', 4);
    typedAfterBreak(editor, () => hostOf(editor, 'p'), { shiftKey: true });
    expect(contentOf(editor, 'p')).toEqual([
      { text: 'ab' },
      { text: 'cd\ny', marks: ['bold'] },
      { text: 'ef' },
    ]);

    // In front of the bold text: what the caret had was plain.
    editor.focus('p', 2);
    typedAfterBreak(editor, () => hostOf(editor, 'p'), { shiftKey: true });
    expect(contentOf(editor, 'p')).toEqual([
      { text: 'ab\ny' },
      { text: 'cd\ny', marks: ['bold'] },
      { text: 'ef' },
    ]);
  });

  test('a mark the armed set turned off is off the break too; one only armed never marks it', () => {
    const editor = mount([block({ id: 'p', content: [{ text: 'ab', marks: ['bold'] }] })]);

    // Bold text, with bold toggled off and italic on at its end.
    editor.focus('p', 2);
    editor.toggleMark('bold');
    editor.toggleMark('italic');
    typedAfterBreak(editor, () => hostOf(editor, 'p'), { shiftKey: true });
    expect(contentOf(editor, 'p')).toEqual([
      { text: 'ab', marks: ['bold'] },
      { text: '\n' },
      { text: 'y', marks: ['italic'] },
    ]);
  });

  test('Mod+B, Shift+Enter and nothing typed: no bold break is left in the Markdown', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);

    editor.focus('p', 2);
    editor.toggleMark('bold');
    keydown(hostOf(editor, 'p'), 'Enter', { shiftKey: true });
    expect(contentOf(editor, 'p')).toEqual([{ text: 'ab\n' }]);
    expect(editor.getMarkdown()).not.toContain('strong');
  });

  test('Enter in a table cell the same', () => {
    const editor = mount([block({ id: 't', type: 'table', rows: [[text('ab'), []]] })]);
    const cell = (): HTMLElement => editor.element.querySelector('[data-cell="0:0"]')!;

    editor.focusRange('t', 2, 2, { row: 0, column: 0 });
    editor.toggleMark('bold');
    typedAfterBreak(editor, cell, {});
    expect(editor.getDocument().blocks[0]?.rows?.[0]?.[0]).toEqual([
      { text: 'ab\n' },
      { text: 'y', marks: ['bold'] },
    ]);
  });

  test('a caret that moved ends them, as it ends any armed marks', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);
    const host = hostOf(editor, 'p');

    editor.focus('p', 2);
    editor.toggleMark('bold');
    keydown(host, 'Enter', { shiftKey: true });

    editor.focus('p', 0);
    document.dispatchEvent(new Event('selectionchange'));
    editor.focus('p', 3);
    document.dispatchEvent(new Event('selectionchange'));
    expect(beforeInput(hostOf(editor, 'p'), 'insertText', 'y').defaultPrevented).toBe(false);
  });
});

describe('Delete where the browser\u2019s own deletion would take nothing', () => {
  const doc = () => [
    block({
      id: 'g',
      content: [{ text: 'ab\n' }, { text: 'Zq', marks: ['bold'] }, { text: 'cd' }],
    }),
  ];

  // Firefox's target for Delete at the end of a text node that ends in a
  // line break, in front of a formatted run: from the caret to the start of
  // the next text node, which holds no character.
  function firefoxDelete(editor: NEditor, withKey = true, empty = true): InputEvent {
    const host = hostOf(editor, 'g');
    const first = host.firstChild as Text;
    const next = host.querySelector('strong')!.firstChild as Text;
    const reach = document.createRange();

    reach.setStart(first, first.length);
    reach.setEnd(next, empty ? 0 : 1);

    if (withKey) {
      keydown(host, 'Delete');
    }

    const event = new InputEvent('beforeinput', {
      inputType: 'deleteContentForward',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, 'getTargetRanges', { value: () => [reach] });
    host.dispatchEvent(event);
    return event;
  }

  test('the character after the caret goes, with one change and one undo step', () => {
    const editor = mount(doc());
    const changes: unknown[] = [];
    editor.on('change', (changed) => changes.push(changed));

    editor.focus('g', 3);
    expect(firefoxDelete(editor).defaultPrevented).toBe(true);
    expect(contentOf(editor, 'g')).toEqual([
      { text: 'ab\n' },
      { text: 'q', marks: ['bold'] },
      { text: 'cd' },
    ]);
    expect(editor.getSelectionState()?.range).toMatchObject({ start: 3, end: 3 });
    expect(changes).toHaveLength(1);

    editor.undo();
    expect(contentOf(editor, 'g')).toEqual(doc()[0]!.content);
    expect(editor.canUndo).toBe(false);
  });

  test('a whole character, not half of one', () => {
    const editor = mount([
      block({ id: 'g', content: [{ text: 'ab\n' }, { text: '👍🏽q', marks: ['bold'] }] }),
    ]);

    editor.focus('g', 3);
    firefoxDelete(editor);
    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab\n' }, { text: 'q', marks: ['bold'] }]);
  });

  test('a target that holds a character is the browser\u2019s, and so is input no Delete key asked for', () => {
    const editor = mount(doc());

    editor.focus('g', 3);
    expect(firefoxDelete(editor, true, false).defaultPrevented).toBe(false);
    expect(firefoxDelete(editor, false).defaultPrevented).toBe(false);

    // With no target range to read (happy-dom's own event), nothing is assumed.
    keydown(hostOf(editor, 'g'), 'Delete');
    expect(beforeInput(hostOf(editor, 'g'), 'deleteContentForward').defaultPrevented).toBe(false);
  });
});

describe('an input that left the text as it was reports no change', () => {
  test('no change event, no history entry', () => {
    const editor = mount([block({ id: 'g', content: text('abcd') })]);
    const changes: unknown[] = [];
    editor.on('change', (changed) => changes.push(changed));

    editor.focus('g', 2);
    hostOf(editor, 'g').dispatchEvent(
      new InputEvent('input', { inputType: 'deleteContentForward', bubbles: true }),
    );
    expect(changes).toHaveLength(0);
    expect(editor.canUndo).toBe(false);

    // One that did change it still reports once.
    type(editor, 'g', 'x');
    expect(changes).toHaveLength(1);
  });
});

describe('V2E-3: the end of a composition drops the placeholder too', () => {
  // happy-dom has no IME: the composition's events are dispatched and its
  // result written into the host as the browser leaves it. `#handleInput`
  // stands down for the whole composition, so only `compositionend` can ask.
  test('a candidate that took the only text on a line before a formula leaves no break behind', () => {
    const editor = mount([
      block({ id: 'g', content: [{ text: 'ab\nZ' }, m('x'), { text: 'cd' }] }),
    ]);
    const host = hostOf(editor, 'g');
    const first = host.firstChild as Text;

    editor.focusRange('g', 3, 4);
    host.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    first.data = 'ab\n';
    host.querySelector('[data-neditor-math]')!.before(document.createElement('br'));
    getSelection()!.collapse(first, 3);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'deleteCompositionText', bubbles: true }),
    );
    // Not while it is live: the nodes are the IME's.
    expect(host.querySelectorAll('br')).toHaveLength(1);
    host.dispatchEvent(new CompositionEvent('compositionend', { data: '', bubbles: true }));

    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab\n' }, m('x'), { text: 'cd' }]);
    expect(host.querySelectorAll('br')).toHaveLength(0);
  });
});

describe('V4E-1: a letter or a rule the editor writes while the reader types reveals no host', () => {
  // happy-dom lays nothing out and scrolls nothing, so the scroll itself is
  // `typing.spec.ts` T21. What is pinned here is its cause: the host asked
  // to come into view (`scrollIntoView`), which lines one of its edges up
  // with the window's, for a letter typed where the caret already is.
  function revealed(host: HTMLElement): { count: number } {
    const calls = { count: 0 };

    host.scrollIntoView = () => {
      calls.count += 1;
    };
    return calls;
  }

  test('the first letter after a line break', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);
    const host = hostOf(editor, 'p');

    editor.focus('p', 2);
    keydown(host, 'Enter', { shiftKey: true });
    const calls = revealed(host);

    expect(beforeInput(host, 'insertText', 'x').defaultPrevented).toBe(true);
    expect(contentOf(editor, 'p')).toEqual([{ text: 'ab\nx' }]);
    expect(editor.getSelectionState()?.range).toMatchObject({ start: 4, end: 4 });
    expect(calls.count).toBe(0);
  });

  test('a letter typed over a selection, then an inline rule and a formula rule', () => {
    const editor = mount([block({ id: 'p', content: text('abcd') })]);
    const host = hostOf(editor, 'p');

    editor.focusRange('p', 1, 3);
    const calls = revealed(host);

    expect(beforeInput(host, 'insertText', 'x').defaultPrevented).toBe(true);
    expect(contentOf(editor, 'p')).toEqual([{ text: 'axd' }]);
    expect(editor.getSelectionState()?.range).toMatchObject({ start: 2, end: 2 });
    expect(calls.count).toBe(0);

    editor.focus('p', 3);
    calls.count = 0;
    type(editor, 'p', ' **b** $x$ ');
    expect(contentOf(editor, 'p')).toContainEqual({ text: 'b', marks: ['bold'] });
    expect(contentOf(editor, 'p')).toContainEqual(m('x'));
    expect(calls.count).toBe(0);
  });

  test('placing a caret through the API reveals its host, as it always did', () => {
    const editor = mount([block({ id: 'p', content: text('abcd') })]);
    const calls = revealed(hostOf(editor, 'p'));

    editor.focusRange('p', 1, 3);
    expect(calls.count).toBe(1);
  });
});

describe('V4E-3: a deletion at a line break a formula directly follows takes the break alone', () => {
  const line = () => [block({ id: 'g', content: [{ text: 'plain\n' }, m('y'), { text: 'zz' }] })];
  const joined = [{ text: 'plain' }, m('y'), { text: 'zz' }];

  function press(editor: NEditor, key: 'Delete' | 'Backspace', inputType: string): InputEvent {
    const host = hostOf(editor, 'g');

    keydown(host, key);
    return beforeInput(host, inputType);
  }

  test('Delete in front of the break, and its word deletion', () => {
    for (const inputType of ['deleteContentForward', 'deleteWordForward']) {
      const editor = mount(line());

      editor.focus('g', 5);
      expect(press(editor, 'Delete', inputType).defaultPrevented).toBe(true);
      expect(contentOf(editor, 'g')).toEqual(joined);
      expect(editor.getSelectionState()?.range).toMatchObject({ start: 5, end: 5 });
      editor.undo();
      expect(contentOf(editor, 'g')).toEqual(line()[0]!.content);
      editor.destroy();
    }
  });

  test('Backspace from between the break and the formula, and its word deletion', () => {
    for (const inputType of ['deleteContentBackward', 'deleteWordBackward']) {
      const editor = mount(line());

      editor.focus('g', 6);
      expect(press(editor, 'Backspace', inputType).defaultPrevented).toBe(true);
      expect(contentOf(editor, 'g')).toEqual(joined);
      expect(editor.getSelectionState()?.range).toMatchObject({ start: 5, end: 5 });
      editor.destroy();
    }
  });

  test('a break no formula follows, and a deletion no key asked for, are the browser\u2019s', () => {
    const plain = mount([block({ id: 'g', content: text('plain\nyzz') })]);

    plain.focus('g', 5);
    expect(press(plain, 'Delete', 'deleteContentForward').defaultPrevented).toBe(false);
    plain.focus('g', 6);
    expect(press(plain, 'Backspace', 'deleteContentBackward').defaultPrevented).toBe(false);

    const editor = mount(line());

    editor.focus('g', 5);
    expect(beforeInput(hostOf(editor, 'g'), 'deleteContentForward').defaultPrevented).toBe(false);
    // One character further from the break, it is the browser's again.
    editor.focus('g', 4);
    expect(press(editor, 'Delete', 'deleteContentForward').defaultPrevented).toBe(false);
  });
});

describe('V4E-P3a: a line break typed over a selected line break is no edit', () => {
  test.each([
    ['paragraph', { shiftKey: true }],
    ['code', {}],
  ] as const)('in a %s: no change, no undo step, the caret after the break', (type, init) => {
    const editor = mount([block({ id: 'p', type, content: text('ab\ncd') })]);
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    editor.focusRange('p', 2, 3);
    expect(keydown(hostOf(editor, 'p'), 'Enter', init).defaultPrevented).toBe(true);

    expect(contentOf(editor, 'p')).toEqual([{ text: 'ab\ncd' }]);
    expect(changes).toHaveLength(0);
    expect(editor.canUndo).toBe(false);
    expect(editor.getSelectionState()?.range).toMatchObject({ start: 3, end: 3 });
  });

  test('a break typed over anything else is still one edit', () => {
    const editor = mount([block({ id: 'p', content: text('ab\ncd') })]);
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    editor.focusRange('p', 1, 2);
    keydown(hostOf(editor, 'p'), 'Enter', { shiftKey: true });
    expect(contentOf(editor, 'p')).toEqual([{ text: 'a\n\ncd' }]);
    expect(changes).toHaveLength(1);
    expect(editor.canUndo).toBe(true);
  });
});

describe('V4E-P3b: Backspace at a separator text was typed in front of deletes that text', () => {
  // The host as typing behind a trailing formula leaves it: the letters
  // between the formula and the separator the renderer drew after it.
  function typedBehind(): { editor: NEditor; host: HTMLElement; separator: Element } {
    const editor = mount([block({ id: 'g', content: [{ text: 'ab' }, m('x')] })]);
    const host = hostOf(editor, 'g');
    const separator = host.querySelector('img.neditor-math__separator')!;
    const typed = document.createTextNode('Zq');

    editor.focus('g', 3);
    separator.before(typed);
    getSelection()!.collapse(typed, 2);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'insertText', data: 'q', bubbles: true }),
    );
    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab' }, m('x'), { text: 'Zq' }]);
    return { editor, host, separator };
  }

  test('with the caret after it, where End and a click past the line leave it', () => {
    const { editor, host, separator } = typedBehind();
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    getSelection()!.collapse(host, [...host.childNodes].indexOf(separator) + 1);
    keydown(host, 'Backspace');
    expect(beforeInput(host, 'deleteContentBackward').defaultPrevented).toBe(true);

    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab' }, m('x'), { text: 'Z' }]);
    expect(editor.getSelectionState()?.range).toMatchObject({ start: 4, end: 4 });
    expect(changes).toHaveLength(1);
    editor.undo();
    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab' }, m('x'), { text: 'Zq' }]);
  });

  test('in front of one with text after it, Delete takes the character after', () => {
    const { editor, host, separator } = typedBehind();
    const after = document.createTextNode('W');

    separator.after(after);
    getSelection()!.collapse(after, 1);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'insertText', data: 'W', bubbles: true }),
    );
    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab' }, m('x'), { text: 'ZqW' }]);

    getSelection()!.collapse(host, [...host.childNodes].indexOf(separator));
    keydown(host, 'Delete');
    expect(beforeInput(host, 'deleteContentForward').defaultPrevented).toBe(true);
    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab' }, m('x'), { text: 'Zq' }]);
  });

  test('with the caret between a formula and its separator, Delete takes the letter typed after it', () => {
    const editor = mount([block({ id: 'g', content: [{ text: 'ab' }, m('x')] })]);
    const host = hostOf(editor, 'g');
    const separator = host.querySelector('img.neditor-math__separator')!;
    const after = document.createTextNode('W');

    // After End the caret is behind the separator, and so is what is typed.
    editor.focus('g', 3);
    separator.after(after);
    getSelection()!.collapse(after, 1);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'insertText', data: 'W', bubbles: true }),
    );

    getSelection()!.collapse(host, [...host.childNodes].indexOf(separator));
    keydown(host, 'Delete');
    expect(beforeInput(host, 'deleteContentForward').defaultPrevented).toBe(true);
    expect(contentOf(editor, 'g')).toEqual([{ text: 'ab' }, m('x')]);
  });

  test('a caret inside the typed text is the browser\u2019s; behind a formula and its separator, the formula goes', () => {
    const { host } = typedBehind();

    getSelection()!.collapse(host.querySelector('img')!.previousSibling!, 1);
    keydown(host, 'Backspace');
    expect(beforeInput(host, 'deleteContentBackward').defaultPrevented).toBe(false);

    // As drawn, the separator follows its formula: that Backspace is the
    // formula's (`#deleteFormula`), whole, and never the letter before it.
    const fresh = mount([block({ id: 'g', content: [{ text: 'ab' }, m('x')] })]);
    const freshHost = hostOf(fresh, 'g');
    const drawn = freshHost.querySelector('img.neditor-math__separator')!;

    fresh.focus('g', 3);
    getSelection()!.collapse(freshHost, [...freshHost.childNodes].indexOf(drawn) + 1);
    keydown(freshHost, 'Backspace');
    expect(beforeInput(freshHost, 'deleteContentBackward').defaultPrevented).toBe(true);
    expect(contentOf(fresh, 'g')).toEqual([{ text: 'ab' }]);
  });
});

/**
 * Runs `step` with its `selectionchange` queued, as every browser queues it:
 * one event, after the step, for the selection the step left. happy-dom
 * fires one inside each selection write instead, for a selection half made,
 * which ends armed marks no browser ends.
 */
function queued(step: () => void): void {
  const hold = (event: Event): void => event.stopImmediatePropagation();

  window.addEventListener('selectionchange', hold, true);

  try {
    step();
  } finally {
    window.removeEventListener('selectionchange', hold, true);
  }

  document.dispatchEvent(new Event('selectionchange'));
}

describe('armed marks are never written into a block that became literal text', () => {
  const bold = (): Block[] => [block({ id: 'p', content: [{ text: 'bold', marks: ['bold'] }] })];

  for (const literal of ['code', 'math'] as const) {
    test(`bold text, Shift+Enter, setBlockType to ${literal}, letters: plain`, () => {
      const editor = mount(bold());

      editor.focus('p', 4);
      keydown(hostOf(editor, 'p'), 'Enter', { shiftKey: true });
      queued(() => editor.setBlockType('p', literal));
      // Nothing is armed in literal text, for a host's Bold button to light.
      expect(editor.getSelectionState()?.marks).toEqual([]);
      type(editor, 'p', 'xy');

      expect(editor.getDocument().blocks[0]).toMatchObject({
        type: literal,
        content: [{ text: 'bold\nxy' }],
      });
    });
  }

  test('Mod+B, then setBlockType to code, a letter: plain', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);

    editor.focus('p', 2);
    editor.toggleMark('bold');
    queued(() => editor.setBlockType('p', 'code'));
    type(editor, 'p', 'x');
    expect(contentOf(editor, 'p')).toEqual([{ text: 'abx' }]);
  });

  test('Mod+B, Shift+Enter, a peer’s setDocument that makes the block code, a letter: plain', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);

    editor.focus('p', 2);
    editor.toggleMark('bold');
    keydown(hostOf(editor, 'p'), 'Enter', { shiftKey: true });
    // The text is the same, so the armed marks outlive the update.
    queued(() =>
      editor.setDocument({
        blocks: editor.getDocument().blocks.map((peer) => ({ ...peer, type: 'code' as const })),
      }),
    );
    type(editor, 'p', 'x');
    expect(contentOf(editor, 'p')).toEqual([{ text: 'ab\nx' }]);
  });

  test('a word composed after Mod+B in a block made code while it was composed: plain', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);

    editor.focus('p', 2);
    editor.toggleMark('bold');
    hostOf(editor, 'p').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    editor.setBlockType('p', 'code');

    const host = hostOf(editor, 'p');
    const composed = document.createTextNode('か');

    host.insertBefore(composed, host.lastChild?.nodeName === 'BR' ? host.lastChild : null);
    getSelection()!.collapse(composed, 1);
    host.dispatchEvent(new CompositionEvent('compositionend', { data: 'か', bubbles: true }));
    expect(contentOf(editor, 'p')).toEqual([{ text: 'abか' }]);
  });

  test('in a paragraph they still apply: a heading made from it keeps them', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);

    editor.focus('p', 2);
    editor.toggleMark('bold');
    queued(() => editor.setBlockType('p', 'heading1'));
    type(editor, 'p', 'x');
    expect(contentOf(editor, 'p')).toEqual([{ text: 'ab' }, { text: 'x', marks: ['bold'] }]);
  });
});

describe('a lock ends armed marks, in every engine', () => {
  const lockAndUnlock = (editor: NEditor): void => {
    // Chromium and Firefox keep the caret where it was through a lock.
    queued(() => {
      editor.setEditable(false);
      editor.setEditable(true);
    });
  };

  test('Mod+B, lock, unlock, a letter: the browser’s own letter, not the armed one', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);

    editor.focus('p', 2);
    editor.toggleMark('bold');
    lockAndUnlock(editor);
    expect(editor.getSelectionState()?.marks).toEqual([]);
    expect(beforeInput(hostOf(editor, 'p'), 'insertText', 'x').defaultPrevented).toBe(false);
  });

  test('Mod+B, Shift+Enter, lock, unlock, a letter: the same', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);

    editor.focus('p', 2);
    editor.toggleMark('bold');
    keydown(hostOf(editor, 'p'), 'Enter', { shiftKey: true });
    lockAndUnlock(editor);
    expect(editor.getSelectionState()?.marks).toEqual([]);
    expect(beforeInput(hostOf(editor, 'p'), 'insertText', 'x').defaultPrevented).toBe(false);
  });

  test('a setEditable that switches nothing ends nothing', () => {
    const editor = mount([block({ id: 'p', content: text('ab') })]);

    editor.focus('p', 2);
    editor.toggleMark('bold');
    editor.setEditable(true);
    expect(beforeInput(hostOf(editor, 'p'), 'insertText', 'x').defaultPrevented).toBe(true);
    expect(contentOf(editor, 'p')).toEqual([{ text: 'ab' }, { text: 'x', marks: ['bold'] }]);
  });
});

describe('a Delete or Backspace keydown is not remembered past the focus it was pressed in', () => {
  // Firefox's target for a plain Delete before a formula that starts its
  // block reaches one character past it: the key's own takes the formula
  // alone, and the same target with no key (an IME) is the browser's.
  function keylessDelete(editor: NEditor): InputEvent {
    const host = hostOf(editor, 'g');
    const after = [...host.childNodes].find((node) => node.nodeType === 3)!;
    const reach = document.createRange();

    reach.setStart(host, 0);
    reach.setEnd(after, 1);

    const event = new InputEvent('beforeinput', {
      inputType: 'deleteContentForward',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, 'getTargetRanges', { value: () => [reach] });
    host.dispatchEvent(event);
    return event;
  }

  test('a key released in a field of the page, focus having moved there while it was held', () => {
    const editor = mount([block({ id: 'g', content: [m('c'), { text: 'yz' }] })]);
    const field = document.createElement('input');

    document.body.append(field);
    editor.focus('g', 0);
    // Taken by nobody: no `beforeinput` spends it.
    keydown(hostOf(editor, 'g'), 'Delete');
    field.focus();
    field.dispatchEvent(new KeyboardEvent('keyup', { key: 'Delete', bubbles: true }));

    editor.focus('g', 0);
    expect(keylessDelete(editor).defaultPrevented).toBe(false);
    expect(contentOf(editor, 'g')).toEqual([m('c'), { text: 'yz' }]);
  });

  test('a key released in another window: the block lost focus and no keyup came', () => {
    const editor = mount([block({ id: 'g', content: [m('c'), { text: 'yz' }] })]);

    editor.focus('g', 0);
    keydown(hostOf(editor, 'g'), 'Delete');
    hostOf(editor, 'g').blur();

    editor.focus('g', 0);
    expect(keylessDelete(editor).defaultPrevented).toBe(false);
    expect(contentOf(editor, 'g')).toEqual([m('c'), { text: 'yz' }]);
  });

  test('pressed and answered with focus where it was, the deletion is the key’s', () => {
    const editor = mount([block({ id: 'g', content: [m('c'), { text: 'yz' }] })]);

    editor.focus('g', 0);
    keydown(hostOf(editor, 'g'), 'Delete');
    expect(keylessDelete(editor).defaultPrevented).toBe(true);
    expect(contentOf(editor, 'g')).toEqual([{ text: 'yz' }]);
  });
});
