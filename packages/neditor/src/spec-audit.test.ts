// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block, NEditor } from './index.ts';
import {
  MATH_ATOM,
  createEditor,
  matchInlineRule,
  parseInlineMarkdown,
  resolveLabels,
  richSetLink,
} from './index.ts';

/**
 * Regression tests for the spec audit of 2 Dec 2026: the places where the
 * README or AGENTS.md stated a contract and the implementation did something
 * else, and the implementation was the one to change. Each is the finding's
 * literal scenario, where happy-dom can observe it.
 */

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

const rootOf = (editor: NEditor, id: string): HTMLElement =>
  editor.element.querySelector<HTMLElement>(`[data-block-id="${id}"]`)!;

const hostOf = (editor: NEditor, id: string): HTMLElement =>
  rootOf(editor, id).querySelector<HTMLElement>('.neditor-block__content')!;

const textOf = (editor: NEditor, id: string): string =>
  (editor.getDocument().blocks.find((candidate) => candidate.id === id)?.content ?? [])
    .map((run) => run.text)
    .join('');

function keydown(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function beforeInput(host: HTMLElement, inputType: string, data: string | null = null): InputEvent {
  const event = new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true });
  host.dispatchEvent(event);
  return event;
}

/** Types at the end of a host as a browser does: `beforeinput`, then the DOM and `input`. */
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

/** Gives every block a 40px row, so a pointer's height names a block. */
function layOut(editor: NEditor): void {
  editor.element.querySelectorAll<HTMLElement>('.neditor-block').forEach((root, index) => {
    root.getBoundingClientRect = () => new DOMRect(0, index * 40, 600, 40);
  });
}

const rowY = (index: number): number => index * 40 + 20;

function press(target: Element, y: number, init: MouseEventInit = {}): MouseEvent {
  const at = { clientX: 4, clientY: y, button: 0, bubbles: true, cancelable: true, ...init };

  target.dispatchEvent(
    new PointerEvent('pointerdown', { ...at, pointerId: 1, pointerType: 'mouse' }),
  );

  const down = new MouseEvent('mousedown', { ...at, detail: 1 });
  target.dispatchEvent(down);
  return down;
}

function moveTo(y: number, x = 4): void {
  document.dispatchEvent(
    new PointerEvent('pointermove', {
      clientX: x,
      clientY: y,
      bubbles: true,
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 1,
    }),
  );
}

function release(y: number): void {
  document.dispatchEvent(
    new PointerEvent('pointerup', {
      clientX: 4,
      clientY: y,
      bubbles: true,
      pointerId: 1,
      pointerType: 'mouse',
    }),
  );
}

describe('undo: typing over a selection is its own step', () => {
  // README, Undo and redo: "typing a sentence and then correcting a word stay
  // two separate undos". Select-all moves no caret key, so the run stayed
  // open, the replacement folded into it, and "hello" was in neither stack.
  test('hello, select all, x: one undo gives hello back', () => {
    const editor = mount([block({ id: 'a' })]);

    editor.focus('a');
    type(editor, 'a', 'hello');
    expect(textOf(editor, 'a')).toBe('hello');

    keydown(hostOf(editor, 'a'), 'a', { metaKey: true, ctrlKey: true });
    expect(editor.focusRange('a', 0, 5)).toBe(true);
    type(editor, 'a', 'x');
    expect(textOf(editor, 'a')).toBe('x');

    expect(editor.undo()).toBe(true);
    expect(textOf(editor, 'a')).toBe('hello');
    expect(editor.undo()).toBe(true);
    expect(textOf(editor, 'a')).toBe('');
  });

  test('the letters typed after the replacement still fold into it', () => {
    const editor = mount([block({ id: 'a', content: text('hello') })]);

    editor.focusRange('a', 0, 5);
    type(editor, 'a', 'xyz');
    expect(textOf(editor, 'a')).toBe('xyz');

    expect(editor.undo()).toBe(true);
    expect(textOf(editor, 'a')).toBe('hello');
  });
});

describe('the equation popover is a dialog like the other three', () => {
  // README, Popovers and toolbars: a dialog closes "when focus arrives
  // anywhere outside" it. The equation popover was left out of the list, so
  // Tab past its Remove button left it open, holding the range it was opened
  // for, and a later Apply wrote over that range.
  test('focus arriving on the page closes it', () => {
    const editor = mount([block({ id: 'a', content: text('hello') })]);
    const outside = document.createElement('input');
    document.body.append(outside);

    editor.focusRange('a', 0, 5);
    editor.openMathEditor();

    const dialog = document.querySelector<HTMLElement>('.neditor-math-editor')!;
    expect(dialog.hidden).toBe(false);

    outside.focus();
    outside.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    expect(dialog.hidden).toBe(true);
    expect(textOf(editor, 'a')).toBe('hello');
  });

  test('focus moving inside it does not', () => {
    const editor = mount([block({ id: 'a', content: text('hello') })]);

    editor.focusRange('a', 0, 5);
    editor.openMathEditor();

    const dialog = document.querySelector<HTMLElement>('.neditor-math-editor')!;
    const button = dialog.querySelector('button')!;

    button.focus();
    button.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    expect(dialog.hidden).toBe(false);
  });
});

describe('selected text turned into a formula keeps its words apart', () => {
  // README, Math limits: "a line break becomes a space". The popover's field
  // is an `<input>`, which strips a line break from its value before
  // `normalizeInlineTex` can make it a space: `\alpha`, break, `b` became the
  // control word `\alphab`.
  test('a selection across a line break', () => {
    const editor = mount([block({ id: 'a', content: text('\\alpha\nb') })]);

    editor.focusRange('a', 0, 8);
    editor.openMathEditor();

    const dialog = document.querySelector<HTMLElement>('.neditor-math-editor')!;
    const field = dialog.querySelector('input')!;

    expect(field.value).toBe('\\alpha b');
    keydown(field, 'Enter');

    expect(editor.getDocument().blocks[0]!.content).toEqual([
      { text: MATH_ATOM, math: '\\alpha b' },
    ]);
  });
});

describe('a typed formula may end in an escaped dollar', () => {
  // README, Math: "`\$` inside TeX is TeX's literal dollar". The closer
  // refused whenever the character before it was a `$`, to refuse `$$`,
  // without asking whether that `$` was the escaped one. Pasted, the same
  // text was a formula, and the writer spells `5\$` exactly so.
  test.each([
    ['$a\\$$', 'a\\$'],
    ['$\\$$', '\\$'],
    ['$5\\$$', '5\\$'],
  ])('%s closes as it does pasted', (typed, tex) => {
    expect(matchInlineRule(typed)).toMatchObject({ start: 0, end: typed.length, math: tex });
    expect(parseInlineMarkdown(typed)).toEqual([{ text: MATH_ATOM, math: tex }]);
  });

  test('a formula straight after an escaped dollar opens', () => {
    expect(matchInlineRule('\\$$a$')).toMatchObject({ start: 2, math: 'a' });
  });

  test('`$$` is still never an inline delimiter', () => {
    expect(matchInlineRule('$a$$')).toBeNull();
    expect(matchInlineRule('$$a$')).toBeNull();
    expect(matchInlineRule('\\\\$$a$')).toBeNull();
  });
});

describe('a host that rewords the paragraph command keeps the name "Paragraph"', () => {
  // README, Localisation: the default `blockTypeNames.paragraph` "gives way
  // to your own translation of the paragraph command when you supply one".
  // It gave way to any override of the entry, so a new description alone
  // made a selected paragraph announce as "Text selected".
  test('a description alone leaves the default name', () => {
    const labels = resolveLabels({
      slashCommands: { paragraph: { description: 'Just write' } },
    } as never);

    expect(labels.blockTypeNames.paragraph).toBe('Paragraph');
    expect(labels.slashCommands.paragraph?.description).toBe('Just write');
  });

  test('a translated label still takes its place', () => {
    const labels = resolveLabels({ slashCommands: { paragraph: { label: 'Texte' } } } as never);

    expect(labels.blockTypeNames.paragraph).toBeUndefined();
  });
});

describe('richSetLink: only null clears a link', () => {
  // README, Document format: "A refused `href` changes nothing; only `null`
  // clears a link." A caller that left the argument out lost the link.
  const linked = [{ text: 'docs', link: 'https://a.test/' }];

  test.each([undefined, 5, {}])('%s changes nothing', (href) => {
    expect(richSetLink(linked, 0, 4, href as never)).toEqual(linked);
  });

  test('null clears it', () => {
    expect(richSetLink(linked, 0, 4, null)).toEqual([{ text: 'docs' }]);
  });
});

describe('a selection announcement never ends on half a character', () => {
  // The start of a block's text is its first 60 characters. Cut by UTF-16
  // unit, 59 letters and an emoji left a lone surrogate in the live region.
  test('59 letters and an emoji', () => {
    const editor = mount([block({ id: 'a', content: text(`${'x'.repeat(59)}😀 and more`) })]);

    editor.selectBlocks(['a']);

    const said = editor.element.querySelector('.neditor-live-region')!.textContent ?? '';

    expect(said).toContain('x'.repeat(59));
    // No half of a surrogate pair without the other.
    expect(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(said),
    ).toBe(false);
  });
});

describe('setBlockType to a divider leaves the editor in a mode', () => {
  // README, Block selection: `setBlockType()` ends a block selection "rather
  // than leaving an invisible selection to swallow the next key". A block
  // with no text became a divider with nowhere for the caret, and the call
  // left the old block selection standing, or no mode at all.
  test('an empty block among selected blocks: the divider is what is selected', () => {
    const editor = mount([block({ id: 'a', content: text('a') }), block({ id: 'e' })]);

    editor.selectBlocks(['a', 'e']);
    editor.setBlockType('e', 'divider');

    expect(editor.getDocument().blocks.map((candidate) => candidate.type)).toEqual([
      'paragraph',
      'divider',
    ]);
    expect(editor.getSelectedBlocks()).toEqual(['e']);
  });

  test('the only block, with the caret in it', () => {
    const editor = mount([block({ id: 'e' })]);

    editor.focus('e');
    editor.setBlockType('e', 'divider');

    expect(editor.getDocument().blocks.map((candidate) => candidate.type)).toEqual(['divider']);
    expect(editor.getSelectedBlocks()).toEqual(['e']);
  });
});

describe('⌘/Ctrl+click on a handle: the block taken out is not the anchor', () => {
  function clickHandle(editor: NEditor, id: string, init: MouseEventInit = {}): void {
    rootOf(editor, id).dispatchEvent(
      new PointerEvent('pointerover', { bubbles: true, pointerId: 7 }),
    );
    editor.element
      .querySelector('.neditor-gutter__handle')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
  }

  // AGENTS.md: "The anchor is part of the selection." The clicked block
  // became the anchor whether it was added or removed, so Shift+↓ after
  // taking `b` out of a, b, c replaced the selection with `b` alone.
  test('a, b, c less b, then Shift+↓ grows from what is still selected', () => {
    const editor = mount(['a', 'b', 'c', 'd'].map((id) => block({ id, content: text(id) })));

    editor.selectBlocks(['a', 'b', 'c']);
    clickHandle(editor, 'b', { metaKey: true, ctrlKey: true, detail: 1 });
    expect(editor.getSelectedBlocks()).toEqual(['a', 'c']);

    keydown(editor.element, 'ArrowDown', { shiftKey: true });

    expect(editor.getSelectedBlocks()).toEqual(['a', 'b', 'c', 'd']);
  });

  test('taking the anchor itself out hands it to the nearest block left', () => {
    const editor = mount(['a', 'b', 'c', 'd'].map((id) => block({ id, content: text(id) })));

    editor.selectBlocks(['a', 'b', 'c']);
    clickHandle(editor, 'a', { metaKey: true, ctrlKey: true, detail: 1 });
    expect(editor.getSelectedBlocks()).toEqual(['b', 'c']);

    keydown(editor.element, 'ArrowDown', { shiftKey: true });

    expect(editor.getSelectedBlocks()).toEqual(['b', 'c', 'd']);
  });
});

describe('a Shift press beside the text leaves no stray drag behind', () => {
  const list = (id: string, value: string): Block =>
    block({ id, type: 'bulleted_list', content: text(value) });

  // README: "A Shift press in a block other than the one holding the
  // reader's caret or range, while that block is being typed in, does
  // nothing". The press beside another block's text was cancelled but its
  // drag, armed at `pointerdown`, lived on: carried over a third block it
  // selected blocks from the pressed one and dropped the reader's range.
  test('beside another block: dragging on selects nothing', () => {
    const editor = mount([
      block({ id: 'a', content: text('Alpha one') }),
      list('b', 'Bravo'),
      block({ id: 'c', content: text('Charlie') }),
    ]);

    layOut(editor);
    expect(editor.focusRange('a', 0, 5)).toBe(true);

    const marker = rootOf(editor, 'b').querySelector('.neditor-block__marker')!;
    const down = press(marker, rowY(1), { shiftKey: true });

    expect(down.defaultPrevented).toBe(true);
    moveTo(rowY(2));
    release(rowY(2));

    expect(editor.getSelectedBlocks()).toEqual([]);
    expect(editor.getSelectionState()).toMatchObject({
      blockId: 'a',
      range: { start: 0, end: 5 },
    });
  });
});

describe('a script click does not spend a Shift press', () => {
  // AGENTS.md: `#shiftPress` is "spent by the first click after it and only
  // by a pointer's own". Any click cleared it, so a page's `click()` between
  // the press and its own click let that click open the link editor over
  // the range the Shift press had just extended.
  test('Shift press on a link, a script click, then the press\u2019s own click', async () => {
    const editor = mount([
      block({
        id: 'a',
        content: [{ text: 'see ' }, { text: 'docs', link: 'https://a.test/' }, { text: ' now' }],
      }),
    ]);

    layOut(editor);
    expect(editor.focusRange('a', 0, 2)).toBe(true);

    const host = hostOf(editor, 'a');
    const link = host.querySelector('a')!;

    press(link, rowY(0), { shiftKey: true });
    release(rowY(0));

    host.click();
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));

    // The link editor opens in a task after the click.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(document.querySelector<HTMLElement>('.neditor-link-editor')?.hidden ?? true).toBe(true);
  });
});

describe('a Shift press beside the reader’s own text is followed by a drag', () => {
  // README: dragging back into the block a drag started in "turns it back
  // into a text selection". The Shift press beside the text extended the
  // range but left the `pointerdown`'s drag, which has no host to come back
  // to: out to the next block and back selected the block whole.
  test('out to the next block and back is a text selection again', () => {
    const editor = mount([
      block({ id: 'a', type: 'bulleted_list', content: text('Alpha one') }),
      block({ id: 'b', content: text('Bravo') }),
    ]);

    layOut(editor);
    expect(editor.focusRange('a', 3, 5)).toBe(true);

    const marker = rootOf(editor, 'a').querySelector('.neditor-block__marker')!;

    press(marker, rowY(0), { shiftKey: true });
    expect(editor.getSelectionState()).toMatchObject({ blockId: 'a', range: { start: 0, end: 5 } });

    moveTo(rowY(1), 40);
    expect(editor.getSelectedBlocks()).toEqual(['a', 'b']);

    moveTo(rowY(0), 40);
    expect(editor.getSelectedBlocks()).toEqual([]);
    expect(editor.getSelectionState()).toMatchObject({ blockId: 'a' });
    release(rowY(0));
  });
});

describe('a read-only release that leaves a block out anchors on a block it kept', () => {
  // AGENTS.md: "The anchor is part of the selection." A range drawn backward
  // from the very start of `c` reaches `c` with no character of it selected,
  // so the release leaves `c` out -- and left the anchor on it. After an
  // unlock, Shift+↓ grew the selection from a block that was never in it.
  test('c at 0 back to a: a and b selected, and Shift+↓ shrinks from a', () => {
    const editor = mount(
      ['a', 'b', 'c', 'd'].map((id) => block({ id, content: text(`Block ${id}`) })),
      { editable: false },
    );

    layOut(editor);

    const a = hostOf(editor, 'a');
    const c = hostOf(editor, 'c');

    press(a, rowY(0));
    getSelection()!.setBaseAndExtent(c.firstChild!, 0, a.firstChild!, 2);
    release(rowY(0));

    expect(editor.getSelectedBlocks()).toEqual(['a', 'b']);

    editor.setEditable(true);
    keydown(editor.element, 'ArrowDown', { shiftKey: true });

    expect(editor.getSelectedBlocks()).toEqual(['b']);
  });
});
