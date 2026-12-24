// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { Block } from './index.ts';
import { NEDITOR_STYLES, createEditor } from './index.ts';
import type { NEditor } from './editor.ts';
import { DEFAULT_LABELS } from './labels.ts';

/**
 * Accessibility regressions.
 *
 * Each of these was a conformance failure found in the pre-release audit. They
 * assert the observable result — the role, the name, the tab stop — rather than
 * the implementation, so a refactor that preserves behaviour keeps passing.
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

/** Types a "/" with a real caret behind it, which is what opens the menu. */
function typeSlash(content: HTMLElement): void {
  content.textContent = '/';

  const range = document.createRange();
  range.selectNodeContents(content);
  range.collapse(false);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);

  content.dispatchEvent(
    new InputEvent('input', { inputType: 'insertText', data: '/', bubbles: true }),
  );
}

function press(host: HTMLElement, key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  host.dispatchEvent(event);

  return event.defaultPrevented;
}

describe('document semantics', () => {
  test('a heading is exposed as a heading, not a textbox', () => {
    const editor = mount([block({ type: 'heading1', content: [{ text: 'Title' }] })]);
    const content = editor.element.querySelector('.neditor-block__content')!;

    // role="textbox" would win over the host-language role and hide the
    // heading from heading navigation entirely.
    expect(content.tagName).toBe('H1');
    expect(content.getAttribute('role')).toBe(null);
  });

  test.each([
    ['heading2', 'H2'],
    ['heading3', 'H3'],
    ['quote', 'BLOCKQUOTE'],
  ])('%s keeps its semantic element with no overriding role', (type: string, tag: string) => {
    const editor = mount([block({ type: type as Block['type'], content: [{ text: 'x' }] })]);
    const content = editor.element.querySelector('.neditor-block__content')!;

    expect(content.tagName).toBe(tag);
    expect(content.getAttribute('role')).toBe(null);
  });

  test('aria-multiline no longer claims single-line, since Shift+Enter inserts one', () => {
    const editor = mount([block({ content: [{ text: 'x' }] })]);
    const content = editor.element.querySelector('.neditor-block__content')!;

    expect(content.getAttribute('aria-multiline')).toBe(null);
  });

  test('a list marker is announced rather than hidden', () => {
    const editor = mount([block({ type: 'bulleted_list', content: [{ text: 'item' }] })]);
    const marker = editor.element.querySelector('.neditor-block__marker')!;

    // These blocks are not wrapped in a real <ul>, so the bullet is the only
    // signal that this is a list item.
    expect(marker.getAttribute('aria-hidden')).toBe('false');
  });

  test('the editor has an accessible name, and a caller-supplied one wins', () => {
    expect(mount([block({})]).element.getAttribute('aria-label')).toBe('Rich text editor');
    expect(mount([block({})], { label: 'Article body' }).element.getAttribute('aria-label')).toBe(
      'Article body',
    );
  });

  test('a code block is not spellchecked', () => {
    const editor = mount([block({ type: 'code', content: [{ text: 'const a = 1;' }] })]);
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;

    expect(content.spellcheck).toBe(false);
  });
});

describe('accessible names', () => {
  test('the to-do checkbox is named by its own text', () => {
    const editor = mount([block({ type: 'todo', content: [{ text: 'Buy milk' }] })]);
    const checkbox = editor.element.querySelector('.neditor-block__checkbox')!;
    const labelledBy = checkbox.getAttribute('aria-labelledby')!;

    expect(document.getElementById(labelledBy)?.textContent).toBe('Buy milk');
  });

  // UX P3-3: in a read-only view the checkbox still announced as a checkbox to
  // press, and pressing it did nothing. "A control is an offer" -- this one
  // says it cannot be taken, and says so again once the view is editable.
  test('a read-only to-do checkbox says it is read-only, and stops saying it once editable', () => {
    const editor = mount([block({ type: 'todo', content: [{ text: 'Buy milk' }] })], {
      editable: false,
    });
    const checkbox = () => editor.element.querySelector('.neditor-block__checkbox')!;

    expect(checkbox().getAttribute('role')).toBe('checkbox');
    expect(checkbox().getAttribute('aria-readonly')).toBe('true');

    editor.setEditable(true);
    expect(checkbox().hasAttribute('aria-readonly')).toBe(false);

    editor.setEditable(false);
    expect(checkbox().getAttribute('aria-readonly')).toBe('true');
  });

  // UI-1: the README's contract is that a read-only to-do's checkbox stays in
  // the tab order, since the text beside it takes no caret there and the box
  // is the to-do's state; it was tabindex=-1 in every view, so Tab went from
  // the link before it to the chevron after it. Editable, it stays out of the
  // order: the caret is in the text and Mod+Enter ticks it. happy-dom makes no
  // click of a key on a button, so the real Tab, Space and Enter are in e2e
  // (read-only RO2b); the tab stop and the refused press are pinned here.
  test('a read-only to-do checkbox is a tab stop that takes no press; editable, it is not one', () => {
    const editor = mount(
      [block({ id: 't', type: 'todo', checked: true, content: [{ text: 'Buy milk' }] })],
      { editable: false },
    );
    const checkbox = () => editor.element.querySelector<HTMLElement>('.neditor-block__checkbox')!;
    const changes = vi.fn<() => void>();
    editor.on('change', changes);

    expect(checkbox().tabIndex).toBe(0);
    checkbox().focus();
    expect(document.activeElement).toBe(checkbox());

    checkbox().click();
    expect(checkbox().getAttribute('aria-checked')).toBe('true');
    expect(editor.getDocument().blocks[0]).toMatchObject({ id: 't', checked: true });
    expect(changes).not.toHaveBeenCalled();

    editor.setEditable(true);
    expect(checkbox().tabIndex).toBe(-1);

    editor.setEditable(false);
    expect(checkbox().tabIndex).toBe(0);

    // One drawn while the view is read-only is a stop from the start.
    editor.setDocument({
      blocks: [block({ id: 'n', type: 'todo', content: [{ text: 'New' }] })],
    });
    expect(checkbox().tabIndex).toBe(0);
  });

  test('the image is a focusable, named control', () => {
    const editor = mount([block({ type: 'image', src: 'https://a.test/x.png', alt: 'A cat' })]);
    const trigger = editor.element.querySelector<HTMLElement>('.neditor-image__trigger')!;

    // A bare <img> with a click listener cannot be focused, which left alt text
    // impossible to correct without a mouse.
    expect(trigger.tagName).toBe('BUTTON');
    expect(trigger.getAttribute('aria-label')).toBeTruthy();
    expect(editor.element.querySelector('img')?.alt).toBe('A cat');
  });
});

describe('keyboard reachability', () => {
  test('the toggle chevron and callout icon are tab stops', () => {
    const editor = mount([
      block({ type: 'toggle', content: [{ text: 't' }] }),
      block({ type: 'callout', content: [{ text: 'c' }] }),
    ]);

    expect(editor.element.querySelector<HTMLElement>('.neditor-block__chevron')?.tabIndex).toBe(0);
    expect(editor.element.querySelector<HTMLElement>('.neditor-block__icon')?.tabIndex).toBe(0);
  });

  test('F10 in a cell moves focus into the table toolbar', () => {
    const editor = mount([block({ type: 'table', rows: [[[{ text: 'A' }], [{ text: 'B' }]]] })]);
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="0:0"]')!;
    cell.focus();

    expect(press(cell, 'F10')).toBe(true);

    const active = document.activeElement as HTMLElement | null;

    expect(active?.classList.contains('neditor-table-toolbar__button')).toBe(true);
    expect(active?.tabIndex).toBe(0);
  });

  /**
   * F13 (e2e finding, WebKit). Focusing a toolbar button clears WebKit's
   * document selection. The next selectionchange found no caret in a cell, so
   * the editor hid the table toolbar -- under the focus it had just given it --
   * and focus fell to <body>. happy-dom keeps the range, so the clearing WebKit
   * does is done here by hand, exactly as it happens there.
   */
  test('the table toolbar stays while focus is in it, even with no selection left behind', () => {
    const editor = mount([block({ type: 'table', rows: [[[{ text: 'A' }], [{ text: 'B' }]]] })]);
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="0:1"]')!;
    cell.focus();
    getSelection()?.collapse(cell.firstChild, 1);
    document.dispatchEvent(new Event('selectionchange'));
    const toolbar = document.querySelector<HTMLElement>('.neditor-table-toolbar')!;
    expect(toolbar.hidden).toBe(false);

    press(cell, 'F10');
    const button = document.activeElement as HTMLElement;
    expect(button.classList.contains('neditor-table-toolbar__button')).toBe(true);

    getSelection()?.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));

    expect(toolbar.hidden).toBe(false);
    expect(document.activeElement).toBe(button);

    // And it still acts on the cell it was entered from.
    button.click();
    expect(editor.getDocument().blocks[0]?.rows).toHaveLength(2);
  });

  /**
   * R4-PTR-2. A range in a cell draws the format toolbar, and the format
   * toolbar keeps the table toolbar hidden: F10 focused a hidden button, so
   * focus stayed in the cell and the key was swallowed -- with a Shift+arrow
   * range (Chromium), and in WebKit after every Tab, whose whole-cell
   * selection does the same. F10 draws the table toolbar for its own cell.
   */
  for (const how of ['a Shift+arrow range', 'the whole cell Tab selects'] as const) {
    test(`F10 reaches the table toolbar with ${how} in the cell`, ({ onTestFinished }) => {
      // happy-dom lays nothing out, and the format toolbar is drawn only for a
      // range with a box.
      const rect = vi
        .spyOn(Range.prototype, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(40, 40, 30, 16));
      onTestFinished(() => {
        rect.mockRestore();
      });
      const editor = mount([
        block({ type: 'table', rows: [[[{ text: 'Alpha' }], [{ text: 'Bravo' }]]] }),
      ]);
      const first = editor.element.querySelector<HTMLElement>('[data-cell="0:0"]')!;
      const second = editor.element.querySelector<HTMLElement>('[data-cell="0:1"]')!;
      const format = document.querySelector<HTMLElement>('.neditor-toolbar')!;
      const table = document.querySelector<HTMLElement>('.neditor-table-toolbar')!;

      let tabbed = true;

      if (how === 'a Shift+arrow range') {
        second.focus();
        getSelection()?.setBaseAndExtent(second.firstChild!, 3, second.firstChild!, 5);
      } else {
        first.focus();
        getSelection()?.collapse(first.firstChild, 5);
        document.dispatchEvent(new Event('selectionchange'));
        tabbed = press(first, 'Tab');
      }
      expect(tabbed).toBe(true);
      expect(document.activeElement).toBe(second);
      document.dispatchEvent(new Event('selectionchange'));
      expect(format.hidden, 'the range draws the format toolbar').toBe(false);
      expect(table.hidden, 'which keeps the table toolbar hidden').toBe(true);

      expect(press(second, 'F10')).toBe(true);

      expect(table.hidden).toBe(false);
      expect(format.hidden).toBe(true);
      expect(table.contains(document.activeElement)).toBe(true);

      // A selectionchange that arrives after F10 -- Chromium keeps the range
      // in the cell, and under load the one for a Tab's selection comes late
      // -- draws no format toolbar over the one being operated.
      document.dispatchEvent(new Event('selectionchange'));
      expect(format.hidden).toBe(true);
      expect(table.hidden).toBe(false);

      // And it acts on the cell F10 came from.
      (document.activeElement as HTMLElement).click();
      expect(editor.getDocument().blocks[0]?.rows).toHaveLength(2);
    });
  }

  test('F10 that cannot reach the toolbar leaves the key alone', () => {
    const editor = mount([block({ type: 'table', rows: [[[{ text: 'A' }]]] })]);
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="0:0"]')!;
    const table = document.querySelector<HTMLElement>('.neditor-table-toolbar')!;
    cell.focus();
    // A host stylesheet, or an engine, that will not let its buttons focus.
    for (const button of table.querySelectorAll('button')) {
      button.focus = () => {};
    }

    expect(press(cell, 'F10')).toBe(false);
    expect(document.activeElement).toBe(cell);
  });

  test('arrows rove within the toolbar and Escape returns to the cell', () => {
    const editor = mount([block({ type: 'table', rows: [[[{ text: 'A' }]]] })]);
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="0:0"]')!;
    cell.focus();
    press(cell, 'F10');

    const first = document.activeElement as HTMLElement;
    press(first, 'ArrowRight');

    expect(document.activeElement).not.toBe(first);

    press(document.activeElement as HTMLElement, 'Escape');

    expect((document.activeElement as HTMLElement)?.dataset.cell).toBe('0:0');
  });

  /*
   * R5-PTR-3. The F10 case asked no modifier, so Shift+F10 -- the keyboard's
   * context menu -- and Ctrl, Alt or Meta with it all focused the table
   * toolbar and swallowed the key. Only F10 itself is the toolbar's.
   */
  for (const modifier of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey'] as const) {
    test(`${modifier.replace('Key', '')}+F10 in a cell is left alone`, () => {
      const editor = mount([block({ type: 'table', rows: [[[{ text: 'alpha bravo' }]]] })]);
      const cell = editor.element.querySelector<HTMLElement>('[data-cell="0:0"]')!;
      const table = document.querySelector<HTMLElement>('.neditor-table-toolbar')!;
      cell.focus();
      getSelection()?.collapse(cell.firstChild, 3);

      expect(press(cell, 'F10', { [modifier]: true })).toBe(false);
      expect(document.activeElement).toBe(cell);
      expect(table.contains(document.activeElement)).toBe(false);
    });
  }

  /*
   * R5-PTR-4. Escape from the toolbar put the caret at the cell's end, so a
   * caret at 3, a range 6-11 or a backward one were all lost on the way back.
   * The probe's three selections, in a cell reading "alpha bravo charlie".
   */
  for (const [how, anchor, focus] of [
    ['a caret at 3', 3, 3],
    ['a range 6-11', 6, 11],
    ['a backward range 11-6', 11, 6],
  ] as const) {
    test(`Escape from the table toolbar puts back ${how}`, () => {
      const editor = mount([
        block({ type: 'table', rows: [[[{ text: 'x' }], [{ text: 'alpha bravo charlie' }]]] }),
      ]);
      const cell = editor.element.querySelector<HTMLElement>('[data-cell="0:1"]')!;
      cell.focus();
      getSelection()?.setBaseAndExtent(cell.firstChild!, anchor, cell.firstChild!, focus);
      document.dispatchEvent(new Event('selectionchange'));

      expect(press(cell, 'F10')).toBe(true);
      // WebKit drops the cell's selection when a toolbar button takes focus;
      // what comes back cannot be read from it.
      getSelection()?.removeAllRanges();
      press(document.activeElement as HTMLElement, 'Escape');

      expect(document.activeElement).toBe(cell);
      const selection = getSelection()!;
      expect(cell.contains(selection.anchorNode)).toBe(true);
      expect([selection.anchorOffset, selection.focusOffset]).toEqual([anchor, focus]);
      expect(editor.getSelectionState()).toMatchObject({
        cell: { row: 0, column: 1 },
        range: { start: Math.min(anchor, focus), end: Math.max(anchor, focus) },
      });
    });
  }

  test('the table toolbar survives toolbar:false', () => {
    const editor = mount([block({ type: 'table', rows: [[[{ text: 'A' }]]] })], {
      toolbar: false,
    });
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="0:0"]')!;
    cell.focus();

    // Turning off the formatting toolbar must not make tables uneditable.
    expect(press(cell, 'F10')).toBe(true);
  });
});

describe('the editor is not a keyboard trap (WCAG 2.1.2)', () => {
  test('Shift+Tab at depth 0 releases focus instead of being swallowed', () => {
    const editor = mount([block({ content: [{ text: 'a' }] })]);
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();

    expect(press(content, 'Tab', { shiftKey: true })).toBe(false);
  });

  test('Tab that cannot indent releases focus', () => {
    // The first block has nothing above it, so it can never be indented.
    const editor = mount([block({ content: [{ text: 'a' }] })]);
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();

    expect(press(content, 'Tab')).toBe(false);
  });

  test('Tab still indents when indenting is possible', () => {
    const editor = mount([
      block({ content: [{ text: 'a' }] }),
      block({ content: [{ text: 'b' }] }),
    ]);
    const second = [...editor.element.querySelectorAll<HTMLElement>('.neditor-block__content')][1]!;
    second.focus();

    expect(press(second, 'Tab')).toBe(true);
    expect(editor.getDocument().blocks[1]?.depth).toBe(1);
  });

  test('Shift+Tab out of the first table cell releases focus', () => {
    const editor = mount([block({ type: 'table', rows: [[[{ text: 'A' }]]] })]);
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="0:0"]')!;
    cell.focus();

    expect(press(cell, 'Tab', { shiftKey: true })).toBe(false);
  });

  test('a second Escape leaves the editor', () => {
    const editor = mount([block({ content: [{ text: 'a' }] })]);
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();

    press(content, 'Escape');
    expect(editor.getSelectedBlocks()).toHaveLength(1);

    press(editor.element, 'Escape');
    expect(editor.getSelectedBlocks()).toHaveLength(0);
  });
});

describe('announcements', () => {
  const live = (editor: NEditor) => editor.element.querySelector('.neditor-live-region');

  test('a live region exists and is polite', () => {
    const editor = mount([block({})]);

    expect(live(editor)?.getAttribute('role')).toBe('status');
    expect(live(editor)?.getAttribute('aria-live')).toBe('polite');
  });

  test('block selection is announced', () => {
    const editor = mount([
      block({ content: [{ text: 'a' }] }),
      block({ content: [{ text: 'b' }] }),
    ]);
    editor.selectBlocks(editor.getDocument().blocks.map((b) => b.id));

    expect(live(editor)?.textContent).toBe('2 blocks selected');
  });

  test('undo and redo are announced', () => {
    const editor = mount([block({ content: [{ text: 'a' }] })]);
    editor.setBlockType(editor.getDocument().blocks[0]!.id, 'heading1');

    editor.undo();
    expect(live(editor)?.textContent).toBe('Undone');

    editor.redo();
    expect(live(editor)?.textContent).toBe('Redone');
  });

  test('collapsing a toggle is announced', () => {
    const editor = mount([block({ type: 'toggle', content: [{ text: 't' }] })]);
    editor.toggleCollapsed(editor.getDocument().blocks[0]!.id);

    expect(live(editor)?.textContent).toBe('Toggle collapsed');
  });

  test('the live region never becomes a block position', () => {
    const editor = mount([block({ content: [{ text: 'a' }] })]);
    editor.setDocument({ blocks: [block({ content: [{ text: 'b' }] })] });

    // The renderer positions views against the root's children, so a stray
    // element in the middle would shift every block by one.
    expect(editor.element.lastElementChild?.className).toBe('neditor-live-region');
  });
});

describe('selection is not signalled by colour alone', () => {
  test('a block selection is announced, not written as a prohibited attribute', () => {
    const editor = mount([block({ content: [{ text: 'a' }] })]);
    const id = editor.getDocument().blocks[0]!.id;
    editor.selectBlocks([id]);

    const root = editor.element.querySelector(`[data-block-id="${id}"]`);

    // This test previously asserted aria-selected="true". That was wrong: the
    // attribute is prohibited on role=generic, which is what a bare block <div>
    // is, so browsers drop it — it announced nothing and left every unselected
    // block carrying aria-selected="false" forever. Giving the block a role
    // that carries it would displace the heading and list semantics the content
    // element exists to provide, the same trade that made role="textbox" wrong.
    expect(root?.hasAttribute('aria-selected')).toBe(false);

    const live = editor.element.querySelector('[aria-live]');

    // And it says *which* block. This asserted "1 block selected", which is
    // what every block in the document announced -- so arrowing through
    // block-selection mode repeated one identical sentence and nothing
    // identified what Backspace was about to delete.
    expect(live?.textContent).toContain('a');
    expect(live?.textContent).not.toBe('1 block selected');
  });

  test('a second selected block goes back to the count', () => {
    const editor = mount([
      block({ id: 'x', content: [{ text: 'Alpha' }] }),
      block({ id: 'y', content: [{ text: 'Bravo' }] }),
    ]);
    editor.selectBlocks(['x', 'y']);

    expect(editor.element.querySelector('[aria-live]')?.textContent).toContain('2 blocks selected');
  });

  test('each block in turn announces its own text, not the same sentence', () => {
    const editor = mount([
      block({ id: 'x', content: [{ text: 'Alpha' }] }),
      block({ id: 'y', type: 'heading1', content: [{ text: 'Bravo' }] }),
    ]);
    const live = editor.element.querySelector('[aria-live]')!;

    editor.selectBlocks(['x']);
    const first = live.textContent;
    editor.selectBlocks(['y']);
    const second = live.textContent;

    expect(first).toContain('Alpha');
    expect(second).toContain('Bravo');
    expect(first).not.toBe(second);
  });

  test('a block with no text of its own is still identified by type', () => {
    const editor = mount([block({ id: 'd', type: 'divider' })]);
    editor.selectBlocks(['d']);

    const spoken = editor.element.querySelector('[aria-live]')?.textContent ?? '';

    expect(spoken.length).toBeGreaterThan(0);
    expect(spoken).not.toBe('1 block selected');
  });

  test('the stylesheet gives selection a non-colour cue and honours forced colors', () => {
    expect(NEDITOR_STYLES).toContain('forced-colors: active');
    expect(NEDITOR_STYLES).toMatch(/\[data-selected='true'\][^}]*box-shadow/);
    expect(NEDITOR_STYLES).toContain(':focus-visible');
  });

  test('the forced-colors opt-out reaches the descendants with system colours', () => {
    // forced-color-adjust is inherited, so opting the block out took its whole
    // subtree with it: the bullet of a selected list and the text of a selected
    // completed to-do kept their author colour on the system Highlight, at
    // roughly 1.2:1. Handing them back with `auto` was worse in Chromium, whose
    // backplate then painted Canvas behind HighlightText -- white on white. The
    // descendants opt out as well and are given system colours explicitly;
    // visual-a11y.test.ts holds the detail.
    expect(NEDITOR_STYLES).toMatch(
      /\.neditor-block\[data-selected='true'\] \*,[^{]*\{\s*forced-color-adjust: none;\s*color: HighlightText;/,
    );
  });
});

describe('the slash menu is announced', () => {
  test('the listbox owns its options and the editable points at the active one', () => {
    const editor = mount([block({})]);
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();

    typeSlash(content);

    const listbox = document.querySelector('[role="listbox"]')!;
    const options = listbox.querySelectorAll('[role="option"]');

    expect(options.length).toBeGreaterThan(0);
    expect(listbox.getAttribute('aria-label')).toBeTruthy();
    expect(content.getAttribute('aria-expanded')).toBe('true');
    expect(content.getAttribute('aria-controls')).toBe(listbox.id);
    expect(content.getAttribute('aria-activedescendant')).toBe(options[0]?.id);
  });

  test('closing the menu removes the combobox wiring', () => {
    const editor = mount([block({})]);
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();
    typeSlash(content);

    press(content, 'Escape');

    expect(content.getAttribute('aria-expanded')).toBe(null);
    expect(content.getAttribute('aria-activedescendant')).toBe(null);
    expect(content.getAttribute('role')).toBe(null);
    expect(content.getAttribute('aria-labelledby')).toBe(null);
  });

  /**
   * F9 (e2e finding; axe `aria-input-field-name`, WCAG 4.1.2). The host keeps
   * no role or name of its own -- its element supplies both -- but for as long
   * as the menu makes it a combobox it is an input field, and an input field
   * needs a name. It borrows the menu's, which the labels option translates.
   */
  test('while it is a combobox the editable has a name, in the labels language', () => {
    const editor = mount([block({})], { labels: { slashMenu: 'Types de bloc' } });
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();
    typeSlash(content);

    expect(content.getAttribute('role')).toBe('combobox');
    // A label of its own, in the host's tree -- not the listbox, whose content
    // Chromium reads instead of its aria-label ("T Text Just start writing..."),
    // and which may live in another tree (see below).
    const label = (content.getRootNode() as Document).getElementById(
      content.getAttribute('aria-labelledby') ?? '',
    );
    expect(label?.textContent).toBe('Types de bloc');
    expect(label?.getAttribute('role')).toBe(null);
    expect(editor.element.lastElementChild?.classList.contains('neditor-live-region')).toBe(true);
  });

  /**
   * B10 (e2e audit 2). An ID reference cannot cross a shadow boundary, so with
   * the popovers portalled into another tree the combobox's aria-controls and
   * aria-activedescendant pointed at nothing. Where they would not resolve they
   * are not written as IDs.
   */
  test('with the popovers in another tree, no reference is left dangling', () => {
    const outer = document.createElement('div');
    document.body.append(outer);
    const shadow = outer.attachShadow({ mode: 'open' });
    const mountPoint = document.createElement('div');
    shadow.append(mountPoint);
    const editor = createEditor({
      element: mountPoint,
      portalContainer: document.body,
      doc: { blocks: [block({})] },
    });
    editors.push(editor);
    const content = mountPoint.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();
    typeSlash(content);

    expect(content.getAttribute('role')).toBe('combobox');

    const dangling = ['aria-labelledby', 'aria-controls', 'aria-activedescendant'].filter(
      (attribute) => {
        const id = content.getAttribute(attribute);
        return id !== null && id !== '' && shadow.getElementById(id) === null;
      },
    );
    expect(dangling, "every ID reference resolves in the host's tree").toEqual([]);
    expect(content.getAttribute('aria-labelledby')).not.toBeNull();
  });

  /**
   * Found auditing F9. A to-do's checkbox is named by its text host
   * (aria-labelledby), so an aria-label on the host renamed the checkbox
   * "Block types" for as long as the menu was open. aria-labelledby on the host
   * instead is not followed a second time when the checkbox's name is computed.
   */
  test("naming the combobox does not rename a to-do's checkbox", () => {
    const editor = mount([block({ type: 'todo', content: [{ text: 'buy milk' }] })]);
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();
    typeSlash(content);

    expect(content.getAttribute('role')).toBe('combobox');
    expect(content.hasAttribute('aria-label')).toBe(false);
  });
  /**
   * F5 (e2e observation). Only an input event re-read the query, so arrowing
   * the caret back over the `/` left the menu open -- and its combobox wiring
   * on a host whose caret was no longer in the command at all -- until the
   * next keystroke happened to be an edit.
   */
  test('moving the caret back over the slash closes the menu', () => {
    const editor = mount([block({})]);
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();
    typeSlash(content);
    expect(document.querySelector('.neditor-slash-menu')?.hasAttribute('hidden')).toBe(false);

    getSelection()?.collapse(content.firstChild, 0);
    document.dispatchEvent(new Event('selectionchange'));

    expect(document.querySelector('.neditor-slash-menu')?.hasAttribute('hidden')).toBe(true);
    expect(content.getAttribute('role')).toBe(null);
  });

  test('a caret still after the slash keeps it open', () => {
    const editor = mount([block({})]);
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();
    typeSlash(content);

    getSelection()?.collapse(content.firstChild, 1);
    document.dispatchEvent(new Event('selectionchange'));

    expect(document.querySelector('.neditor-slash-menu')?.hasAttribute('hidden')).toBe(false);
  });
});

describe('localisation', () => {
  test('accessible names come from the labels option', () => {
    const editor = mount(
      [
        block({ type: 'toggle', content: [{ text: 't' }] }),
        block({ type: 'callout', content: [{ text: 'c' }] }),
      ],
      {
        labels: {
          editor: 'Éditeur de texte',
          toggleCollapse: 'Développer ou réduire',
          calloutIcon: "Changer l'icône",
        },
      },
    );

    expect(editor.element.getAttribute('aria-label')).toBe('Éditeur de texte');
    expect(
      editor.element.querySelector('.neditor-block__chevron')?.getAttribute('aria-label'),
    ).toBe('Développer ou réduire');
    expect(editor.element.querySelector('.neditor-block__icon')?.getAttribute('aria-label')).toBe(
      "Changer l'icône",
    );
  });

  test('the drag handle takes its name from the labels', () => {
    const editor = mount([block({ content: [{ text: 'a' }] })], {
      labels: { gutterHandle: 'Glisser pour déplacer, cliquer pour sélectionner' },
    });

    const handle = editor.element.querySelector('.neditor-gutter__handle');

    expect(handle?.getAttribute('aria-label')).toBe(
      'Glisser pour déplacer, cliquer pour sélectionner',
    );
    expect(handle?.getAttribute('title')).toBe('Glisser pour déplacer, cliquer pour sélectionner');
  });

  test('the slash menu is built from the labels', () => {
    const editor = mount([block({})], {
      labels: {
        slashCommands: {
          paragraph: {
            label: 'Texte',
            description: 'Commencez simplement à écrire.',
            keywords: ['texte'],
          },
        },
      },
    });
    const content = editor.element.querySelector<HTMLElement>('.neditor-block__content')!;
    content.focus();

    typeSlash(content);

    expect(document.querySelector('[role="option"] .neditor-slash-menu__label')?.textContent).toBe(
      'Texte',
    );
  });

  test('placeholders are overridable per block type', () => {
    const editor = mount([block({ type: 'heading1' })], {
      labels: { placeholders: { heading1: 'Titre' } },
    });

    expect(
      editor.element.querySelector<HTMLElement>('.neditor-block__content')?.dataset.placeholder,
    ).toBe('Titre');
  });

  test('unspecified labels keep their defaults', () => {
    const editor = mount([block({ type: 'todo', content: [{ text: 'x' }] })], {
      labels: { editor: 'Custom' },
    });

    // Only the editor name was overridden; the rest must survive the merge.
    expect(editor.element.getAttribute('aria-label')).toBe('Custom');
    expect(
      editor.element.querySelector<HTMLElement>('.neditor-block__content')?.dataset.placeholder,
    ).toBe('To-do');
  });

  test('announcements are localised, with counts substituted', () => {
    const editor = mount(
      [block({ content: [{ text: 'a' }] }), block({ content: [{ text: 'b' }] })],
      {
        labels: { blocksSelected: '{count} blocs sélectionnés' },
      },
    );

    editor.selectBlocks(editor.getDocument().blocks.map((b) => b.id));

    expect(editor.element.querySelector('.neditor-live-region')?.textContent).toBe(
      '2 blocs sélectionnés',
    );
  });
});

describe("a tooltip writes its shortcut the way the reader's platform does", () => {
  /**
   * UI-6. The format toolbar's tooltips were built by dropping every "+" on
   * Apple platforms, which ran the modifier, an English key name and the key
   * together: "Strikethrough (⌘ShiftX)", "Inline equation (⌘ShiftE)".
   * There the modifiers are symbols, in the system's order, Shift before
   * Command; elsewhere they are the names on the keys, joined by "+".
   */
  const titles = (platform: string): string[] => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'platform');
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });

    try {
      const editor = mount([block({ content: [{ text: 'word' }] })]);
      const container = editor.element.ownerDocument.body;

      // Without the ones drawn only for a selection that has their mark.
      const read = [
        ...container.querySelectorAll<HTMLElement>('.neditor-toolbar__button:not([hidden])'),
      ].map((button) => button.title);
      editor.destroy();

      return read;
    } finally {
      if (original) {
        Object.defineProperty(navigator, 'platform', original);
      } else {
        delete (navigator as unknown as Record<string, unknown>).platform;
      }
    }
  };

  test('on Apple platforms: the modifier symbols, Shift before Command, then the key', () => {
    for (const platform of ['MacIntel', 'iPhone', 'iPad']) {
      expect(titles(platform), `on ${platform}`).toEqual([
        'Bold (⌘B)',
        'Italic (⌘I)',
        'Underline (⌘U)',
        'Strikethrough (⇧⌘X)',
        'Code (⌘E)',
        'Link (⌘K)',
        'Inline equation (⇧⌘E)',
      ]);
    }
  });

  test('elsewhere: the key names, joined by "+"', () => {
    for (const platform of ['Win32', 'Linux x86_64']) {
      expect(titles(platform), `on ${platform}`).toEqual([
        'Bold (Ctrl+B)',
        'Italic (Ctrl+I)',
        'Underline (Ctrl+U)',
        'Strikethrough (Ctrl+Shift+X)',
        'Code (Ctrl+E)',
        'Link (Ctrl+K)',
        'Inline equation (Ctrl+Shift+E)',
      ]);
    }
  });
});

describe('ARIA the element is actually allowed to carry', () => {
  /**
   * The rule this file already holds elsewhere, applied to two attributes that
   * were breaking it: an ARIA attribute a role does not permit is dropped by
   * browsers, so it announces nothing while looking like coverage.
   */
  test('no aria-readonly on hosts whose roles forbid it', () => {
    for (const editable of [true, false]) {
      const editor = mount(
        [
          block({ id: 'h', type: 'heading1', content: [{ text: 'Title' }] }),
          block({ id: 'p', content: [{ text: 'Body' }] }),
          block({ id: 'q', type: 'quote', content: [{ text: 'Quoted' }] }),
        ],
        { editable },
      );

      expect(
        editor.element.querySelectorAll('[aria-readonly]'),
        `editable: ${editable}`,
      ).toHaveLength(0);
    }
  });

  test('contenteditable still says whether the field takes input', () => {
    expect(
      mount([block({ content: [{ text: 'x' }] })], { editable: false })
        .element.querySelector('.neditor-block__content')
        ?.getAttribute('contenteditable'),
    ).toBe('false');
  });

  test('the root carries a role that permits the name it is given', () => {
    const editor = mount([block({})], { label: 'Article body' });

    expect(editor.element.getAttribute('aria-label')).toBe('Article body');
    // `generic` -- a div with no role -- prohibits aria-label outright.
    expect(editor.element.getAttribute('role')).toBe('group');
  });

  test("destroy() takes back the role it added, and leaves the page's own", () => {
    const host = document.createElement('div');
    document.body.append(host);
    const mine = createEditor({ element: host, doc: { blocks: [block({})] } });
    mine.destroy();

    expect(host.hasAttribute('role')).toBe(false);

    host.setAttribute('role', 'application');
    const theirs = createEditor({ element: host, doc: { blocks: [block({})] } });
    theirs.destroy();

    expect(host.getAttribute('role')).toBe('application');
    host.remove();
  });
});

describe('two editors on one page do not collide in the document', () => {
  /**
   * Block ids are unique per document, and keeping them stable across a
   * published/draft pair is the point of them -- so two editors over the same
   * document emitted the same DOM `id` twice. Every `aria-labelledby` resolves
   * to the first match in the document, so the second editor's to-do announced
   * the first editor's text.
   */
  test("a to-do is named by its own text, not the other editor's", () => {
    const first = mount([
      block({ id: 'task-1', type: 'todo', checked: true, content: [{ text: 'Ship v1' }] }),
    ]);
    const second = mount([
      block({ id: 'task-1', type: 'todo', content: [{ text: 'Ship v2 instead' }] }),
    ]);

    const labelledBy = second.element
      .querySelector('.neditor-block__checkbox')!
      .getAttribute('aria-labelledby')!;
    const named = document.getElementById(labelledBy);

    expect(named).not.toBeNull();
    expect(named!.textContent).toBe('Ship v2 instead');
    expect(second.element.contains(named)).toBe(true);
    expect(first.element.contains(named)).toBe(false);
  });

  test('the page holds no duplicate ids', () => {
    mount([block({ id: 'same', content: [{ text: 'one' }] })]);
    mount([block({ id: 'same', content: [{ text: 'two' }] })]);

    const ids = [...document.querySelectorAll('[id]')].map((one) => one.id);

    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('a rejected URL is signalled by more than a colour', () => {
  /**
   * `markInvalid` set a data attribute whose only effect was a red border. A
   * screen reader was told nothing, and under forced colours the border is
   * replaced by a system colour -- so for those users the dialog simply refused
   * to close, with no reason given anywhere.
   */
  const openLink = (): { input: HTMLInputElement; popover: HTMLElement } => {
    const editor = mount([block({ id: 'p', content: [{ text: 'Hello world' }] })]);
    editor.focusRange('p', 0, 5);
    editor.openLinkEditor();
    const popover = document.querySelector<HTMLElement>('.neditor-link-editor')!;

    return { input: popover.querySelector('input')!, popover };
  };

  test('a bad URL sets aria-invalid and shows a reason', () => {
    const { input, popover } = openLink();

    expect(input.getAttribute('aria-invalid')).toBeNull();

    input.value = 'My Document.pdf';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(input.getAttribute('aria-invalid')).toBe('true');

    const described = document.getElementById(input.getAttribute('aria-describedby') ?? '');

    expect(described, 'the input must point at a message that exists').not.toBeNull();
    expect(described!.hidden).toBe(false);
    expect(described!.textContent?.length).toBeGreaterThan(0);
    expect(popover.hidden, 'and the dialog stays open for a correction').toBe(false);
  });

  test('reopening the dialog clears the rejection', () => {
    const editor = mount([block({ id: 'p', content: [{ text: 'Hello world' }] })]);
    editor.focusRange('p', 0, 5);
    editor.openLinkEditor();

    // This editor's own portal. Querying the document would find the first
    // dialog on the page, which is a different editor's in a shared suite.
    const input = document.querySelectorAll<HTMLInputElement>('.neditor-link-editor input')[
      document.querySelectorAll('.neditor-link-editor').length - 1
    ]!;

    input.value = 'not a url';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(input.getAttribute('aria-invalid')).toBe('true');

    editor.focusRange('p', 6, 11);
    editor.openLinkEditor();

    expect(input.getAttribute('aria-invalid')).toBeNull();
    // No description at all, rather than one pointing at a hidden message:
    // description computation follows a reference into a hidden node.
    expect(input.hasAttribute('aria-describedby')).toBe(false);
  });

  test('typing a correction clears the rejection, in the link and the image editor', () => {
    // UI-8: the message and aria-invalid stood while the corrected URL was
    // typed, so every keystroke of the fix was announced as invalid.
    const { input } = openLink();

    input.value = 'not a url';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const message = document.getElementById(input.getAttribute('aria-describedby') ?? '')!;

    input.value = 'https://example.com';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(message.hidden).toBe(true);

    const editor = mount([block({ id: 'img', type: 'image', src: 'https://a.test/x.png' })]);
    editor.element.querySelector<HTMLElement>('.neditor-image__trigger')!.click();
    const dialogs = document.querySelectorAll('.neditor-image-editor');
    const src = dialogs[dialogs.length - 1]!.querySelector<HTMLInputElement>('input')!;

    src.value = 'javascript:alert(1)';
    src.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(src.getAttribute('aria-invalid')).toBe('true');

    src.value = 'https://a.test/y.png';
    src.dispatchEvent(new Event('input', { bubbles: true }));
    expect(src.getAttribute('aria-invalid')).toBeNull();
    expect(src.hasAttribute('aria-describedby')).toBe(false);
  });

  test('a field that was never rejected has no description to read', () => {
    const { input } = openLink();

    expect(input.hasAttribute('aria-describedby')).toBe(false);
  });

  test('the image popover names its error only while it is shown', () => {
    const editor = mount([block({ type: 'image' })]);
    editor.element
      .querySelector<HTMLElement>('.neditor-image__placeholder')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const popovers = document.querySelectorAll<HTMLElement>('.neditor-image-editor');
    const src = popovers[popovers.length - 1]!.querySelector<HTMLInputElement>('input')!;

    expect(src.hasAttribute('aria-describedby')).toBe(false);

    src.value = 'javascript:alert(1)';
    src.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    const described = document.getElementById(src.getAttribute('aria-describedby') ?? '');
    expect(src.getAttribute('aria-invalid')).toBe('true');
    expect(described?.hidden).toBe(false);

    // Reopened, the rejection is gone, and so is the description naming it.
    src.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    editor.element
      .querySelector<HTMLElement>('.neditor-image__placeholder')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(src.getAttribute('aria-invalid')).toBeNull();
    expect(src.hasAttribute('aria-describedby')).toBe(false);
  });

  test('forced colours restate the rejection, which they previously dropped', () => {
    expect(NEDITOR_STYLES).toMatch(
      /forced-colors: active[\s\S]*neditor-link-editor__input\[data-invalid='true'\]/,
    );
    expect(NEDITOR_STYLES).toMatch(/forced-colors: active[\s\S]*neditor-link-editor__error/);
  });
});

describe('TeX the renderer refused is said aloud when it is applied', () => {
  /**
   * The equation popover named its error as the field's description, added
   * while typing. Enter leaves focus in the field, so a description that
   * appears there is never read, and there was no live region: applying TeX
   * the renderer refused said nothing at all. Applying always closes this
   * dialog (refused TeX is written as source), so an alert inside it would be
   * hidden in the same tick; it has to be somewhere that outlives the close.
   */
  const refusing = (): HTMLInputElement => {
    const editor = mount([block({ id: 'p', content: [{ text: 'ab' }] })], {
      renderMath: () => {
        throw new Error('ParseError');
      },
    });
    editor.focusRange('p', 1, 1);
    editor.openMathEditor();

    return document.querySelector<HTMLInputElement>('.neditor-math-editor input')!;
  };

  /** Alerts carrying the refusal, among those a reader could still hear. */
  const spoken = (): HTMLElement[] =>
    [...document.querySelectorAll<HTMLElement>('[role="alert"]')].filter(
      (alert) =>
        alert.textContent === DEFAULT_LABELS.mathError &&
        alert.closest('[hidden], [aria-hidden="true"]') === null,
    );

  const type = (field: HTMLInputElement, tex: string): void => {
    field.value = tex;
    field.dispatchEvent(new Event('input'));
  };

  test('destroying the editor takes the alert with it, wherever the portals live', () => {
    // It sits beside the dialog, outside it, so tearing the dialog down does
    // not remove it on its own.
    for (const shadow of [false, true]) {
      const host = document.createElement('div');
      document.body.append(host);
      const root = shadow ? host.attachShadow({ mode: 'open' }) : document.body;
      const mountPoint = document.createElement('div');
      root.append(mountPoint);
      const editor = createEditor({
        element: mountPoint,
        doc: { blocks: [block({ id: 'p', content: [{ text: 'ab' }] })] },
        renderMath: () => {
          throw new Error('ParseError');
        },
      });
      // Registered like every other editor here, so a failing assertion
      // still leaves `afterEach` to destroy it.
      editors.push(editor);
      editor.focusRange('p', 1, 1);
      editor.openMathEditor();

      expect(root.querySelectorAll('.neditor-math-editor ~ [role="alert"]')).toHaveLength(1);

      editor.destroy();

      expect(root.querySelectorAll('[role="alert"].neditor-live-region')).toHaveLength(0);
      host.remove();
    }
  });

  test('Enter on refused TeX fills an alert that survives the dialog closing', () => {
    const field = refusing();
    type(field, '\\frac{');

    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(document.querySelector<HTMLElement>('.neditor-math-editor')!.hidden).toBe(true);
    expect(spoken()).toHaveLength(1);
  });

  test('so does Apply', () => {
    const field = refusing();
    type(field, '\\frac{');

    document
      .querySelector<HTMLButtonElement>('.neditor-math-editor .neditor-link-editor__button')!
      .click();

    expect(document.querySelector<HTMLElement>('.neditor-math-editor')!.hidden).toBe(true);
    expect(spoken()).toHaveLength(1);
  });

  test('not on every keystroke: typing refused TeX announces nothing', () => {
    const field = refusing();

    type(field, '\\');
    type(field, '\\fr');
    type(field, '\\frac{');

    expect(spoken()).toHaveLength(0);
  });

  test('TeX that drew applies silently, and reopening takes a stale refusal back', () => {
    const editor = mount([block({ id: 'p', content: [{ text: 'ab' }] })], {
      renderMath: (tex: string) => {
        if (tex.includes('{') && !tex.includes('}')) {
          throw new Error(tex);
        }

        return tex;
      },
    });
    const field = (): HTMLInputElement =>
      document.querySelector<HTMLInputElement>('.neditor-math-editor input')!;
    const enter = (): void => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    };

    editor.focusRange('p', 1, 1);
    editor.openMathEditor();
    type(field(), 'x^2');
    enter();
    expect(spoken()).toHaveLength(0);

    editor.focusRange('p', 0, 0);
    editor.openMathEditor();
    type(field(), '\\frac{');
    enter();
    expect(spoken()).toHaveLength(1);

    editor.focusRange('p', 0, 0);
    editor.openMathEditor();
    expect(spoken()).toHaveLength(0);
  });
});

describe('a to-do says what it just became', () => {
  test('checking one announces, as every sibling state change does', () => {
    const editor = mount([block({ id: 't', type: 'todo', content: [{ text: 'Buy milk' }] })]);
    const live = editor.element.querySelector('[aria-live]')!;

    editor.toggleTodo('t');

    expect(live.textContent?.length).toBeGreaterThan(0);
    const checked = live.textContent;

    editor.toggleTodo('t');

    expect(live.textContent).not.toBe(checked);
  });
});

describe('the root takes a role only where there is none to take', () => {
  /**
   * A bare `<div>` has the `generic` role, which prohibits an accessible name
   * -- that is why the root needs one at all. Writing `role="group"`
   * unconditionally threw away the implicit role of any semantic element a host
   * mounted into.
   */
  test.each(['main', 'section', 'article', 'nav', 'form', 'aside'])(
    'a <%s> host keeps its own role',
    (tag) => {
      const host = document.createElement(tag);
      document.body.append(host);
      const editor = createEditor({ element: host, doc: { blocks: [block({})] } });

      expect(host.hasAttribute('role')).toBe(false);

      editor.destroy();
      host.remove();
    },
  );

  test.each(['div', 'span'])('a <%s> host gets one, because it has none', (tag) => {
    const host = document.createElement(tag);
    document.body.append(host);
    const editor = createEditor({ element: host, doc: { blocks: [block({})] } });

    expect(host.getAttribute('role')).toBe('group');

    editor.destroy();

    expect(host.hasAttribute('role')).toBe(false);
    host.remove();
  });
});

describe('a mount with no implicit role gets one, whatever its tag', () => {
  /**
   * Listing the generic elements was the wrong way round: it withheld the role
   * from anything not on the list, including a custom element -- which is
   * exactly the mount a web component uses, and which has no implicit role
   * either. The list names the elements that *have* a role worth keeping.
   */
  // Not <label>: an earlier version of this test asserted it should be named,
  // which was wrong -- a label has real semantics, and the describe below says
  // so. It was on the list because the finding that prompted the change cited
  // it as a custom-element-like mount, and I took that at face value.
  test.each(['div', 'span', 'my-editor'])('a <%s> host is named', (tag) => {
    const host = document.createElement(tag);
    document.body.append(host);
    const editor = createEditor({ element: host, doc: { blocks: [block({})] } });

    expect(host.getAttribute('role'), `<${tag}> has no implicit role to lose`).toBe('group');

    editor.destroy();
    host.remove();
  });

  test.each(['main', 'section', 'article', 'nav', 'form', 'aside', 'blockquote'])(
    'a <%s> host keeps the role it already has',
    (tag) => {
      const host = document.createElement(tag);
      document.body.append(host);
      const editor = createEditor({ element: host, doc: { blocks: [block({})] } });

      expect(host.hasAttribute('role')).toBe(false);

      editor.destroy();
      host.remove();
    },
  );
});

describe('the role is added only where the element really has none', () => {
  /**
   * Listing the generic elements withheld the role from custom elements, which
   * have none either. Inverting the list -- naming the semantic tags to skip --
   * then stamped `role="group"` onto everything absent from a hand-written set,
   * including a `<td>`, which is a legal mount and whose cell semantics the
   * role destroys. The complement of a hand-written list is unbounded; the
   * rule has to name what it means.
   */
  const roleOf = (element: HTMLElement): string | null => {
    document.body.append(element);
    const editor = createEditor({ element, doc: { blocks: [block({})] } });
    const role = element.getAttribute('role');
    editor.destroy();
    element.remove();

    return role;
  };

  test.each(['div', 'span'])('a <%s> gets one', (tag) => {
    expect(roleOf(document.createElement(tag))).toBe('group');
  });

  test('so does a custom element, which has no implicit role either', () => {
    expect(roleOf(document.createElement('my-editor'))).toBe('group');
  });

  /** A `<td>` is only a cell inside a table, so it is given one. */
  const roleInContext = (tag: string): string | null => {
    const element = document.createElement(tag);

    if (tag !== 'td' && tag !== 'th') {
      return roleOf(element);
    }

    const table = document.createElement('table');
    const row = document.createElement('tr');
    row.append(element);
    table.append(row);
    document.body.append(table);
    const editor = createEditor({ element, doc: { blocks: [block({})] } });
    const role = element.getAttribute('role');
    editor.destroy();
    table.remove();

    return role;
  };

  test.each(['td', 'th', 'dd', 'dt', 'dl', 'p', 'summary', 'details', 'output', 'label'])(
    'a <%s> keeps its own semantics',
    (tag) => {
      expect(roleInContext(tag)).toBeNull();
    },
  );

  test.each(['main', 'section', 'article', 'nav', 'form', 'aside', 'blockquote'])(
    'and so does a <%s>',
    (tag) => {
      expect(roleOf(document.createElement(tag))).toBeNull();
    },
  );
});

describe('a full-page mount is named too', () => {
  /**
   * HTML-AAM maps `<body>` to `generic`, which prohibits `aria-label` -- so a
   * full-page editor mounted on it had a name the browser discarded, the exact
   * failure the role exists to prevent for a bare `<div>`. It is the one
   * plausible mount among the generic elements the predicate does not list;
   * the rest (`<pre>`, `<b>`, `<a>` without an href) are left out on purpose,
   * and the comment on `hasGenericRole` says why.
   */
  test('mounting on document.body still produces an accessible name', () => {
    const editor = createEditor({
      element: document.body,
      label: 'My notes',
      doc: { blocks: [block({})] },
    });

    expect(document.body.getAttribute('aria-label')).toBe('My notes');
    expect(document.body.getAttribute('role'), 'generic prohibits the name').toBe('group');

    editor.destroy();

    expect(document.body.hasAttribute('role')).toBe(false);
    expect(document.body.hasAttribute('aria-label')).toBe(false);
  });
});
