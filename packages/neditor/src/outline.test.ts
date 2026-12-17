// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { Block, BlockType, NEditor } from './index.ts';
import { blocksFromHtml, blocksToHtml, createEditor, headingOutline } from './index.ts';
import { LINEAR, growth } from './test-timing.ts';

/** Headings as a table of contents lists them, the ids HTML gives them, and links to them. */

const block = (id: string, type: BlockType, text: string, over: Partial<Block> = {}): Block => ({
  id,
  type,
  depth: 0,
  content: text === '' ? [] : [{ text }],
  ...over,
});

const slugs = (...texts: string[]): string[] =>
  headingOutline(texts.map((text, at) => block(`h${at}`, 'heading2', text))).map(
    (entry) => entry.slug,
  );

describe('headingOutline', () => {
  test('lists every heading with its level, and nothing else', () => {
    expect(
      headingOutline([
        block('a', 'heading1', 'Guide'),
        block('b', 'paragraph', 'Text'),
        block('c', 'toggle', 'More', { collapsed: true }),
        block('d', 'heading6', ' Fine\nprint ', { depth: 1 }),
      ]),
    ).toEqual([
      { id: 'a', level: 1, text: 'Guide', slug: 'guide' },
      { id: 'd', level: 6, text: 'Fine print', slug: 'fine-print' },
    ]);
  });

  test('slugs follow the rule GitHub uses', () => {
    expect(
      slugs('Install & run: v2.0!', 'Über uns', '安装 指南', 'snake_case — dash', '🎉'),
    ).toEqual(['install--run-v20', 'über-uns', '安装-指南', 'snake_case--dash', 'section']);
  });

  test('a number that is no digit is taken out, as GitHub takes it', () => {
    expect(
      headingOutline(
        ['H₂O', 'C² area', '½ cup', 'Part Ⅳ', '١٢'].map((value, index) => ({
          id: `n${index}`,
          type: 'heading1' as const,
          depth: 0,
          content: [{ text: value }],
        })),
      ).map((entry) => entry.slug),
    ).toEqual(['ho', 'c-area', '-cup', 'part-ⅳ', '١٢']);
  });

  test('no two headings share a slug, a numbered one of their own included', () => {
    expect(slugs('Install', 'Install', 'Install 1', 'Install')).toEqual([
      'install',
      'install-1',
      'install-1-1',
      'install-2',
    ]);
  });

  test('a formula is its TeX, and formatting is left out', () => {
    const [entry] = headingOutline([
      block('a', 'heading1', '', {
        content: [{ text: 'The ' }, { text: 'area', marks: ['bold'] }, { text: '￼', math: 'r^2' }],
      }),
    ]);

    expect(entry).toMatchObject({ text: 'The arear^2', slug: 'the-arear2' });
  });

  test('a page of identical headings is numbered in linear time', () => {
    const work = (count: number): void => {
      headingOutline(Array.from({ length: count }, (_, at) => block(`h${at}`, 'heading2', 'Same')));
    };

    expect(growth(work, 500)).toBeLessThan(LINEAR);
  });
});

describe('heading ids in HTML', () => {
  const doc = [
    block('a', 'heading1', 'Install it'),
    block('b', 'paragraph', '', {
      content: [
        { text: 'see', link: '#install-it' },
        { text: ' or ' },
        { text: 'elsewhere', link: '#footer' },
        { text: 'out', link: 'https://a.test/#install-it' },
      ],
    }),
    block('c', 'heading2', 'Install it'),
  ];

  test('are off unless asked for, the clipboard included', () => {
    expect(blocksToHtml(document, doc)).not.toContain('id=');
  });

  test('are the slugs the outline gives', () => {
    const html = blocksToHtml(document, doc, { headingIds: true });

    expect(html).toMatch(/<h1 [^>]*id="install-it"/);
    expect(html).toMatch(/<h2 [^>]*id="install-it-1"/);
    expect(html).toContain('href="#install-it"');
  });

  test('take a prefix, and so do the links that name one', () => {
    const html = blocksToHtml(document, doc, {
      headingIds: true,
      headingIdPrefix: 'user-content-',
    });

    expect(html).toMatch(/<h1 [^>]*id="user-content-install-it"/);
    expect(html).toContain('href="#user-content-install-it"');
    expect(html).toContain('href="#footer"');
    expect(html).toContain('href="https://a.test/#install-it"');
  });

  test('come back as the same blocks', () => {
    const back = blocksFromHtml(document, blocksToHtml(document, doc, { headingIds: true }));

    expect(back.map(({ type, content }) => ({ type, content }))).toEqual(
      doc.map(({ type, content }) => ({ type, content })),
    );
  });
});

describe('following a link to a heading', () => {
  const editors: NEditor[] = [];

  afterEach(() => {
    while (editors.length > 0) {
      editors.pop()?.destroy();
    }

    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  function follow(href: string, editable: boolean, over: Partial<Block>[] = []) {
    const host = document.createElement('div');
    document.body.append(host);
    const editor = createEditor({
      element: host,
      editable,
      doc: {
        blocks: [
          block('p', 'paragraph', '', { content: [{ text: 'go', link: href }] }),
          block('t', 'toggle', 'Fold', over[0]),
          block('h', 'heading2', 'Über uns', over[1]),
        ],
      },
    });
    editors.push(editor);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const scrolled: string[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this.closest<HTMLElement>('.neditor-block')?.dataset.blockId ?? '');
    });
    host
      .querySelector('a.neditor-link')
      ?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: editable }),
      );

    return { editor, open, scrolled };
  }

  test('goes there in this editor, encoded or not, rather than to a new tab', () => {
    for (const href of ['#über-uns', '#%C3%BCber-uns']) {
      const { editor, open, scrolled } = follow(href, true);

      expect(open).not.toHaveBeenCalled();
      expect(scrolled[0]).toBe('h');
      expect(editor.getSelectionState()?.blockId).toBe('h');
    }
  });

  test('read-only, it scrolls there and takes focus along, leaving no tab stop', () => {
    const { editor, open, scrolled } = follow('#über-uns', false);
    const heading = editor.element.querySelector<HTMLElement>('[data-block-id="h"] h2')!;

    expect(open).not.toHaveBeenCalled();
    expect(scrolled[0]).toBe('h');
    expect(document.activeElement).toBe(heading);
    heading.blur();
    expect(heading.hasAttribute('tabindex')).toBe(false);
  });

  test('a heading in a collapsed toggle shows the toggle, and edits nothing', () => {
    const { editor, scrolled } = follow('#über-uns', true, [{ collapsed: true }, { depth: 1 }]);

    expect(scrolled[0]).toBe('t');
    expect(editor.getDocument().blocks[1]?.collapsed).toBe(true);
  });

  test('a fragment no heading has opens as any link does', () => {
    expect(follow('#nowhere', false).open).toHaveBeenCalledOnce();
  });
});
