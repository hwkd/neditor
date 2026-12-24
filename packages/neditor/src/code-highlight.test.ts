// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Block, CodeHighlighter, CodeToken, NEditor, NEditorOptions } from './index.ts';
import { DEFAULT_CODE_LANGUAGES, createEditor, isCodeLanguage } from './index.ts';
import { hostLength, hostText, locate, offsetAt } from './view/selection.ts';

/**
 * A host's `highlightCode`, painted by the CSS Custom Highlight API, and the
 * language picker.
 *
 * happy-dom has no such API, so `CSS.highlights`, `Highlight` and `StaticRange`
 * are stood in for here and the ranges are read back from them. That the browser paints
 * them in the theme's colours is pinned in `code.spec.ts`.
 */

const registry = new Map<string, Set<StaticRange>>();
const editors: NEditor[] = [];
const priorCss = (window as { CSS?: object }).CSS;

beforeEach(() => {
  vi.stubGlobal('CSS', { ...priorCss, highlights: registry });
  vi.stubGlobal('Highlight', class extends Set<StaticRange> {});
  vi.stubGlobal(
    'StaticRange',
    class {
      constructor(init: StaticRangeInit) {
        Object.assign(this, init);
      }
    },
  );
});

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
  vi.unstubAllGlobals();
  registry.clear();
});

const code = (id: string, text: string, over: Partial<Block> = {}): Block => ({
  id,
  type: 'code',
  depth: 0,
  content: text === '' ? [] : [{ text }],
  ...over,
});

function mount(blocks: Block[], options: Partial<NEditorOptions> = {}): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, ...options });
  editors.push(editor);

  return editor;
}

/** Every `let` as a keyword. */
const lets = (text: string): CodeToken[] =>
  [...text.matchAll(/let/g)].map((match) => ({
    start: match.index,
    end: match.index + 3,
    type: 'keyword',
  }));

const painted = (type = 'keyword'): string[] =>
  [...(registry.get(`neditor-code-${type}`) ?? [])].map((at) => {
    const range = document.createRange();
    range.setStart(at.startContainer, at.startOffset);
    range.setEnd(at.endContainer, at.endOffset);

    return range.toString();
  });

const pickerOf = (editor: NEditor): HTMLSelectElement | null =>
  editor.element.querySelector('select.neditor-block__language');

function pick(editor: NEditor, value: string): void {
  const picker = pickerOf(editor)!;
  picker.value = value;
  picker.dispatchEvent(new Event('change', { bubbles: true }));
}

function type(editor: NEditor, text: string): void {
  const host = editor.element.querySelector<HTMLElement>('code')!;
  host.textContent = text;
  host.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
}

describe('highlightCode', () => {
  test('is asked for code blocks alone, with their language, and paints its tokens', () => {
    const highlightCode = vi.fn<CodeHighlighter>(lets);
    mount(
      [
        code('a', 'let x\nlet y', { language: 'js' }),
        code('b', 'let z'),
        code('c', ''),
        { id: 'p', type: 'paragraph', depth: 0, content: [{ text: 'let it be' }] },
      ],
      { highlightCode },
    );

    expect(highlightCode.mock.calls).toEqual([
      ['let x\nlet y', { language: 'js' }],
      ['let z', { language: null }],
    ]);
    expect(painted()).toEqual(['let', 'let', 'let']);
  });

  // A live range is empty once the block is taken out and put back, and
  // nothing asked again (CB6 moves one in a browser).
  test('a block that moves keeps its colours', () => {
    const editor = mount([code('a', 'let x'), code('b', 'x')], { highlightCode: lets });
    editor.setDocument({ blocks: [code('b', 'x'), code('a', 'let x')] });
    expect(painted()).toEqual(['let']);
  });

  test('a highlighter that destroys the editor leaves no colour behind', () => {
    const made: { editor?: NEditor } = {};
    made.editor = mount([code('a', 'x')], {
      highlightCode: (text) => {
        if (text.includes('let')) made.editor?.destroy();

        return lets(text);
      },
    });
    made.editor.setDocument({ blocks: [code('a', 'let x')] });
    expect(registry.size).toBe(0);
  });

  test('leaves the text as one run in the page and in the document', () => {
    const editor = mount([code('a', 'let x')], { highlightCode: lets });

    expect(editor.element.querySelector('code')!.innerHTML).toBe('let x');
    expect(editor.getDocument().blocks[0]!.content).toEqual([{ text: 'let x' }]);
  });

  test('counts a trailing line break and an emoji as the document does', () => {
    mount([code('a', '😀\nlet\n')], {
      highlightCode: (text) => [{ start: 3, end: text.length, type: 'keyword' }],
    });

    expect(painted()).toEqual(['let\n']);
  });

  test('reads typed text again, and a language that changes', () => {
    const highlightCode = vi.fn<CodeHighlighter>(lets);
    const editor = mount([code('a', 'x')], { highlightCode });

    type(editor, 'let let');
    expect(painted()).toEqual(['let', 'let']);

    editor.setCodeLanguage('a', 'ts');
    expect(highlightCode).toHaveBeenLastCalledWith('let let', { language: 'ts' });
  });

  test('is not asked again for text it has read', () => {
    const highlightCode = vi.fn<CodeHighlighter>(lets);
    const editor = mount([code('a', 'let x'), code('b', 'let y')], { highlightCode });

    type(editor, 'let z');
    editor.setEditable(false);
    editor.setEditable(true);
    expect(highlightCode).toHaveBeenCalledTimes(3);
  });

  test('skips a token that is out of range, empty, or of no usable type', () => {
    mount([code('a', 'let x')], {
      highlightCode: () =>
        [
          { start: -1, end: 2, type: 'keyword' },
          { start: 2, end: 2, type: 'keyword' },
          { start: 4, end: 6, type: 'keyword' },
          { start: 0.5, end: 2, type: 'keyword' },
          { start: 0, end: 3, type: 'a) , body' },
          null,
          { start: 4, end: 5, type: 'punctuation' },
        ] as CodeToken[],
    });

    expect([...registry.keys()]).toEqual(['neditor-code-punctuation']);
    expect(painted('punctuation')).toEqual(['x']);
  });

  test('a throw is reported, and the block is left in one colour', () => {
    const onError = vi.fn<(error: unknown) => void>();
    const boom = new Error('boom');
    const editor = mount([code('a', 'let x')], {
      onError,
      highlightCode: (text) => {
        if (text.includes('!')) {
          throw boom;
        }

        return lets(text);
      },
    });

    type(editor, 'let !');
    expect(onError).toHaveBeenCalledWith(boom);
    expect(painted()).toEqual([]);
    type(editor, 'let ok');
    expect(painted()).toEqual(['let']);
  });

  test('a throw as the editor mounts reaches onError too', () => {
    const onError = vi.fn<(error: unknown) => void>();
    mount([code('a', 'x')], {
      onError,
      highlightCode: () => {
        throw new Error('at mount');
      },
    });

    expect(onError).toHaveBeenCalledOnce();
  });

  test('takes away its own colours only: with a block, a type, and the editor', () => {
    const first = mount([code('a', 'let a'), code('b', 'let b')], { highlightCode: lets });
    const second = mount([code('c', 'let c')], { highlightCode: lets });

    expect(painted()).toHaveLength(3);
    first.setBlockType('a', 'paragraph');
    expect(painted()).toHaveLength(2);
    first.destroy();
    expect(painted()).toHaveLength(1);
    second.destroy();
    expect(registry.size).toBe(0);
  });

  test('setHighlightCode colours what is on screen, and null takes it off', () => {
    const onChange = vi.fn<(doc: unknown) => void>();
    const editor = mount([code('a', 'let a')], { onChange });

    expect(painted()).toEqual([]);
    editor.setHighlightCode(lets);
    expect(painted()).toEqual(['let']);
    editor.setHighlightCode(null);
    expect(painted()).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
    expect(editor.canUndo).toBe(false);
  });

  test('without the API the highlighter is never asked', () => {
    vi.stubGlobal('Highlight', undefined);
    const highlightCode = vi.fn<CodeHighlighter>(lets);
    mount([code('a', 'let a')], { highlightCode });
    expect(highlightCode).not.toHaveBeenCalled();
  });
});

describe('the language picker', () => {
  test('the reset of a form around the editor keeps the language', () => {
    const form = document.createElement('form');
    const host = document.createElement('div');
    form.append(host);
    document.body.append(form);
    const editor = createEditor({
      element: host,
      doc: { blocks: [code('a', 'x', { language: 'ts' })] },
    });
    editors.push(editor);
    const chosen = (): (string | null)[] =>
      [...pickerOf(editor)!.querySelectorAll('option[selected]')].map((option) =>
        option.getAttribute('value'),
      );

    // What a reset goes back to; happy-dom's own leaves a list as it is.
    expect(chosen()).toEqual(['ts']);
    pick(editor, 'css');
    expect(chosen()).toEqual(['css']);
  });

  test('a letter on it picks a language, with blocks selected too', () => {
    const editor = mount([code('a', 'x'), code('b', 'y')]);
    editor.selectBlocks(['a', 'b']);
    const key = new KeyboardEvent('keydown', { key: 'r', bubbles: true, cancelable: true });
    pickerOf(editor)!.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
    expect(editor.getDocument().blocks.map((block) => block.id)).toEqual(['a', 'b']);
  });

  test('every default language is one a block can name', () => {
    expect(DEFAULT_CODE_LANGUAGES.filter(({ value }) => !isCodeLanguage(value))).toEqual([]);
  });

  test('shows the language and names itself, in an editable view only', () => {
    const editor = mount([code('a', 'x', { language: 'ts' })]);

    expect(pickerOf(editor)!.value).toBe('ts');
    expect(pickerOf(editor)!.getAttribute('aria-label')).toBe('Language');
    editor.setEditable(false);
    expect(pickerOf(editor)).toBeNull();
    expect(editor.element.querySelector('pre')!.hasAttribute('data-neditor-picker')).toBe(false);
    editor.setEditable(true);
    expect(pickerOf(editor)!.value).toBe('ts');
  });

  test('a choice is one undo step, and undo shows the language before it', () => {
    const onChange = vi.fn<(doc: unknown) => void>();
    const editor = mount([code('a', 'x')], { onChange });

    pick(editor, 'go');
    expect(editor.getDocument().blocks[0]!.language).toBe('go');
    expect(onChange).toHaveBeenCalledOnce();
    editor.undo();
    expect(editor.getDocument().blocks[0]!.language).toBeUndefined();
    expect(pickerOf(editor)!.value).toBe('');
    expect(editor.canUndo).toBe(false);
  });

  test('a language it does not offer is listed for its block, and not after', () => {
    const editor = mount([code('a', 'x', { language: 'zig' })]);
    const values = (): string[] => [...pickerOf(editor)!.options].map((option) => option.value);

    expect(pickerOf(editor)!.value).toBe('zig');
    pick(editor, '');
    expect(editor.getDocument().blocks[0]!.language).toBeUndefined();
    expect(values()).not.toContain('zig');
  });

  test('offers the host its own list, less what no block can name; [] draws none', () => {
    const editor = mount([code('a', 'x')], {
      codeLanguages: ['zig', { value: 'ml', label: 'OCaml' }, 'not valid'],
    });

    expect([...pickerOf(editor)!.options].map((option) => option.textContent)).toEqual([
      'Plain text',
      'zig',
      'OCaml',
    ]);
    expect(pickerOf(mount([code('a', 'x')], { codeLanguages: [] }))).toBeNull();
  });

  test('is no part of the text: nothing of it is copied or read back', () => {
    const editor = mount([code('a', 'x', { language: 'ts' })]);

    expect(editor.getMarkdown()).toBe('```ts\nx\n```');
    expect(editor.element.querySelector('code')!.contains(pickerOf(editor))).toBe(false);
  });

  test('a press on it is no gesture: its release may never come', () => {
    const editor = mount([code('a', 'let x'), code('b', 'let y')]);
    pickerOf(editor)!.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, composed: true, pointerId: 1 }),
    );
    // While a press is held, focus reaching a block leaves the selection be.
    editor.selectBlocks(['b']);
    editor.element.querySelector<HTMLElement>('code')!.focus();
    expect(editor.getSelectedBlocks()).toEqual([]);
  });
});

/**
 * A code host's text is one node per line (RT-1): Chromium matched every line
 * of one node against every range on it, so a long block painted in time
 * quadratic in its lines. That the paint is linear is measured in a browser;
 * here, that the cut changes nothing the editor reads or writes.
 */
describe('one text node per line', () => {
  const hostOf = (editor: NEditor): HTMLElement => editor.element.querySelector('code')!;
  const texts = (host: HTMLElement): string[] =>
    [...host.childNodes].map((node) => (node.nodeType === 3 ? (node as Text).data : node.nodeName));

  function caretAt(host: HTMLElement, offset: number): void {
    host.focus();
    const { node, offset: at } = locate(host, offset);
    getSelection()?.setBaseAndExtent(node, at, node, at);
  }

  function input(host: HTMLElement, inputType: string): void {
    host.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
  }

  test('each break starts a node, and the text, its offsets and the filler are as before', () => {
    const editor = mount([code('a', 'a\nbb\n\nccc\n')]);
    const host = hostOf(editor);

    expect(texts(host)).toEqual(['a', '\nbb', '\n', '\nccc', '\n', 'BR']);
    expect(hostText(host)).toBe('a\nbb\n\nccc\n');
    expect(hostLength(host)).toBe(10);
    // A line's start is inside its node, after the break.
    expect(locate(host, 2)).toEqual({ node: host.childNodes[1], offset: 1 });
    expect(offsetAt(host, host.childNodes[3]!, 1)).toBe(6);
    expect(editor.getDocument().blocks[0]!.content).toEqual([{ text: 'a\nbb\n\nccc\n' }]);
  });

  test('a token across lines is one range over their nodes', () => {
    mount([code('a', 'let a\nlet b\nlet c')], {
      highlightCode: (text) => [...lets(text), { start: 4, end: 13, type: 'string' }],
    });

    expect(painted()).toEqual(['let', 'let', 'let']);
    expect(painted('string')).toEqual(['a\nlet b\nl']);
  });

  test('typing in a line, and a deletion that joins two, are read back without a redraw', () => {
    const onChange = vi.fn<(doc: unknown) => void>();
    const editor = mount([code('a', 'let a\nlet b')], { highlightCode: lets, onChange });
    const host = hostOf(editor);
    const [first, second] = [...host.childNodes] as Text[];

    // An input that changed nothing is no edit.
    input(host, 'insertText');
    expect(onChange).not.toHaveBeenCalled();

    second!.data = '\nlet bb';
    caretAt(host, 12);
    input(host, 'insertText');
    expect(editor.getDocument().blocks[0]!.content).toEqual([{ text: 'let a\nlet bb' }]);

    second!.data = 'let bb';
    caretAt(host, 5);
    input(host, 'deleteContentBackward');
    expect(editor.getDocument().blocks[0]!.content).toEqual([{ text: 'let alet bb' }]);
    expect(painted()).toEqual(['let', 'let']);
    // The browser's nodes, not a render's.
    expect([...host.childNodes]).toEqual([first, second]);

    editor.undo();
    expect(texts(hostOf(editor))).toEqual(['let a', '\nlet bb']);
  });

  test('Enter draws the new line as a node, with the caret after its break', () => {
    const editor = mount([code('a', 'ab')]);
    const host = hostOf(editor);
    caretAt(host, 1);
    host.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );

    expect(editor.getDocument().blocks[0]!.content).toEqual([{ text: 'a\nb' }]);
    expect(texts(hostOf(editor))).toEqual(['a', '\nb']);
    expect(getSelection()?.anchorNode).toBe(hostOf(editor).childNodes[1]);
    expect(getSelection()?.anchorOffset).toBe(1);
  });

  test('only a code host is cut', () => {
    const editor = mount([
      { id: 'p', type: 'paragraph', depth: 0, content: [{ text: 'a\nb' }] },
      { id: 'q', type: 'quote', depth: 0, content: [{ text: 'a\nb' }] },
    ]);

    for (const host of editor.element.querySelectorAll<HTMLElement>('.neditor-block__content')) {
      expect(texts(host)).toEqual(['a\nb']);
    }
  });
});
