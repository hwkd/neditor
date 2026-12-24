// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block, NEditorOptions } from './index.ts';
import { createEditor } from './index.ts';
import type { NEditor } from './editor.ts';
import { DEFAULT_LABELS } from './labels.ts';
import { MATH_ATOM } from './model/rich-text.ts';
import { NEDITOR_STYLES } from './styles.ts';
import type { TableCommand } from './ui/table-toolbar.ts';
import { isAlignCommand } from './ui/table-toolbar.ts';
import type { RendererHooks } from './view/renderer.ts';
import { Renderer } from './view/renderer.ts';

/**
 * The 6 December security audit's findings in the live editor: what a stored
 * document's values, and a page's own events, reach in the page's DOM. Each
 * is written from its finding's literal input. Beside the tests that fail
 * with a fix reverted stand guards for what must still work, which pass
 * either way: they are there for the fix that goes too far.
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

function block(over: Partial<Block>): Block {
  return { id: 'b1', type: 'paragraph', depth: 0, content: [], ...over } as Block;
}

/** By position, not by a selector made from the id: these ids hold spaces. */
const hostsOf = (editor: NEditor): HTMLElement[] => [
  ...editor.element.querySelectorAll<HTMLElement>('.neditor-block__content'),
];

const ASCII_WHITESPACE = /[\t\n\f\r ]/;

describe('SUP-3: what a renderer draws for a formula stays in the formula', () => {
  /**
   * happy-dom lays nothing out and clips nothing, so no test here can see a
   * 400em square over the page's header, nor a formula dropped below its
   * line. What is pinned is the stylesheet text that every engine reads: the
   * declarations that contain the drawing, and the absence of the ones that
   * would move the baseline. The overlay and the baseline themselves are
   * checked in the real engines.
   */
  const rule = (selector: string): string => {
    const start = NEDITOR_STYLES.indexOf(`\n${selector} {`);

    expect(start, `${selector} exists`).toBeGreaterThan(-1);
    return NEDITOR_STYLES.slice(start, NEDITOR_STYLES.indexOf('}', start));
  };

  const DRAWN = '.neditor-math > .neditor-math__drawn';

  test('what is drawn in an inline formula is a box of its own under paint containment', () => {
    const body = rule(DRAWN);

    // Paint containment has no effect on a plain inline box.
    expect(body).toContain('display: inline-block;');
    // Clips, and is the containing block of absolute and fixed boxes inside.
    expect(body).toMatch(/\n\s*contain: paint;/);
  });

  test.each([
    ['a string of two elements and text', '<i>a</i>+<b>b</b>'],
    ['bare text', 'x squared'],
    ['a bare math element', '<math><mi>x</mi></math>'],
  ])('that box is the editor’s own span, whatever the renderer hands back: %s', (_, drawn) => {
    const editor = mount([block({ content: [{ text: MATH_ATOM, math: 'x' }] })], {
      renderMath: () => drawn,
    });
    const atom = editor.element.querySelector('.neditor-math')!;

    const box = atom.firstElementChild!;

    expect(atom.children).toHaveLength(1);
    expect(box.className).toBe('neditor-math__drawn');
    // One element in the box holds all of the drawing, so that the rule which
    // gives presses back to the box's children reaches bare text too.
    expect(box.childNodes).toHaveLength(1);
    expect(box.firstElementChild!.tagName).toBe('SPAN');
    expect(box.firstElementChild!.innerHTML).toBe(drawn);
  });

  test('a node the renderer hands back is put in that box, not cloned', () => {
    const node = document.createElement('b');
    const editor = mount([block({ content: [{ text: MATH_ATOM, math: 'x' }] })], {
      renderMath: () => node,
    });

    const box = node.parentElement?.parentElement;

    expect(box?.className).toBe('neditor-math__drawn');
    expect(box?.parentElement).toBe(editor.element.querySelector('.neditor-math'));
  });

  test('the source shown where nothing drew the TeX is in no such box', () => {
    const editor = mount([block({ content: [{ text: MATH_ATOM, math: 'x' }] })]);
    const atom = editor.element.querySelector('.neditor-math')!;

    expect(atom.firstElementChild!.className).toBe('neditor-math__source');
  });

  test('and keeps its baseline: no overflow, and no containment that has none', () => {
    const body = rule(DRAWN);

    // An inline-block whose overflow is not visible sits on its bottom margin
    // edge, and one under layout or size containment has no baseline at all.
    expect(body).not.toMatch(/overflow(-[xy])?:/);
    expect(body).not.toMatch(/contain:[^;]*(layout|size|content|strict)/);
  });

  test('the room it leaves for ink past a glyph box takes none in the line', () => {
    expect(rule(DRAWN)).toContain('padding: 0 0.1em;');
    expect(rule(DRAWN)).toContain('margin: 0 -0.1em;');
  });

  test('the atom itself takes no box, margin or padding of its own', () => {
    // With the ink room's padding and negative margin on the atom, Firefox
    // put End and a click past a formula that ends its block in front of the
    // formula (math.spec M5b, M5d, V3, which is where this is seen; here only
    // the text is).
    const body = rule('.neditor-math');

    expect(body).not.toMatch(/\n\s*(display|margin|padding|contain|max-width)[^:]*:/);
  });

  test('it is no wider than the text it stands in, the padding counted in', () => {
    // A rule 400em wide in the line itself made the drawing that wide. The
    // editor sizes by the border box, so a bare 100% would take the padding
    // out of a formula exactly as wide as its table cell.
    expect(NEDITOR_STYLES).toMatch(
      /\n\.neditor,\n\.neditor-portal \{[^}]*\n {2}box-sizing: border-box;/,
    );
    expect(rule(DRAWN)).toContain('max-width: calc(100% + 0.2em);');
  });

  test('the room for ink takes no press: the span does not, what is drawn in it does', () => {
    // Taking presses, the tenth of an em on each side was the formula's, and
    // a click just left of one that starts its block opened its popover
    // (math.spec K3, in Chromium and WebKit, which is where that is seen).
    expect(rule(DRAWN)).toContain('pointer-events: none;');
    expect(rule(`${DRAWN} > *`)).toContain('pointer-events: auto;');
  });

  test('the clip is square: the rounded corners are the atom’s, for its hover', () => {
    expect(rule(DRAWN)).not.toContain('border-radius');
  });

  test.each(['.neditor-math-block__preview', '.neditor-math-editor__preview'])(
    '%s holds a fixed or absolutely positioned box too, and still scrolls',
    (selector) => {
      const body = rule(selector);

      // A scroller alone clips only what is positioned against something
      // inside it.
      expect(body).toMatch(/\n\s*contain: paint;/);
      expect(body).toContain('overflow-x: auto;');
    },
  );

  test('the popover’s preview, fixed over the page, is bounded in height', () => {
    expect(rule('.neditor-math-editor__preview')).toMatch(/\n\s*max-height: \d+vh;/);
  });
});

describe('RUN-P3-1: a block id is one token of a DOM id', () => {
  test('a to-do whose id holds spaces is named by its own text, not the page’s element', () => {
    const decoy = document.createElement('div');
    decoy.id = 'host-el';
    decoy.textContent = 'Delete my account';
    document.body.append(decoy);

    const editor = mount([block({ id: 'a host-el b', type: 'todo', content: [{ text: 'milk' }] })]);
    const checkbox = editor.element.querySelector<HTMLElement>('.neditor-block__checkbox')!;
    const host = hostsOf(editor)[0]!;
    const named = checkbox.getAttribute('aria-labelledby') ?? '';

    expect(named).not.toMatch(ASCII_WHITESPACE);
    expect(named).toBe(host.id);
    expect(document.getElementById(named)).toBe(host);
    // The model's id is the host's own and is not touched.
    expect(editor.getDocument().blocks[0]?.id).toBe('a host-el b');
    expect(host.closest<HTMLElement>('[data-block-id]')?.dataset.blockId).toBe('a host-el b');
  });

  test.each(['a b', 'a\tb', 'a\nb', 'a\fb', 'a\rb', ' lead', 'trail '])(
    'no ASCII whitespace of %j reaches the id',
    (id) => {
      const editor = mount([block({ id, content: [{ text: 'x' }] })]);

      expect(hostsOf(editor)[0]!.id).not.toMatch(ASCII_WHITESPACE);
    },
  );

  test('an equation’s error is its source’s description by one id', () => {
    const editor = mount([block({ id: 'eq 1', type: 'math', content: [{ text: '\\frac{' }] })], {
      renderMath: () => {
        throw new Error('ParseError');
      },
    });
    const described = hostsOf(editor)[0]!.getAttribute('aria-describedby') ?? '';

    expect(described).not.toBe('');
    expect(described).not.toMatch(ASCII_WHITESPACE);
    expect(document.getElementById(described)?.className).toBe('neditor-math-block__error');
  });

  test('no two ids share a DOM id, however one spells the other’s escape', () => {
    // `a b c` and `a%20b c` both hold a space, so only the escaped `%` parts them.
    const ids = ['a b', 'a%20b', 'a_b', '_a%20b', 'a\tb', 'a%09b', 'a%2520b', 'a b c', 'a%20b c'];
    const editor = mount(ids.map((id) => block({ id, content: [{ text: id }] })));
    const domIds = hostsOf(editor).map((host) => host.id);

    expect(new Set(domIds).size).toBe(ids.length);
  });

  test('an id with no whitespace is written exactly as it was', () => {
    const ids = ['x', 'a%20b', 'p_1', 'b:1.2', '3f2b6c1e-0000-4000-8000-000000000000', 'ß✓'];
    const editor = mount(ids.map((id) => block({ id, content: [{ text: id }] })));
    const first = hostsOf(editor)[0]!.id;
    const prefix = first.slice(0, first.length - '-x-content'.length);

    expect(prefix).toMatch(/^neditor-\d+$/);
    expect(hostsOf(editor).map((host) => host.id)).toEqual(
      ids.map((id) => `${prefix}-${id}-content`),
    );
  });
});

describe('RUN-P3-2: the picture’s source is asked about once more where it is drawn', () => {
  /**
   * Every way into the editor asks `sanitizeReadImageUrl` already, so through
   * the editor nothing reaches the renderer unasked: these hand the renderer
   * the block a path that forgot would hand it.
   */
  const hooks: RendererHooks = {
    onToggleTodo: () => {},
    onToggleCollapsed: () => {},
    onPickIcon: () => {},
    onEditImage: () => {},
    onPickLanguage: () => {},
    onHighlightError: () => {},
  };

  function draw(): { root: HTMLElement; renderer: Renderer } {
    const root = document.createElement('div');
    document.body.append(root);

    return { root, renderer: new Renderer(root, hooks, DEFAULT_LABELS) };
  }

  const image = (src: string): Block => block({ id: 'i', type: 'image', src, alt: 'a' });

  test.each([
    'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'blob:https://a.test/0000',
    'ftp:logo.png',
  ])('%s draws no picture, as an image with no source', (src) => {
    const { root, renderer } = draw();

    renderer.render([image(src)]);

    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.neditor-image__frame')).toBeNull();
    // The figure and its caption are there, as for a block with no source.
    expect(root.querySelector('figure.neditor-image figcaption')).not.toBeNull();
  });

  test('a source the rule passes is drawn as the rule returns it', () => {
    const { root, renderer } = draw();

    renderer.render([image('https://user:secret@a.test/one.png')]);

    expect(root.querySelector('img')?.getAttribute('src')).toBe('https://a.test/one.png');
  });

  test('and so is one a later render changes it to', () => {
    const { root, renderer } = draw();

    renderer.render([image('https://a.test/one.png')]);
    const drawn = root.querySelector('img')!;

    renderer.render([image('https://user:secret@a.test/two.png')]);

    // The same element: a changed picture is written into the view it has.
    expect(root.querySelector('img')).toBe(drawn);
    expect(drawn.getAttribute('src')).toBe('https://a.test/two.png');
  });

  test('a later render to a refused source takes the picture away', () => {
    const { root, renderer } = draw();

    renderer.render([image('https://a.test/one.png')]);
    renderer.render([image('data:image/svg+xml;base64,PHN2Zy8+')]);

    expect(root.querySelector('img')).toBeNull();
  });

  test.each(['https://a.test/one.png', '/media/one.png', 'data:image/png;base64,iVBORw0KGgo='])(
    'a normalized source %s is drawn as it stands',
    (src) => {
      const editor = mount([image(src)]);

      expect(editor.element.querySelector('img')?.getAttribute('src')).toBe(src);
    },
  );
});

describe('RUN-P3-6: a key or an attribute named like an inherited member finds no entry', () => {
  const MOD = { metaKey: true, ctrlKey: true };

  // The key is lower-cased before the lookup, so only an inherited member
  // whose name is all lower case could ever be found: these two.
  test.each(['constructor', '__proto__'])('Mod+%s is no mark shortcut', (key) => {
    const editor = mount([block({ content: [{ text: 'hello' }] })]);
    const host = hostsOf(editor)[0]!;
    const before = JSON.stringify(editor.getDocument());

    editor.focusRange('b1', 0, 5);
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...MOD,
    });
    host.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(JSON.stringify(editor.getDocument())).toBe(before);
  });

  test('Mod+B still is', () => {
    const editor = mount([block({ content: [{ text: 'hello' }] })]);
    const host = hostsOf(editor)[0]!;

    editor.focusRange('b1', 0, 5);
    const event = new KeyboardEvent('keydown', {
      key: 'b',
      bubbles: true,
      cancelable: true,
      ...MOD,
    });
    host.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(editor.getDocument().blocks[0]?.content).toEqual([{ text: 'hello', marks: ['bold'] }]);
  });

  test.each(['constructor', '__proto__', 'toString'])(
    'the icon picker leaves a key named %s alone',
    (key) => {
      const editor = mount([block({ type: 'callout', content: [{ text: 'note' }] })]);

      editor.element
        .querySelector<HTMLElement>('.neditor-block__icon')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));

      const swatch = document.querySelector<HTMLElement>(
        '.neditor-icon-picker .neditor-icon-picker__icon',
      )!;
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      swatch.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
    },
  );

  test('the icon picker still takes its arrows', () => {
    const editor = mount([block({ type: 'callout', content: [{ text: 'note' }] })]);

    editor.element
      .querySelector<HTMLElement>('.neditor-block__icon')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const swatch = document.querySelector<HTMLElement>(
      '.neditor-icon-picker .neditor-icon-picker__icon',
    )!;
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    });
    swatch.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  test('an alignment command is one of the three, by name', () => {
    for (const name of ['constructor', '__proto__', 'toString', 'valueOf']) {
      expect(isAlignCommand(name as TableCommand)).toBe(false);
    }

    expect(isAlignCommand('alignLeft')).toBe(true);
    expect(isAlignCommand('alignCenter')).toBe(true);
    expect(isAlignCommand('alignRight')).toBe(true);
    expect(isAlignCommand('insertRowBelow')).toBe(false);
  });
});

describe('a paste is cancelled before anything can give up', () => {
  /** A paste event that carries no clipboard, as `new Event` makes one. */
  function bare(target: HTMLElement): Event {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    target.dispatchEvent(event);

    return event;
  }

  test('with no clipboard to read, the browser’s own paste is still refused', () => {
    const editor = mount([block({ content: [{ text: 'hello' }] })]);
    const host = hostsOf(editor)[0]!;

    editor.focus('b1', 5);

    expect(bare(host).defaultPrevented).toBe(true);
    expect(editor.getDocument().blocks[0]?.content).toEqual([{ text: 'hello' }]);
  });

  test('over a block selection too', () => {
    const editor = mount([block({ content: [{ text: 'hello' }] })]);

    editor.selectBlocks(['b1']);

    expect(bare(editor.element).defaultPrevented).toBe(true);
    expect(editor.getDocument().blocks).toHaveLength(1);
  });

  test('a read-only view takes no paste and leaves the event to the page', () => {
    const editor = mount([block({ content: [{ text: 'hello' }] })], { editable: false });
    const host = hostsOf(editor)[0]!;

    expect(bare(host).defaultPrevented).toBe(false);

    const data = new DataTransfer();
    data.setData('text/plain', 'X');
    const event = new ClipboardEvent('paste', {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    host.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(editor.getDocument().blocks[0]?.content).toEqual([{ text: 'hello' }]);
  });

  test('a paste in a field of the editor’s own dialog is the field’s', () => {
    const editor = mount([block({ content: [{ text: 'hello' }] })]);

    editor.focusRange('b1', 0, 5);
    editor.openLinkEditor();

    const field = document.querySelector<HTMLInputElement>('.neditor-link-editor input')!;

    expect(field).not.toBeNull();
    expect(bare(field).defaultPrevented).toBe(false);
  });
});

describe('BRW-2: the browser’s own link command writes nothing into a host', () => {
  function beforeInput(host: HTMLElement, inputType: string): boolean {
    const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true });
    host.dispatchEvent(event);

    return event.defaultPrevented;
  }

  test('insertLink is refused', () => {
    const editor = mount([block({ content: [{ text: 'hello' }] })]);
    const host = hostsOf(editor)[0]!;

    editor.focusRange('b1', 0, 5);

    expect(beforeInput(host, 'insertLink')).toBe(true);
    expect(editor.getDocument().blocks[0]?.content).toEqual([{ text: 'hello' }]);
  });

  // What the editor leaves to the browser and reads back from the DOM.
  test.each([
    'formatBold',
    'formatItalic',
    'insertParagraph',
    'insertLineBreak',
    'insertReplacementText',
  ])('%s is still the browser’s', (inputType) => {
    const editor = mount([block({ content: [{ text: 'hello' }] })]);
    const host = hostsOf(editor)[0]!;

    editor.focus('b1', 5);

    expect(beforeInput(host, inputType)).toBe(false);
  });
});
