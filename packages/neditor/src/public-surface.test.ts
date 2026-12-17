// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { Block } from './index.ts';
import { createEditor } from './index.ts';
import type { NEditor } from './editor.ts';

/**
 * The surface an embedding application actually touches.
 *
 * Everything here is a promise the package makes to a host it knows nothing
 * about: that `editable: false` really means the document does not change, that
 * `destroy()` is final, that mounting inside a shadow root gives you a working
 * editor and not a pile of unstyled boxes, and that what a screen reader is
 * handed matches what is on the screen. None of these can be checked from
 * inside a feature — they are only visible from the outside, which is why they
 * were the ones missed.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

function block(over: Partial<Block>): Block {
  return {
    id: Math.random().toString(36).slice(2),
    type: 'paragraph',
    depth: 0,
    content: [],
    ...over,
  } as Block;
}

function mount(blocks: Block[], options: Record<string, unknown> = {}): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, ...options });
  editors.push(editor);

  return editor;
}

/** Mounts into a shadow root, the way a custom element embeds the editor. */
function mountInShadow(
  blocks: Block[],
  options: Record<string, unknown> = {},
): { editor: NEditor; shadow: ShadowRoot } {
  const wrapper = document.createElement('div');
  document.body.append(wrapper);
  const shadow = wrapper.attachShadow({ mode: 'open' });
  const host = document.createElement('div');
  shadow.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, ...options });
  editors.push(editor);

  return { editor, shadow };
}

function caretTo(host: HTMLElement, offset: 'end'): void {
  host.focus();
  const range = document.createRange();
  range.selectNodeContents(host);
  range.collapse(offset === 'end' ? false : true);

  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function press(host: HTMLElement, key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  host.dispatchEvent(event);

  return event.defaultPrevented;
}

const chevronOf = (editor: NEditor): HTMLElement =>
  editor.element.querySelector<HTMLElement>('.neditor-block__chevron')!;

describe('read-only means the document does not change', () => {
  // The negative tests below assert "nothing happened", which on its own cannot
  // tell "read-only blocked the write" from "the control never worked at all".
  // Each has a positive half here that gives it meaning.
  test('an editable toggle chevron collapses the block', () => {
    const editor = mount([
      block({ type: 'toggle', content: [{ text: 'Details' }] }),
      block({ content: [{ text: 'hidden' }], depth: 1 }),
    ]);

    chevronOf(editor).click();

    expect(editor.getDocument().blocks[0]?.collapsed).toBe(true);
  });

  test('a read-only toggle chevron cannot collapse it', () => {
    const editor = mount(
      [
        block({ type: 'toggle', content: [{ text: 'Details' }] }),
        block({ content: [{ text: 'hidden' }], depth: 1 }),
      ],
      { editable: false },
    );

    chevronOf(editor).click();

    expect(editor.getDocument().blocks[0]?.collapsed).toBe(false);
  });

  test('it fires no change, so a persistence layer has nothing to write back', () => {
    const editor = mount([block({ type: 'toggle', content: [{ text: 'Details' }] })], {
      editable: false,
    });
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    chevronOf(editor).click();

    // The reader's copy overwriting the author's is the whole cost of this bug:
    // an editable:false view is not supposed to have an opinion about content.
    expect(changes).toHaveLength(0);
    expect(editor.canUndo).toBe(false);
  });

  test('a read-only callout icon cannot be repainted through the public method', () => {
    const editor = mount([block({ type: 'callout', content: [{ text: 'note' }], icon: '💡' })], {
      editable: false,
    });

    editor.setCalloutIcon(editor.getDocument().blocks[0]!.id, '🔥');

    expect(editor.getDocument().blocks[0]?.icon).toBe('💡');
  });

  test('setEditable(true) hands the controls back', () => {
    const editor = mount([block({ type: 'toggle', content: [{ text: 'Details' }] })], {
      editable: false,
    });

    editor.setEditable(true);
    chevronOf(editor).click();

    expect(editor.getDocument().blocks[0]?.collapsed).toBe(true);
  });
});

describe('destroy is final', () => {
  test('it leaves the mount point empty', () => {
    const editor = mount([block({ content: [{ text: 'gone' }] })]);
    const host = editor.element;

    editor.destroy();

    expect(host.children).toHaveLength(0);
  });

  test('setDocument cannot put the view back', () => {
    const editor = mount([block({ content: [{ text: 'before' }] })]);
    const host = editor.element;
    editor.destroy();

    editor.setDocument({ blocks: [block({ content: [{ text: 'after' }] })] });

    // Every listener is unhooked and the `neditor` class is off the root, so
    // anything rendered here is unstyled, uneditable, and — because the second
    // destroy() returns early — impossible to remove again.
    expect(host.children).toHaveLength(0);
    expect(host.querySelector('.neditor-live-region')).toBe(null);
  });

  test('setDocument does not replace the document either', () => {
    const editor = mount([block({ content: [{ text: 'before' }] })]);
    editor.destroy();

    editor.setDocument({ blocks: [block({ content: [{ text: 'after' }] })] });

    expect(editor.getDocument().blocks[0]?.content[0]?.text).toBe('before');
  });

  test('a late setEditable cannot rebuild the view', () => {
    // The shape a framework wrapper hits: a prop update lands after unmount.
    const editor = mount([block({ content: [{ text: 'gone' }] })]);
    const host = editor.element;
    editor.destroy();

    editor.setEditable(true);

    expect(host.children).toHaveLength(0);
  });

  test('a second destroy is still a no-op', () => {
    const editor = mount([block({ content: [{ text: 'gone' }] })]);
    const host = editor.element;

    editor.destroy();
    editor.destroy();

    expect(host.children).toHaveLength(0);
  });
});

describe('mounted inside a shadow root', () => {
  test('the portals land in the tree that has the styles, not the body', () => {
    const { shadow } = mountInShadow([block({ content: [{ text: 'x' }] })]);

    // document.body is outside the shadow tree, so a stylesheet injected into
    // that tree never reaches a portal appended to the body: every menu,
    // toolbar and popover renders with no tokens, no layout, no position.
    expect(shadow.querySelectorAll('.neditor-portal').length).toBeGreaterThan(0);
    expect(document.body.querySelectorAll('.neditor-portal')).toHaveLength(0);
  });

  test('the stylesheet is injected into that tree', () => {
    const { shadow } = mountInShadow([block({ content: [{ text: 'x' }] })]);

    expect(shadow.querySelectorAll('style[data-neditor-styles]')).toHaveLength(1);
  });

  test('an explicit portalContainer in another tree is styled too', () => {
    const holder = document.createElement('div');
    document.body.append(holder);
    const other = holder.attachShadow({ mode: 'open' });

    const { shadow } = mountInShadow([block({ content: [{ text: 'x' }] })], {
      portalContainer: other,
    });

    // Two trees, two stylesheets: the blocks are styled where they are mounted
    // and the floating UI where the caller put it.
    expect(shadow.querySelectorAll('style[data-neditor-styles]')).toHaveLength(1);
    expect(other.querySelectorAll('style[data-neditor-styles]')).toHaveLength(1);
    expect(other.querySelectorAll('.neditor-portal').length).toBeGreaterThan(0);
  });

  test('injectStyles: false still leaves the portals where the host can style them', () => {
    const { shadow } = mountInShadow([block({ content: [{ text: 'x' }] })], {
      injectStyles: false,
    });

    expect(shadow.querySelectorAll('style[data-neditor-styles]')).toHaveLength(0);
    expect(shadow.querySelectorAll('.neditor-portal').length).toBeGreaterThan(0);
  });

  test('an ordinary mount still portals to the body', () => {
    mount([block({ content: [{ text: 'x' }] })]);

    expect(document.body.querySelectorAll('.neditor-portal').length).toBeGreaterThan(0);
  });
});

describe('an image announces its alt text', () => {
  const imageBlock = (): Block =>
    block({ type: 'image', src: 'https://a.test/x.png', alt: 'A ginger cat' });

  test('the picture is not inside the button that edits it', () => {
    const editor = mount([imageBlock()]);
    const trigger = editor.element.querySelector<HTMLElement>('.neditor-image__trigger')!;

    // `button` makes its children presentational and an author aria-label beats
    // name-from-content, so an <img> in here is announced as neither an image
    // nor its alt text — the label swallows both.
    expect(trigger.querySelector('img')).toBe(null);
    expect(editor.element.querySelector('img')?.alt).toBe('A ginger cat');
  });

  test('the button is still a named, focusable control', () => {
    const editor = mount([imageBlock()]);
    const trigger = editor.element.querySelector<HTMLButtonElement>('.neditor-image__trigger')!;

    expect(trigger.tagName).toBe('BUTTON');
    expect(trigger.getAttribute('aria-label')).toBeTruthy();
    expect(trigger.disabled).toBe(false);
  });

  test('a read-only image offers no control that does nothing', () => {
    const editor = mount([imageBlock()], { editable: false });
    const trigger = editor.element.querySelector<HTMLButtonElement>('.neditor-image__trigger')!;

    // The popover it opens is refused while read-only, so left enabled this is
    // a tab stop that answers with silence.
    expect(trigger.disabled).toBe(true);
    expect(editor.element.querySelector('img')?.alt).toBe('A ginger cat');
  });

  test('the empty-state placeholder is not drawn while read-only, and returns with editing', () => {
    // A disabled "Add an image" button is still an authoring prompt, read out
    // to a reader who cannot act on it; read-only draws an empty figure.
    const editor = mount([block({ type: 'image' })], { editable: false });
    const add = () =>
      editor.element.querySelector<HTMLButtonElement>('.neditor-image__placeholder');

    expect(add()).toBeNull();

    editor.setEditable(true);

    expect(add()!.disabled).toBe(false);
  });
});

describe('a newline at the end of a block gets a line box', () => {
  test('Shift+Enter at the end of a paragraph leaves a trailing break', () => {
    const editor = mount([block({ content: [{ text: 'one' }] })]);
    const host = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    caretTo(host, 'end');

    press(host, 'Enter', { shiftKey: true });

    // Under `white-space: pre-wrap` a trailing newline ends the last line and
    // there is nothing after it to fill another, so without the <br> the block
    // never grew and the next character landed in front of the break.
    expect(editor.getDocument().blocks[0]?.content[0]?.text).toBe('one\n');
    expect(host.innerHTML).toBe('one\n<br>');
  });

  test('Enter at the end of a table cell leaves one too', () => {
    const editor = mount([
      block({
        type: 'table',
        rows: [
          [[{ text: 'A' }], [{ text: 'B' }]],
          [[{ text: 'C' }], [{ text: 'D' }]],
        ],
      }),
    ]);
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="1:0"]')!;
    caretTo(cell, 'end');

    press(cell, 'Enter');

    expect(cell.innerHTML).toBe('C\n<br>');
  });

  test('a break in the middle of a block adds no filler', () => {
    const editor = mount([block({ content: [{ text: 'one\ntwo' }] })]);
    const host = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;

    expect(host.innerHTML).toBe('one\ntwo');
  });

  test('an empty block still renders nothing, so the placeholder shows', () => {
    const editor = mount([block({})]);
    const host = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;

    expect(host.innerHTML).toBe('');
  });
});

describe('the package stylesheet is a default, not an override', () => {
  /**
   * The README tells consumers to theme the editor with `.neditor { --neditor-*: ... }`
   * from their own stylesheet. Appending ours last in `<head>` put it after
   * theirs, so on equal specificity -- which that recipe has, by construction --
   * ours won and their theming silently did nothing.
   */
  test('it is inserted before the stylesheets the page already had', () => {
    // injectStyles is a no-op once the marker is present, and earlier mounts in
    // this file leave one behind. Without clearing it the assertion never
    // exercises the insert at all -- it passed with the fix reverted.
    for (const stale of document.head.querySelectorAll('style[data-neditor-styles]')) {
      stale.remove();
    }

    const theirs = document.createElement('style');
    theirs.textContent = '.neditor { --neditor-accent: rgb(1 2 3); }';
    document.head.append(theirs);

    const editor = mount([block({ content: [{ text: 'themed' }] })]);
    const ours = document.head.querySelector('style[data-neditor-styles]');

    expect(ours, 'the package stylesheet must be injected').not.toBeNull();
    expect(
      Boolean(ours!.compareDocumentPosition(theirs) & Node.DOCUMENT_POSITION_FOLLOWING),
      "the page's own stylesheet must come after ours, so it wins on equal specificity",
    ).toBe(true);

    editor.destroy();
    theirs.remove();
  });
});

describe('editable: false covers every public mutator', () => {
  /**
   * `setBlockType` was the one that never asked. A host that keeps a block-type
   * control wired across an edit/preview toggle rewrote the read-only document
   * and fired `change` for it -- which the README names as the exact thing
   * `editable: false` promises not to do.
   */
  test('setBlockType does not rewrite a read-only document', () => {
    const editor = mount([block({ id: 'a', content: [{ text: 'hello' }] })], { editable: false });
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    editor.setBlockType('a', 'heading1');

    expect(editor.getDocument().blocks[0]?.type).toBe('paragraph');
    expect(changes).toHaveLength(0);
    expect(editor.canUndo).toBe(false);
  });

  test('it still converts when the editor is editable', () => {
    const editor = mount([block({ id: 'a', content: [{ text: 'hello' }] })]);

    editor.setBlockType('a', 'heading1');

    expect(editor.getDocument().blocks[0]?.type).toBe('heading1');
  });
});

describe('the selection a host saves is the selection it gets back', () => {
  /**
   * `getSelectionState()` and `focusRange()` are the documented save/restore
   * pair for "stash the selection, open my own dialog, put it back". Inside a
   * table the state omitted the cell, and `focusRange` resolves a table without
   * one to its first cell -- so the restore silently moved the caret into the
   * header and the next `toggleMark` formatted that cell instead of the user's.
   */
  test('a selection inside a table cell restores to that cell', () => {
    const editor = mount([
      block({
        id: 'tbl',
        type: 'table',
        rows: [
          [[{ text: 'H1' }], [{ text: 'H2' }]],
          [[{ text: 'a1' }], [{ text: 'b1' }]],
        ],
      }),
    ]);
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="1:1"]')!;
    cell.focus();
    const range = document.createRange();
    range.selectNodeContents(cell);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    const state = editor.getSelectionState()!;

    expect(state.cell, 'the state must say which cell it was read from').toEqual({
      row: 1,
      column: 1,
    });

    editor.focusRange(state.blockId, state.range.start, state.range.end, state.cell);
    editor.toggleMark('bold');

    const rows = editor.getDocument().blocks[0]!.rows!;

    expect(rows[1]?.[1]?.[0]?.marks, 'the mark belongs to the cell the user was in').toEqual([
      'bold',
    ]);
    expect(rows[0]?.[0]?.[0]?.marks ?? []).toEqual([]);
  });
});

describe('labels reach the strings a reader actually sees', () => {
  test('a code block carries the label the host set', () => {
    const editor = mount([block({ type: 'code', content: [{ text: 'const x = 1;' }] })], {
      labels: { codeBlockLabel: 'code source' },
    });

    expect(
      editor.element.querySelector<HTMLElement>('.neditor-block__pre')?.dataset.neditorCodeLabel,
    ).toBe('code source');
  });

  test('and the default when it set nothing', () => {
    const editor = mount([block({ type: 'code', content: [{ text: 'x' }] })]);

    expect(
      editor.element.querySelector<HTMLElement>('.neditor-block__pre')?.dataset.neditorCodeLabel,
    ).toBe('code');
  });
});

describe('history state a host can bind a button to', () => {
  /**
   * `#travel` refuses outright while `editable` is false, so reporting the raw
   * stack depth described an editor that could be stepped back and an `undo()`
   * that returned false -- a toolbar button enabled and then inert.
   */
  test('a read-only editor reports no history to travel', () => {
    const editor = mount([block({ id: 'b', content: [{ text: 'hi' }] })]);
    editor.setBlockType('b', 'heading1');

    expect(editor.canUndo).toBe(true);

    editor.setEditable(false);

    expect(editor.canUndo).toBe(false);
    expect(editor.undo()).toBe(false);
    expect(editor.canRedo).toBe(false);
    expect(editor.redo()).toBe(false);
  });

  test('and says so, so a toolbar rendered from the event keeps up', () => {
    const editor = mount([block({ id: 'b', content: [{ text: 'hi' }] })]);
    editor.setBlockType('b', 'heading1');
    const seen: boolean[] = [];
    editor.on('history', (state) => seen.push(state.canUndo));

    editor.setEditable(false);

    expect(seen).toEqual([false]);

    editor.setEditable(true);

    expect(seen).toEqual([false, true]);
    expect(editor.canUndo).toBe(true);
  });
});

describe('a table command hands the caret back to the cell it was invoked from', () => {
  /**
   * The toolbar's stated promise, and four of its six commands kept it. "Insert
   * row above" and "insert column left" put the new row or column *at* the
   * active index, which pushes the user's own cell one along -- and the caret
   * restore reused the pre-edit indices, so it landed in the new blank cell
   * instead of the text they were editing.
   */
  const table = () =>
    block({
      id: 'tbl',
      type: 'table',
      rows: [
        [[{ text: 'A' }], [{ text: 'B' }]],
        [[{ text: 'C' }], [{ text: 'D' }]],
      ],
    });

  const clickToolbar = (editor: NEditor, label: string): void => {
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="1:1"]')!;
    cell.focus();
    const range = document.createRange();
    range.selectNodeContents(cell);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));

    const button = [...document.querySelectorAll<HTMLElement>('.neditor-table-toolbar__button')]
      .reverse()
      .find((one) => one.getAttribute('aria-label') === label)!;

    button.click();
  };

  test.each([
    ['Insert row above', 'D'],
    ['Insert row below', 'D'],
    ['Insert column left', 'D'],
    ['Insert column right', 'D'],
  ])('%s leaves the caret in the cell that held its text', (label, expected) => {
    const editor = mount([table()]);
    clickToolbar(editor, label);

    const focused = document.activeElement as HTMLElement | null;

    expect(focused?.dataset.cell, `${label} moved the caret away`).toBeDefined();
    expect(focused?.textContent).toBe(expected);
  });
});

describe('focus is read from the tree the editor is mounted in', () => {
  /**
   * `document.activeElement` retargets to the shadow *host* for anything inside
   * a shadow tree, so inside one it never matched a block -- and
   * `toggleCollapsed`'s "catch the caret before it is lost" branch fired every
   * time, yanking the caret out of whatever the user was editing and into the
   * toggle they clicked.
   */
  test.each([
    ['the light DOM', false],
    ['a shadow root', true],
  ])('collapsing a toggle in %s leaves the caret where it was', (_name, useShadow) => {
    const blocks = [
      block({ id: 'p0', content: [{ text: 'above' }] }),
      block({ id: 't', type: 'toggle', collapsed: false, content: [{ text: 'toggle' }] }),
      block({ id: 'k', depth: 1, content: [{ text: 'child' }] }),
    ];
    const { editor } = useShadow ? mountInShadow(blocks) : { editor: mount(blocks) };

    const element = editor.element;
    const above = element.querySelector<HTMLElement>('.neditor-block__content')!;
    above.focus();

    const treeRoot = element.getRootNode() as Document | ShadowRoot;
    const idOf = (): string | undefined =>
      (treeRoot.activeElement as HTMLElement | null)
        ?.closest?.('[data-block-id]')
        ?.getAttribute('data-block-id') ?? undefined;

    expect(idOf()).toBe('p0');

    element.querySelector<HTMLElement>('.neditor-block__chevron')!.click();

    expect(idOf(), 'the caret belongs to the block the user was editing').toBe('p0');
  });
});

describe('focusing a block brings it into view', () => {
  /**
   * `preventScroll: true` on every focus is deliberate -- letting the browser
   * choose what to scroll moves the wrong container, and for a mount inside a
   * pane it moves the page. But nothing then scrolled anything, so
   * `editor.focus(id)` on an off-screen block was a no-op the user could see
   * nothing of, and arrowing a block selection walked it off the screen.
   */
  const recordReveals = (): { calls: unknown[]; restore: () => void } => {
    const calls: unknown[] = [];
    // Swapped by descriptor rather than by reading the method off the
    // prototype: the latter is an unbound reference, which the linter rightly
    // objects to even when it is only being stashed to put back.
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: (options?: unknown) => {
        calls.push(options);
      },
    });

    return {
      calls,
      restore: () => {
        if (original) {
          Object.defineProperty(Element.prototype, 'scrollIntoView', original);
        }
      },
    };
  };

  test('focus(id) reveals the block it focused', () => {
    const editor = mount(
      Array.from({ length: 40 }, (_, index) =>
        block({ id: `b${index}`, content: [{ text: `line ${index}` }] }),
      ),
    );
    const { calls, restore } = recordReveals();

    editor.focus('b39', 0);
    restore();

    expect(calls.length).toBeGreaterThan(0);
    // `nearest` is what makes this safe on every focus: it scrolls the minimum,
    // and nothing at all when the element is already fully visible.
    expect(calls[0]).toEqual({ block: 'nearest', inline: 'nearest' });
  });

  test('focusRange does too', () => {
    const editor = mount([block({ id: 'a', content: [{ text: 'hello world' }] })]);
    const { calls, restore } = recordReveals();

    editor.focusRange('a', 0, 5);
    restore();

    expect(calls.length).toBeGreaterThan(0);
  });

  test('and so does moving a block selection', () => {
    const editor = mount([
      block({ id: 'a', content: [{ text: 'one' }] }),
      block({ id: 'b', content: [{ text: 'two' }] }),
    ]);
    const { calls, restore } = recordReveals();

    editor.selectBlocks(['b']);
    restore();

    expect(calls.length).toBeGreaterThan(0);
  });
});

describe('a read-only reader can open a toggle without editing the document', () => {
  /**
   * `editable: false` correctly refuses to mutate, and the chevron is drawn as
   * an enabled, tabbable control -- so a collapsed toggle in a read-only editor
   * simply could not be opened, and everything inside it was unreachable. That
   * is a reading problem, not an editing one: expansion is remembered as a view
   * state, so the content becomes reachable while the document stays exactly
   * what the host handed over.
   */
  const readOnly = () =>
    mount(
      [
        block({ id: 't', type: 'toggle', collapsed: true, content: [{ text: 'Summary' }] }),
        block({ id: 'k', depth: 1, content: [{ text: 'Hidden detail' }] }),
      ],
      { editable: false },
    );

  test('the chevron reveals the children', () => {
    const editor = readOnly();

    expect(editor.element.textContent).not.toContain('Hidden detail');

    editor.element.querySelector<HTMLElement>('.neditor-block__chevron')!.click();

    expect(editor.element.textContent).toContain('Hidden detail');
  });

  test('and the document is not touched by it', () => {
    const editor = readOnly();
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    editor.element.querySelector<HTMLElement>('.neditor-block__chevron')!.click();

    expect(changes, 'a reader opening a toggle is not a revision').toHaveLength(0);
    expect(editor.getDocument().blocks[0]?.collapsed).toBe(true);
    expect(editor.canUndo).toBe(false);
  });

  test('clicking it again closes it', () => {
    const editor = readOnly();
    const chevron = editor.element.querySelector<HTMLElement>('.neditor-block__chevron')!;

    chevron.click();
    editor.element.querySelector<HTMLElement>('.neditor-block__chevron')!.click();

    expect(editor.element.textContent).not.toContain('Hidden detail');
  });

  test('an editable editor still edits the document', () => {
    const editor = mount([
      block({ id: 't', type: 'toggle', collapsed: true, content: [{ text: 'Summary' }] }),
    ]);

    editor.toggleCollapsed('t');

    expect(editor.getDocument().blocks[0]?.collapsed).toBe(false);
    expect(editor.canUndo).toBe(true);
  });
});

describe("a reader's expansion is view state, and behaves like it", () => {
  /**
   * Three regressions from the commit that introduced it, all found by hunting
   * that commit rather than by the audit that asked for the feature.
   */
  const collapsed = () => [
    block({ id: 't', type: 'toggle', collapsed: true, content: [{ text: 'Summary' }] }),
    block({ id: 'c', depth: 1, content: [{ text: 'Child' }] }),
  ];
  const shows = (editor: NEditor): boolean =>
    editor.element.querySelector('[data-block-id="c"]') !== null;
  const chevron = (editor: NEditor): HTMLElement =>
    editor.element.querySelector<HTMLElement>('.neditor-block__chevron')!;

  test('it does not outlive read-only mode', () => {
    const editor = mount(collapsed(), { editable: false });
    chevron(editor).click();

    expect(shows(editor)).toBe(true);

    // The document still says collapsed, so an editable editor must show that.
    editor.setEditable(true);

    expect(shows(editor), 'a view override must not survive into editing').toBe(false);
    expect(editor.getDocument().blocks[0]?.collapsed).toBe(true);
  });

  test('and the author then gets a chevron that agrees with the page', () => {
    const editor = mount(collapsed(), { editable: false });
    chevron(editor).click();
    editor.setEditable(true);
    chevron(editor).click();

    expect(shows(editor)).toBe(true);
    expect(editor.getDocument().blocks[0]?.collapsed).toBe(false);
  });

  test('a toggle the document has open can be closed by a reader', () => {
    const editor = mount(
      [
        block({ id: 't', type: 'toggle', collapsed: false, content: [{ text: 'Summary' }] }),
        block({ id: 'c', depth: 1, content: [{ text: 'Child' }] }),
      ],
      { editable: false },
    );

    expect(shows(editor)).toBe(true);

    chevron(editor).click();

    expect(shows(editor), 'the override has to work in both directions').toBe(false);

    chevron(editor).click();

    expect(shows(editor)).toBe(true);
  });

  test('and what is announced is what happened', () => {
    const editor = mount(collapsed(), { editable: false });
    const live = editor.element.querySelector('[aria-live]')!;

    chevron(editor).click();
    const first = live.textContent;
    chevron(editor).click();

    expect(first).not.toBe(live.textContent);
  });
});

describe('a reader closing a toggle does not leave its children selected', () => {
  /**
   * Every path that can hide a block prunes the selection behind the render.
   * The read-only branch could only ever *reveal* until its override became
   * two-directional; once it could hide a run of blocks, a reader closing a
   * toggle left its children selected and off screen, where Cmd+C copied them.
   */
  test('the hidden children leave the selection', () => {
    const editor = mount(
      [
        block({ id: 'intro', content: [{ text: 'Intro' }] }),
        block({ id: 't', type: 'toggle', collapsed: false, content: [{ text: 'Summary' }] }),
        block({ id: 'c1', depth: 1, content: [{ text: 'SECRET one' }] }),
        block({ id: 'c2', depth: 1, content: [{ text: 'SECRET two' }] }),
      ],
      { editable: false },
    );

    editor.selectBlocks(['c1', 'c2']);

    expect(editor.getSelectedBlocks()).toEqual(['c1', 'c2']);

    editor.element.querySelector<HTMLElement>('.neditor-block__chevron')!.click();

    expect(editor.element.textContent).not.toContain('SECRET');
    expect(
      editor.getSelectedBlocks(),
      'nothing off screen may stay selected, or copy takes it',
    ).toEqual([]);
  });
});

describe('setEditable(false) on a read-only editor changes nothing', () => {
  /**
   * Clearing the reader's expansions whenever `setEditable` was called meant
   * the no-op every framework performs on re-render -- passing the same
   * `editable: false` again -- snapped every toggle the reader had opened.
   * They are cleared when editing is turned on, which is the case that needed
   * it.
   */
  const doc = () => [
    block({ id: 't', type: 'toggle', collapsed: true, content: [{ text: 'Summary' }] }),
    block({ id: 'c', depth: 1, content: [{ text: 'Child' }] }),
  ];
  const shows = (editor: NEditor): boolean =>
    editor.element.querySelector('[data-block-id="c"]') !== null;

  test('a repeated setEditable(false) leaves the reader where they were', () => {
    const editor = mount(doc(), { editable: false });
    editor.element.querySelector<HTMLElement>('.neditor-block__chevron')!.click();

    expect(shows(editor)).toBe(true);

    editor.setEditable(false);

    expect(shows(editor), 'a no-op must not close what the reader opened').toBe(true);
  });

  test('and turning editing on still discards them', () => {
    const editor = mount(doc(), { editable: false });
    editor.element.querySelector<HTMLElement>('.neditor-block__chevron')!.click();
    editor.setEditable(true);

    expect(shows(editor)).toBe(false);
  });
});

describe('a shadow-mounted editor reads its caret where the browser hides it', () => {
  /**
   * F10 (e2e finding, WebKit). WebKit's ShadowRoot has no getSelection, and its
   * document selection is retargeted to the shadow host -- so every offset the
   * editor read was the host's, 0, and Enter split at the start of the block.
   * The caret inside is only visible through `getComposedRanges`. happy-dom
   * retargets nothing, so the selection here is built in exactly WebKit's shape.
   */
  function webkitShaped(
    host: Element,
    text: Node,
    offset: number,
    shape: 'dictionary' | 'variadic',
    end = offset,
    direction = 'forward',
  ) {
    const retargeted = document.createRange();
    retargeted.setStart(host, 0);

    return {
      rangeCount: 1,
      anchorNode: host,
      focusNode: host,
      anchorOffset: 0,
      focusOffset: 0,
      isCollapsed: offset === end,
      direction,
      getRangeAt: () => retargeted,
      removeAllRanges() {},
      addRange() {},
      getComposedRanges(...args: unknown[]) {
        const first = args[0] as { shadowRoots?: ShadowRoot[] } | ShadowRoot | undefined;
        const opened =
          shape === 'dictionary'
            ? Array.isArray((first as { shadowRoots?: unknown })?.shadowRoots)
            : first !== undefined && 'host' in (first as object);

        // Without the root named in the shape this browser understands, the
        // range is rescoped to the host, as the specification requires.
        const [container, at] = opened ? [text, offset] : [host, 0];

        return [
          {
            startContainer: container,
            startOffset: at,
            endContainer: container,
            endOffset: at,
            collapsed: true,
          },
        ];
      },
    };
  }

  for (const shape of ['dictionary', 'variadic'] as const) {
    test(`the caret comes from getComposedRanges (${shape} form)`, () => {
      const outer = document.createElement('div');
      document.body.append(outer);
      const shadow = outer.attachShadow({ mode: 'open' });
      const mountPoint = document.createElement('div');
      shadow.append(mountPoint);
      const editor = createEditor({
        element: mountPoint,
        doc: {
          blocks: [{ id: 'p', type: 'paragraph', depth: 0, content: [{ text: 'Alpha one' }] }],
        },
      });
      editors.push(editor);
      Object.defineProperty(shadow, 'getSelection', { value: undefined, configurable: true });

      const text = mountPoint.querySelector('.neditor-block__content')!.firstChild!;
      const original = window.getSelection;
      window.getSelection = () => webkitShaped(outer, text, 5, shape) as unknown as Selection;

      try {
        expect(editor.getSelectionState()).toMatchObject({
          blockId: 'p',
          range: { start: 5, end: 5 },
        });
      } finally {
        window.getSelection = original;
      }
    });
  }
});

describe('a shadow-mounted selection keeps its direction', () => {
  // Found auditing F10: a composed range is a StaticRange, which has no
  // direction, so a backward selection read as forward and anchored at the
  // wrong end. Selection.direction says which end the reader started from.
  test('a backward selection read through getComposedRanges anchors at its end', async () => {
    const { readSelection } = await import('./view/selection.ts');
    const outer = document.createElement('div');
    document.body.append(outer);
    const shadow = outer.attachShadow({ mode: 'open' });
    const host = document.createElement('p');
    host.innerHTML = 'Alpha <b>one</b>';
    shadow.append(host);
    Object.defineProperty(shadow, 'getSelection', { value: undefined, configurable: true });
    const text = host.firstChild!;
    const bold = host.querySelector('b')!.firstChild!;
    const retargeted = document.createRange();
    retargeted.setStart(outer, 0);
    const original = window.getSelection;
    window.getSelection = () =>
      ({
        rangeCount: 1,
        anchorNode: outer,
        focusNode: outer,
        isCollapsed: false,
        direction: 'backward',
        getRangeAt: () => retargeted,
        getComposedRanges: () => [
          {
            startContainer: text,
            startOffset: 1,
            endContainer: bold,
            endOffset: 2,
            collapsed: false,
          },
        ],
      }) as unknown as Selection;

    try {
      const reading = readSelection(host)!;
      expect(reading.range.startContainer).toBe(text);
      expect(reading.range.endContainer).toBe(bold);
      // Backward: the reader started at the end.
      expect(reading.anchorNode).toBe(bold);
      expect(reading.focusNode).toBe(text);
    } finally {
      window.getSelection = original;
    }
  });

  // R14-PTR-2. The selection does not always know: WebKit says "none" for
  // one a mouse made (measured: a drag and a double-click; its Shift+arrow
  // says "backward"), and the range then reads forward whichever way it was
  // dragged. The reading says so (`undirected`), which is what lets a drag a
  // peer's update redraws ask the press instead of the reported anchor --
  // and only there: a selection read straight, or one that names its
  // direction, is taken at its word. happy-dom has no composed ranges and no
  // `direction`, so the selection is a stand-in, as above; the drag itself
  // is pinned in WebKit in pointer-select.spec.ts (P17b2).
  for (const [direction, undirected] of [
    ['none', true],
    [undefined, true],
    ['forward', undefined],
    ['backward', undefined],
  ] as const) {
    test(`a composed reading whose selection reports ${direction ?? 'no direction at all'} is ${undirected ? 'undirected' : 'directed'}`, async () => {
      const { readSelection } = await import('./view/selection.ts');
      const outer = document.createElement('div');
      document.body.append(outer);
      const shadow = outer.attachShadow({ mode: 'open' });
      const host = document.createElement('p');
      host.textContent = 'Alpha one';
      shadow.append(host);
      Object.defineProperty(shadow, 'getSelection', { value: undefined, configurable: true });
      const text = host.firstChild!;
      const retargeted = document.createRange();
      retargeted.setStart(outer, 0);
      const original = window.getSelection;
      window.getSelection = () =>
        ({
          rangeCount: 1,
          anchorNode: outer,
          focusNode: outer,
          isCollapsed: false,
          ...(direction ? { direction } : {}),
          getRangeAt: () => retargeted,
          getComposedRanges: () => [
            { startContainer: text, startOffset: 2, endContainer: text, endOffset: 6 },
          ],
        }) as unknown as Selection;

      try {
        const reading = readSelection(host)!;
        expect(reading.undirected).toBe(undirected);
        expect(reading.anchorOffset).toBe(direction === 'backward' ? 6 : 2);
      } finally {
        window.getSelection = original;
        outer.remove();
      }
    });
  }

  test('a selection read straight from the document is never undirected', async () => {
    const { readSelection } = await import('./view/selection.ts');
    const host = document.createElement('p');
    host.textContent = 'Alpha one';
    document.body.append(host);
    getSelection()!.setBaseAndExtent(host.firstChild!, 6, host.firstChild!, 2);
    expect(readSelection(host)!.undirected).toBeUndefined();
    host.remove();
  });
});

describe('a shadow-mounted editor places its caret where the browser will take it', () => {
  /**
   * F10, the other half. WebKit ignores `addRange` with a range inside a shadow
   * root, so every caret the editor placed there -- focus(), the new block
   * after Enter, the selection restored by undo -- silently went nowhere.
   * `setBaseAndExtent` is honoured across the boundary everywhere.
   */
  test('focusRange lands through setBaseAndExtent when addRange is refused', () => {
    const outer = document.createElement('div');
    document.body.append(outer);
    const shadow = outer.attachShadow({ mode: 'open' });
    const mountPoint = document.createElement('div');
    shadow.append(mountPoint);
    const editor = createEditor({
      element: mountPoint,
      doc: { blocks: [{ id: 'p', type: 'paragraph', depth: 0, content: [{ text: 'Alpha one' }] }] },
    });
    editors.push(editor);
    Object.defineProperty(shadow, 'getSelection', { value: undefined, configurable: true });

    const real = window.getSelection()!;
    const refused = vi.spyOn(real, 'addRange').mockImplementation(() => {});

    try {
      expect(editor.focusRange('p', 2, 5)).toBe(true);
      const range = real.rangeCount > 0 ? real.getRangeAt(0) : null;
      expect(range?.startOffset).toBe(2);
      expect(range?.endOffset).toBe(5);
    } finally {
      refused.mockRestore();
    }
  });
});

describe('the table caps are part of the surface', () => {
  // A host validating a document before `setDocument` has to be able to ask
  // what a table may hold: the caps were enforced on every way in and
  // exported from neither entry.
  test('both entries export the caps the model enforces', async () => {
    const main = await import('./index.ts');
    const model = await import('./model.ts');
    const grid = Array.from({ length: 1001 }, () => Array.from({ length: 65 }, () => []));

    for (const entry of [main, model]) {
      const rows = entry.normalizeTableRows(grid);

      expect([entry.MAX_TABLE_ROWS, entry.MAX_TABLE_COLUMNS]).toEqual([1000, 64]);
      expect([rows.length, rows[0]?.length]).toEqual([
        entry.MAX_TABLE_ROWS,
        entry.MAX_TABLE_COLUMNS,
      ]);
    }
  });
});

describe('every export is in the README', () => {
  // A name exported from an entry and written down nowhere is a surface a host
  // can only find by reading the declarations: about three dozen were. The
  // README's export list holds them; this keeps it holding the next one.
  test('each runtime export of both entries appears as a whole word', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    // `import.meta.dirname`, not a URL: under happy-dom `import.meta.url` is
    // not a file URL.
    const readme = readFileSync(path.join(import.meta.dirname, '..', 'README.md'), 'utf8');
    const main = await import('./index.ts');
    const model = await import('./model.ts');
    const names = [...new Set([...Object.keys(main), ...Object.keys(model)])];

    expect(names.length).toBeGreaterThan(70);

    const missing = names.filter(
      (name) => !new RegExp(`(?<![\\w$])${name.replaceAll('$', '\\$')}(?![\\w$])`).test(readme),
    );

    expect(missing).toEqual([]);
  });
});

describe('a bad argument does nothing', () => {
  // The README's promise for every method. A plain-JS host passes an unset
  // prop straight through (`setEditable(props.editable)`,
  // `selectBlocks(saved?.ids)`), and a throw part-way through a switch left
  // the hosts editable over a model that refused what was typed there.
  test('setEditable with a non-boolean switches nothing', () => {
    const editor = mount([block({ id: 'a', content: [{ text: 'hello' }] })]);
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    for (const value of [undefined, null, 0, 1, '', 'false', {}, []]) {
      expect(() => editor.setEditable(value as never)).not.toThrow();
    }

    expect(editor.editable).toBe(true);

    const host = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    expect(host.contentEditable).toBe('true');

    host.textContent = 'hello world';
    host.dispatchEvent(new InputEvent('input', { inputType: 'insertText', bubbles: true }));

    expect(editor.getMarkdown().trim()).toBe('hello world');
    expect(changes).toHaveLength(1);

    editor.setEditable(false);
    editor.setEditable(undefined as never);
    expect(editor.editable).toBe(false);
  });

  test('selectBlocks with no list changes nothing', () => {
    const editor = mount([block({ id: 'a' }), block({ id: 'b' })]);
    editor.selectBlocks(['b']);

    for (const value of [undefined, null, 'a', 5, {}, true]) {
      expect(() => editor.selectBlocks(value as never)).not.toThrow();
    }

    expect(editor.getSelectedBlocks()).toEqual(['b']);
  });

  test('a null options bag is the default one', () => {
    const editor = mount([block({ id: 'a', content: [{ text: 'one' }] })]);
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    expect(() =>
      editor.setDocument({ blocks: [block({ content: [{ text: 'two' }] })] }, null as never),
    ).not.toThrow();
    expect(editor.getMarkdown().trim()).toBe('two');
    expect(changes).toHaveLength(1);

    expect(editor.insertBlocks([block({ content: [{ text: 'three' }] })], null as never)).toBe(
      true,
    );
    expect(editor.getMarkdown()).toContain('three');
  });

  test('on with no function registers nothing', () => {
    const errors: unknown[] = [];
    const editor = mount([block({ id: 'a' })], { onError: (error: unknown) => errors.push(error) });

    const offs = [undefined, null, 'f', {}].map((value) => editor.on('change', value as never));
    editor.setBlockType('a', 'heading1');

    expect(editor.getDocument().blocks[0]?.type).toBe('heading1');
    expect(errors).toEqual([]);

    for (const off of offs) {
      expect(() => off()).not.toThrow();
    }
  });

  test('a width for an image with no source, and no upload to hold it, is refused', () => {
    const editor = mount([block({ id: 'i', type: 'image', src: '', alt: '' })]);
    const changes: unknown[] = [];
    editor.on('change', (doc) => changes.push(doc));

    expect(editor.setImage('i', { width: 50 })).toBe(false);
    expect(editor.setImage('i', { src: '', width: 50 })).toBe(false);
    expect(editor.setImage('i', { alt: 'A cat', width: null })).toBe(true);
    expect(editor.getDocument().blocks[0]).toMatchObject({ src: '', alt: 'A cat' });
    expect(editor.getDocument().blocks[0]?.width).toBeUndefined();
    expect(changes).toHaveLength(1);

    expect(editor.setImage('i', { src: '/cat.png', width: 50 })).toBe(true);
    expect(editor.getDocument().blocks[0]?.width).toBe(50);
  });
});
