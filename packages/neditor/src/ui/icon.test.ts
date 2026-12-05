// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

import { createEditor } from '../index.ts';
import { DEFAULT_LABELS } from '../labels.ts';
import { FormatToolbar } from './format-toolbar.ts';
import { Gutter } from './gutter.ts';

/**
 * Under Trusted Types (`require-trusted-types-for 'script'`, Chromium) a
 * string assigned to `innerHTML` throws, and `createEditor` threw from the
 * gutter's constructor, before anything was drawn: its `+` and handle, and the
 * format toolbar's link button, were set as markup.
 *
 * happy-dom enforces no policy, so what is pinned is the artifact: building
 * them assigns no markup at all, and what they draw is node for node what that
 * markup parsed to.
 */
describe('the editor draws its icons without assigning markup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const gutter = () =>
    new Gutter(document, { onAdd() {}, onSelect() {}, onDragStart() {} }, DEFAULT_LABELS);
  const toolbar = () =>
    new FormatToolbar(
      document,
      { onToggleMark() {}, onEditLink() {}, onEditMath() {} },
      DEFAULT_LABELS,
    );

  test('nothing is assigned through innerHTML', () => {
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!;
    const assigned: string[] = [];

    vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(function (
      this: Element,
      value: string,
    ) {
      assigned.push(value);
      descriptor.set!.call(this, value);
    });

    gutter();
    toolbar();

    expect(assigned).toEqual([]);
  });

  /** What the markup parsed to, in an HTML document, as the icons were set. */
  const parsed = (markup: string): Node => {
    const template = document.createElement('template');
    template.innerHTML = markup;

    return template.content.firstChild!;
  };

  test('they draw what the markup did', () => {
    const [add, handle] = [...gutter().element.querySelectorAll('button')];
    const link = toolbar().element.querySelector('.neditor-toolbar__button--link')!;

    expect(
      add!.firstChild!.isEqualNode(
        parsed(
          '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" ' +
            'stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>',
        ),
      ),
    ).toBe(true);
    expect(
      handle!.firstChild!.isEqualNode(
        parsed(
          '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">' +
            '<circle cx="5.5" cy="3.5" r="1.4"/><circle cx="10.5" cy="3.5" r="1.4"/>' +
            '<circle cx="5.5" cy="8" r="1.4"/><circle cx="10.5" cy="8" r="1.4"/>' +
            '<circle cx="5.5" cy="12.5" r="1.4"/><circle cx="10.5" cy="12.5" r="1.4"/></svg>',
        ),
      ),
    ).toBe(true);
    expect(
      link.firstChild!.isEqualNode(
        parsed(
          '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" ' +
            'stroke-width="1.5" stroke-linecap="round"><path d="M6.5 9.5a2.5 2.5 0 0 0 3.54 0l2-2a2.5 2.5 0 0 0-3.54-3.54l-.7.7"/>' +
            '<path d="M9.5 6.5a2.5 2.5 0 0 0-3.54 0l-2 2a2.5 2.5 0 0 0 3.54 3.54l.7-.7"/></svg>',
        ),
      ),
    ).toBe(true);
    expect((add!.firstChild as Element).namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(link.childNodes).toHaveLength(1);
  });

  // The renderer's own icon, the toggle's chevron, drawn on mount with the
  // rest of the editor: a toggle threw there too.
  test('mounting an editor with a toggle assigns no markup, and the chevron is as it was', () => {
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!;
    const assigned: string[] = [];

    vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(function (
      this: Element,
      value: string,
    ) {
      assigned.push(value);
      descriptor.set!.call(this, value);
    });

    const host = document.createElement('div');
    document.body.append(host);
    const editor = createEditor({
      element: host,
      doc: { blocks: [{ id: 't', type: 'toggle', depth: 0, content: [{ text: 'Head' }] }] },
    });
    const chevron = host.querySelector('.neditor-block__chevron')!;

    expect(assigned).toEqual([]);
    expect(
      chevron.firstChild!.isEqualNode(
        parsed(
          '<svg viewBox="0 0 12 12" width="10" height="10" fill="currentColor" aria-hidden="true">' +
            '<path d="M4 2.5 8.5 6 4 9.5z"/></svg>',
        ),
      ),
    ).toBe(true);

    editor.destroy();
    host.remove();
  });
});
