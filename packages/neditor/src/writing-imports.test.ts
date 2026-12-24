// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block } from './index.ts';
import {
  blocksFromHtml,
  blocksFromMarkdown,
  blocksToHtml,
  createEditor,
  normalizeDocument,
  toMarkdown,
  validateDocument,
} from './index.ts';
import type { NEditor } from './index.ts';
import { DEFAULT_LABELS } from './labels.ts';
import { FormatToolbar } from './ui/format-toolbar.ts';
import { matchInputRule } from './input/input-rules.ts';
import { getSelectionEnds, setSelectionRange } from './view/selection.ts';
import { LINEAR, growth } from './test-timing.ts';

/** What a writer brings in from a blog, GitHub, Obsidian or a chat, and what it lost. */

/** A block without its id, or the fields it has no value for. */
const read = (markdown: string): Array<Omit<Block, 'id'>> =>
  normalizeDocument({ blocks: blocksFromMarkdown(markdown) }).blocks.map(
    ({ id: _id, ...block }) => block,
  );
const p = (content: Block['content'], depth = 0) => ({ type: 'paragraph', depth, content });
const again = (markdown: string): string => toMarkdown({ blocks: blocksFromMarkdown(markdown) });

const editors: NEditor[] = [];

function mount(blocks: Array<Partial<Block>>, options: { editable?: boolean } = {}): NEditor {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createEditor({ element, doc: { blocks: blocks as Block[] }, ...options });
  editors.push(editor);

  return editor;
}

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }

  document.body.replaceChildren();
});

describe('front matter', () => {
  const POST = '---\ntitle: Hi\ntags: [a, b]\n---\n\n# Head';

  test('is one code block, and goes back as it was', () => {
    expect(read(POST)).toEqual([
      {
        type: 'code',
        depth: 0,
        language: 'frontmatter',
        content: [{ text: 'title: Hi\ntags: [a, b]' }],
      },
      { type: 'heading1', depth: 0, content: [{ text: 'Head' }] },
    ]);
    expect(again(POST)).toBe(POST);
  });

  test.each([
    ['prose under a divider', '---\nHello there\n---'],
    ['a blank line under it', '---\n\ntitle: x\n\n---'],
    ['nothing closes it', '---\ntitle: x\n\ntext'],
    ['prose before the closer', '---\nnote: x\nHello there\n---'],
    ['not at the top', 'a\n\n---\ntitle: x\n---'],
  ])('is not read where there is none: %s', (_name, markdown) => {
    expect(read(markdown).some((block) => block.type === 'code')).toBe(false);
  });
});

describe('relative links and titles', () => {
  test('a relative link is a link, and exports as it was written', () => {
    expect(read('[a](./x.md)')).toEqual([p([{ text: 'a', link: './x.md' }])]);
    expect(again('[a](./x.md)')).toBe('[a](./x.md)');
    expect(again('[a](docs/x.md) [b](../y.md#h)')).toBe('[a](docs/x.md) [b](../y.md#h)');
  });

  test('a path is drawn as the path, not as a host', () => {
    const editor = mount([{ content: [{ text: 'a', link: 'docs/x.md' }] }]);
    expect(editor.element.querySelector('a')!.getAttribute('href')).toBe('docs/x.md');
  });

  test.each([
    'javascript:alert(1)',
    'java\nscript:alert(1)',
    '\u0001javascript:alert(1)',
    'foo:bar',
    'x:y/z',
    'data:text/html,x',
  ])('%j is still no link', (link) => {
    expect(
      normalizeDocument({ blocks: [{ content: [{ text: 'a', link }] }] as never }).blocks[0]!
        .content,
    ).toEqual([{ text: 'a' }]);
  });

  test('a title does not cost the link or the picture', () => {
    expect(read('see [a](https://a.test/x "The title") now')).toEqual([
      p([{ text: 'see ' }, { text: 'a', link: 'https://a.test/x' }, { text: ' now' }]),
    ]);
    expect(read("[a](<b c.md> 'T') [d](e.md (T))")).toEqual([
      p([{ text: 'a', link: 'b%20c.md' }, { text: ' ' }, { text: 'd', link: 'e.md' }]),
    ]);
    // An image's is shown with the picture: its caption, where it has no other.
    expect(read('![alt](/a.png "My photo")')).toEqual([
      { type: 'image', depth: 0, src: '/a.png', alt: 'alt', content: [{ text: 'My photo' }] },
    ]);
    expect(read('x ![alt](/a.png "My photo") y').map((block) => block.type)).toEqual([
      'paragraph',
      'image',
      'paragraph',
    ]);
  });

  test.each([
    '[a](b "c',
    '[a] (b "c")',
    'f(x)[0](y "z',
    '`[a](b "c")`',
    '\\[a](b "c")',
    '[a](b "c" d)',
    '[a](foo:b "c")',
    '\uFDD5 [a](foo:b "c")',
  ])('what is no link keeps its title as text: %s', (markdown) => {
    const text = read(markdown)[0]!
      .content.map((run) => run.text)
      .join('');
    expect(text).toBe(markdown.replaceAll('`', '').replace('\\[', '['));
  });

  test('a typed link still completes a host, and a path the editor holds stays one', () => {
    const editor = mount([{ id: 'a', content: [{ text: 'go', link: 'docs/x.md' }] }]);
    editor.focusRange('a', 0, 2);
    editor.setLink('example.com');
    expect(editor.getDocument().blocks[0]!.content[0]!.link).toBe('https://example.com/');

    const kept = mount([{ id: 'a', content: [{ text: 'go', link: 'docs/x.md' }] }]);
    kept.focusRange('a', 0, 2);
    kept.openLinkEditor();
    const dialog = [...document.querySelectorAll<HTMLElement>('.neditor-link-editor')].at(-1)!;
    expect(dialog.querySelector('input')!.value).toBe('docs/x.md');
    dialog.querySelector('button')!.click();
    expect(kept.getDocument().blocks[0]!.content[0]!.link).toBe('docs/x.md');
  });

  test('the validator takes what the model keeps', () => {
    const doc = (block: object) => ({ blocks: [{ id: 'a', depth: 0, content: [], ...block }] });
    expect(
      validateDocument(doc({ type: 'image', src: './a.png', alt: '', href: 'docs/x.md' })).ok,
    ).toBe(true);
    expect(
      validateDocument(doc({ type: 'image', src: './a.png', alt: '', href: 'javascript:1' })).ok,
    ).toBe(false);
  });
});

describe('linked images', () => {
  const LINKED = '[![alt](https://a.test/i.png)](https://b.test/x)';
  const image = {
    type: 'image',
    depth: 0,
    content: [],
    src: 'https://a.test/i.png',
    alt: 'alt',
    href: 'https://b.test/x',
  };

  test('keep their link from Markdown and HTML, and both ways out', () => {
    expect(read(LINKED)).toEqual([image]);
    expect(again(LINKED)).toBe(LINKED);
    expect(read(`Built by ${LINKED} here`)[1]).toEqual(image);

    const html = '<p><a href="https://b.test/x"><img src="https://a.test/i.png" alt="alt"></a></p>';
    const [block] = normalizeDocument({ blocks: blocksFromHtml(document, html) }).blocks;
    expect(block).toMatchObject(image);
    expect(blocksToHtml(document, [block!])).toContain('<a href="https://b.test/x"><img');
  });

  test('an unsafe one is no link, wherever it comes in', () => {
    expect(read('[![alt](/i.png)](javascript:alert(1))')).toEqual([
      { type: 'image', depth: 0, content: [], src: '/i.png', alt: 'alt' },
    ]);
    const unsafe = { ...image, id: 'i', href: 'javascript:alert(1)' } as unknown as Block;
    expect(normalizeDocument({ blocks: [unsafe] }).blocks[0]).not.toHaveProperty('href');
    expect(toMarkdown({ blocks: [unsafe] })).not.toContain('javascript');
    expect(blocksToHtml(document, [unsafe])).not.toContain('javascript');
  });

  test('the view draws the link, and setImage changes and clears it', () => {
    const editor = mount([{ ...image, id: 'i' } as Block]);
    const link = () => editor.element.querySelector('.neditor-image__link');
    expect(link()!.getAttribute('href')).toBe('https://b.test/x');
    expect(link()!.querySelector('img')).not.toBeNull();
    // The other fields leave it.
    editor.setImage('i', { alt: 'new' });
    expect(editor.getDocument().blocks[0]!.href).toBe('https://b.test/x');
    expect(editor.setImage('i', { href: 'javascript:alert(1)' })).toBe(false);
    expect(editor.setImage('i', { href: null })).toBe(true);
    expect(link()).toBeNull();
    expect(editor.element.querySelector('.neditor-image__frame > img')).not.toBeNull();
    expect(editor.getDocument().blocks[0]).not.toHaveProperty('href');
  });

  test('its link is a tab stop only where the picture cannot be edited', () => {
    const editor = mount([{ ...image, id: 'i' } as Block]);
    const link = editor.element.querySelector<HTMLElement>('.neditor-image__link')!;
    expect(link.tabIndex).toBe(-1);
    editor.setEditable(false);
    expect(link.tabIndex).toBe(0);
  });
});

describe('callouts from GitHub and Obsidian', () => {
  test('a GitHub alert keeps its type and its text, both ways', () => {
    const alert = '> [!WARNING]\n> Be careful.';
    expect(read(alert)).toEqual([
      { type: 'callout', depth: 0, icon: '\u26A0\uFE0F', content: [{ text: 'Be careful.' }] },
    ]);
    expect(again(alert)).toBe(alert);
  });

  test.each([
    ['NOTE', '\u2139\uFE0F'],
    ['tip', '\u{1F4A1}'],
    ['Important', '\u2757'],
    ['CAUTION', '\u{1F6D1}'],
    ['bug', '\u{1F41B}'],
    ['recipe', '\u2139\uFE0F'],
    ['\u{1F389}', '\u{1F389}'],
    ['N', 'N'],
  ])('[!%s] has the icon %s', (label, icon) => {
    expect(read(`> [!${label}] x`)[0]).toMatchObject({ type: 'callout', icon });
  });

  test('an Obsidian title is the text, and what is under it is inside', () => {
    expect(read('> [!faq]- Why?\n> Because.\n>\n> - one\n\nafter')).toEqual([
      { type: 'callout', depth: 0, icon: '\u2753', content: [{ text: 'Why?' }] },
      p([{ text: 'Because.' }], 1),
      { type: 'bulleted_list', depth: 1, content: [{ text: 'one' }] },
      p([{ text: 'after' }]),
    ]);
  });

  test('what an earlier version wrote is still read', () => {
    expect(read('> [!\u{1F4A1}] text\n\n  child')).toEqual([
      { type: 'callout', depth: 0, icon: '\u{1F4A1}', content: [{ text: 'text' }] },
      p([{ text: 'child' }], 1),
    ]);
  });

  // Each level is read by a call of its own, so what a paste nests is no
  // deeper than a document goes; past that a callout is the quote it looks like.
  test('nesting is bounded', () => {
    const deep = Array.from({ length: 40 }, (_, at) => `${'> '.repeat(at + 1)}[!N] x`).join('\n');
    const types = read(deep).map((block) => block.type);
    expect(types.slice(0, 32)).toEqual(Array.from({ length: 32 }, () => 'callout'));
    expect(types.slice(32)).not.toContain('callout');
  });
});

describe('LaTeX delimiters', () => {
  const math = (tex: string) => ({ text: '\uFFFC', math: tex });

  test('\\(…\\) and $$…$$ in a line are formulas', () => {
    expect(read('So \\(a_1 + b_2\\) and $$x*y*z$$.')).toEqual([
      p([{ text: 'So ' }, math('a_1 + b_2'), { text: ' and ' }, math('x*y*z'), { text: '.' }]),
    ]);
  });

  test('\\[…\\] on lines of its own is an equation', () => {
    const equation = { type: 'math', depth: 0, content: [{ text: '\\frac{a}{b}' }] };
    expect(read('\\[\n\\frac{a}{b}\n\\]')).toEqual([equation]);
    expect(read('\\[ \\frac{a}{b} \\]')).toEqual([equation]);
  });

  test.each([
    ['\\[note\\]', '[note]'],
    ['cost $$ and $$ more', 'cost $$ and $$ more'],
    ['a \\(b', 'a (b'],
    ['a \\\\(b\\\\)', 'a \\(b\\)'],
  ])('%s stays text', (markdown, text) => {
    expect(read(markdown)).toEqual([p([{ text }])]);
  });

  test('nor in code, an address, or a formula of its own', () => {
    expect(read('`$$x$$`')).toEqual([p([{ text: '$$x$$', marks: ['code'] }])]);
    expect(read('[t](https://a.test/\\(x\\))')).toEqual([
      p([{ text: 't', link: 'https://a.test/(x)' }]),
    ]);
    expect(read('$\\text{a \\(b\\)}$')).toEqual([p([math('\\text{a \\(b\\)}')])]);
    expect(read('$a$$b$')).toEqual([p([math('a'), math('b')])]);
  });
});

describe('subscript, superscript and highlight', () => {
  test('survive a paste, from tags and from Google Docs', () => {
    const [block] = blocksFromHtml(
      document,
      '<p>H<sub>2</sub>O x<span style="vertical-align:super">2</span> <mark>lit</mark></p>',
    );
    expect(block!.content).toEqual([
      { text: 'H' },
      { text: '2', marks: ['subscript'] },
      { text: 'O x' },
      { text: '2', marks: ['superscript'] },
      { text: ' ' },
      { text: 'lit', marks: ['highlight'] },
    ]);
  });

  // The class alone: with no layout here, the editor never shows it. The
  // whole path is pinned in `writing.spec.ts`.
  test('the toolbar offers to take one off, and only where it is', () => {
    const toggled: string[] = [];
    const toolbar = new FormatToolbar(
      document,
      { onToggleMark: (mark) => toggled.push(mark), onEditLink: () => {}, onEditMath: () => {} },
      DEFAULT_LABELS,
    );
    const button = toolbar.element.querySelector<HTMLButtonElement>('[data-mark="superscript"]')!;
    expect(button.hidden).toBe(true);
    toolbar.update({ marks: ['superscript'], link: null });
    expect(button.hidden).toBe(false);
    expect(button.getAttribute('aria-label')).toBe('Superscript');
    button.click();
    expect(toggled).toEqual(['superscript']);
    toolbar.update({ marks: ['bold'], link: null });
    expect(button.hidden).toBe(true);
    toolbar.destroy();
  });
});

describe('Tab in a code block', () => {
  const code = (text: string): NEditor =>
    mount([
      { id: 'p', content: [{ text: 'above' }] },
      { id: 'c', type: 'code', content: [{ text }] },
    ]);
  const host = (editor: NEditor) =>
    editor.element.querySelector<HTMLElement>('[data-block-id="c"] .neditor-block__content')!;
  const press = (editor: NEditor, shiftKey = false): boolean => {
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    host(editor).dispatchEvent(event);

    return event.defaultPrevented;
  };
  const textOf = (editor: NEditor): string => editor.getDocument().blocks[1]!.content[0]!.text;

  test('indents at the caret, which stays in the block', () => {
    const editor = code('if x:\n');
    editor.focus('c', 6);
    expect(press(editor)).toBe(true);
    expect(textOf(editor)).toBe('if x:\n  ');
    expect(getSelectionEnds(host(editor))).toEqual({ anchor: 8, focus: 8 });
    expect(editor.getDocument().blocks[1]!.depth).toBe(0);
    editor.undo();
    expect(textOf(editor)).toBe('if x:\n');
  });

  test('uses a tab where the block does', () => {
    const editor = code('a\n\tb\n');
    editor.focus('c', 5);
    press(editor);
    expect(textOf(editor)).toBe('a\n\tb\n\t');
  });

  test('over a range it indents each line, and Shift+Tab takes that off again', () => {
    const editor = code('a\n\nb\nc');
    editor.focus('c', 0);
    setSelectionRange(host(editor), 0, 4, true);
    expect(press(editor)).toBe(true);
    // The empty line gains no trailing space, and the range keeps its direction.
    expect(textOf(editor)).toBe('  a\n\n  b\nc');
    expect(getSelectionEnds(host(editor))).toEqual({ anchor: 8, focus: 0 });
    press(editor, true);
    expect(textOf(editor)).toBe('a\n\nb\nc');
  });

  test('Shift+Tab with nothing to take off leaves, so it is no trap', () => {
    const editor = code('  a');
    editor.focus('c', 3);
    expect(press(editor, true)).toBe(true);
    expect(textOf(editor)).toBe('a');
    expect(press(editor, true)).toBe(false);
  });
});

describe('a picture that cannot be loaded', () => {
  test.each([true, false])('says so (editable: %s)', (editable) => {
    const editor = mount([{ id: 'i', type: 'image', src: 'https://nope.test/x.png', alt: '' }], {
      editable,
    });
    const image = editor.element.querySelector('img')!;
    const message = editor.element.querySelector<HTMLElement>('.neditor-image__broken')!;
    expect(message.hidden).toBe(true);
    image.dispatchEvent(new Event('error'));
    expect(message.hidden).toBe(false);
    expect(message.textContent).toBe('This image could not be loaded');
    image.dispatchEvent(new Event('load'));
    expect(message.hidden).toBe(true);
  });

  test('another source is not called broken before it is tried', () => {
    const editor = mount([{ id: 'i', type: 'image', src: '/x.png', alt: '' }]);
    const message = editor.element.querySelector<HTMLElement>('.neditor-image__broken')!;
    editor.element.querySelector('img')!.dispatchEvent(new Event('error'));
    editor.setImage('i', { src: '/y.png' });
    expect(message.hidden).toBe(true);
  });

  test('the message is no part of what a copy of the view is read as', () => {
    const editor = mount([{ id: 'i', type: 'image', src: '/x.png', alt: 'a' }]);
    editor.element.querySelector('img')!.dispatchEvent(new Event('error'));
    const blocks = blocksFromHtml(
      document,
      editor.element.querySelector('.neditor-block')!.outerHTML,
    );
    expect(blocks.map((block) => [block.type, block.src, block.content])).toEqual([
      ['image', '/x.png', []],
    ]);
  });
});

describe('a divider typed on a phone', () => {
  // Smart punctuation makes one dash of the first two hyphens.
  test.each(['---', '\u2014-', '\u2013-'])('%s', (typed) => {
    expect(matchInputRule(typed, typed)?.type).toBe('divider');
  });

  test.each(['\u2014', '--', 'a\u2014-'])('not %s', (typed) => {
    expect(matchInputRule(typed, typed)).toBeNull();
  });
});

describe('the new readers stay linear', () => {
  test.each<[string, (n: number) => string]>([
    ['hinges with a title that never closes', (n) => '](x "'.repeat(n)],
    ['titled links', (n) => '[a](b "c") '.repeat(n)],
    ['formulas that never close', (n) => '\\(a'.repeat(n)],
    ['formulas in an open dollar', (n) => `$a ${'\\(b\\) '.repeat(n)}`],
    ['equations that never close', (n) => '\\[\n'.repeat(n)],
    ['spaces in a formula', (n) => `$$${' '.repeat(n * 4)}x$$`],
    ['a long callout', (n) => `> [!NOTE]\n${'> a\n'.repeat(n)}`],
  ])('%s', (_name, build) => {
    expect(
      growth((n) => {
        blocksFromMarkdown(build(n));
      }, 500),
    ).toBeLessThan(LINEAR);
  });
});
