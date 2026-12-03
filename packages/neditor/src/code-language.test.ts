// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block } from './index.ts';
import {
  MAX_CODE_LANGUAGE_LENGTH,
  blocksFromHtml,
  blocksFromMarkdown,
  blocksToHtml,
  createEditor,
  isCodeLanguage,
  normalizeDocument,
  toMarkdown,
  validateDocument,
} from './index.ts';
import type { NEditor } from './editor.ts';
import { setBlockType, setCodeLanguage } from './model/document.ts';

/**
 * A code block can name the language its text is written in (`language`):
 * the model, both serializers both ways, the validator and the editor.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

const code = (id: string, text: string, over: Partial<Block> = {}): Block => ({
  id,
  type: 'code',
  depth: 0,
  content: [{ text }],
  ...over,
});

function mount(blocks: Block[], editable = true): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, editable });
  editors.push(editor);

  return editor;
}

const label = (editor: NEditor): string | undefined =>
  editor.element.querySelector<HTMLElement>('.neditor-block__pre')?.dataset.neditorCodeLabel;

const languages = (blocks: readonly Block[]): (string | undefined)[] =>
  blocks.map((block) => block.language);

describe('isCodeLanguage', () => {
  test('takes the identifiers the highlighters use, up to the limit', () => {
    for (const name of ['ts', 'c++', 'c#', 'objective-c', 'F#', 'vb.net', 'shell_session']) {
      expect(isCodeLanguage(name)).toBe(true);
    }

    expect(isCodeLanguage('x'.repeat(MAX_CODE_LANGUAGE_LENGTH))).toBe(true);
  });

  test('refuses what a fence, a class or an attribute would have to escape', () => {
    for (const name of [
      '',
      'x'.repeat(MAX_CODE_LANGUAGE_LENGTH + 1),
      'a b',
      'a`b',
      '<x>',
      '{.ts}',
      'é',
    ]) {
      expect(isCodeLanguage(name)).toBe(false);
    }

    expect(isCodeLanguage(5)).toBe(false);
    expect(isCodeLanguage(null)).toBe(false);
  });
});

describe('the model', () => {
  test('normalizeDocument keeps a language a code block can name, and nothing else', () => {
    const { blocks } = normalizeDocument({
      blocks: [
        code('a', 'x', { language: 'ts' }),
        code('b', 'x', { language: 'no spaces' }),
        code('c', 'x', { language: 7 as unknown as string }),
        { id: 'd', type: 'paragraph', depth: 0, content: [], language: 'ts' },
      ],
    });

    expect(languages(blocks)).toEqual(['ts', undefined, undefined, undefined]);
    expect(blocks.map((block) => 'language' in block)).toEqual([true, false, false, false]);
  });

  test('setBlockType drops the language with the code block, and keeps it on code', () => {
    const blocks = [code('a', 'x', { language: 'ts' })];

    expect('language' in setBlockType(blocks, 'a', 'paragraph')[0]!).toBe(false);
    expect(setBlockType(blocks, 'a', 'code')[0]?.language).toBe('ts');
  });

  test('setCodeLanguage names one, names none, and hands back the very block for no change', () => {
    const blocks = [code('a', 'x'), { ...code('b', 'y'), type: 'paragraph' as const }];
    const named = setCodeLanguage(blocks, 'a', 'py');

    expect(named[0]?.language).toBe('py');
    expect(setCodeLanguage(named, 'a', 'py')[0]).toBe(named[0]);
    expect('language' in setCodeLanguage(named, 'a', null)[0]!).toBe(false);
    expect(setCodeLanguage(blocks, 'b', 'py')[1]).toBe(blocks[1]);
  });
});

describe('Markdown', () => {
  test('the language is the fence’s info string, both ways', () => {
    const blocks = [code('a', 'let x = 1;', { language: 'ts' }), code('b', 'plain')];
    const written = toMarkdown({ blocks });

    expect(written).toBe('```ts\nlet x = 1;\n```\n\n```\nplain\n```');
    expect(languages(blocksFromMarkdown(written))).toEqual(['ts', undefined]);
  });

  test('a nested fence writes it too, and a tilde fence reads it', () => {
    const written = toMarkdown({
      blocks: [
        { id: 'l', type: 'bulleted_list', depth: 0, content: [{ text: 'item' }] },
        code('a', 'x', { depth: 1, language: 'c++' }),
      ],
    });

    expect(written).toContain('  ```c++\n  x\n  ```');
    expect(languages(blocksFromMarkdown(written))).toEqual([undefined, 'c++']);
    expect(languages(blocksFromMarkdown('~~~rust\nfn main() {}\n~~~'))).toEqual(['rust']);
  });

  test('only the first word of the info string, unescaped, and only a language a block can name', () => {
    const read = (fence: string): (string | undefined)[] =>
      languages(blocksFromMarkdown(`${fence}\nx\n\`\`\``));

    expect(read('```ts title="a.ts"')).toEqual(['ts']);
    expect(read('```  py  ')).toEqual(['py']);
    expect(read('```c\\+\\+')).toEqual(['c++']);
    expect(read('```{.ts}')).toEqual([undefined]);
    expect(read(`\`\`\`${'x'.repeat(MAX_CODE_LANGUAGE_LENGTH + 1)}`)).toEqual([undefined]);
  });

  test('an unclosed fence keeps its language', () => {
    expect(languages(blocksFromMarkdown('```go\npackage main'))).toEqual(['go']);
  });
});

describe('HTML', () => {
  test('the writer marks the <code> with a language- class, which the reader reads back', () => {
    const html = blocksToHtml(document, [code('a', 'x', { language: 'ts' }), code('b', 'y')]);

    expect(html).toContain('<code class="language-ts">x</code>');
    expect(html).toContain('<code>y</code>');
    expect(languages(blocksFromHtml(document, html))).toEqual(['ts', undefined]);
  });

  test('the reader takes the spellings the common highlighters write', () => {
    const read = (html: string): (string | undefined)[] =>
      languages(blocksFromHtml(document, html));

    expect(read('<pre class="language-py"><code>x</code></pre>')).toEqual(['py']);
    expect(read('<pre><code class="hljs language-js">x</code></pre>')).toEqual(['js']);
    expect(read('<pre class="lang-rb">x</pre>')).toEqual(['rb']);
    expect(read('<pre data-language="rust"><code>x</code></pre>')).toEqual(['rust']);
    expect(read('<div class="highlight highlight-source-go"><pre>x</pre></div>')).toEqual(['go']);
  });

  test('it refuses a name a code block cannot hold, and names nothing a page did not', () => {
    const read = (html: string): (string | undefined)[] =>
      languages(blocksFromHtml(document, html));

    expect(read(`<pre><code class="language-${'x'.repeat(40)}">x</code></pre>`)).toEqual([
      undefined,
    ]);
    expect(read('<pre data-language="a&quot;b"><code>x</code></pre>')).toEqual([undefined]);
    expect(read('<pre class="shiki"><code>x</code></pre>')).toEqual([undefined]);
  });

  test('a page wrapper’s locale names no language: only GitHub’s class is read around the <pre>', () => {
    const read = (html: string): (string | undefined)[] =>
      languages(blocksFromHtml(document, html));

    expect(read('<div class="lang-ko"><pre>x</pre></div>')).toEqual([undefined]);
    expect(read('<article data-language="fr"><pre>x</pre></article>')).toEqual([undefined]);
    expect(read('<div class="language-en"><pre><code>x</code></pre></div>')).toEqual([undefined]);
    expect(read('<div class="lang-ko highlight-source-go"><pre>x</pre></div>')).toEqual(['go']);
  });

  test('a name it refuses does not hide one it takes further out', () => {
    const read = (html: string): (string | undefined)[] =>
      languages(blocksFromHtml(document, html));

    expect(read('<pre data-language="a&quot;b"><code class="language-ts">x</code></pre>')).toEqual([
      'ts',
    ]);
    expect(
      read(`<pre class="language-${'x'.repeat(40)}"><code class="language-ts">x</code></pre>`),
    ).toEqual(['ts']);
  });
});

describe('the validator', () => {
  test('a language on a code block passes; one it cannot name, or on another block, fails', () => {
    expect(validateDocument({ blocks: [code('a', 'x', { language: 'ts' })] }).ok).toBe(true);

    const bad = validateDocument({ blocks: [code('a', 'x', { language: 'a b' })] });

    expect(bad).toMatchObject({
      ok: false,
      error: { code: 'language', path: ['blocks', 0, 'language'] },
    });

    const misplaced = validateDocument({
      blocks: [{ id: 'p', type: 'paragraph', depth: 0, content: [], language: 'ts' }],
    });

    expect(misplaced).toMatchObject({ ok: false, error: { code: 'unknown_field' } });
  });
});

describe('the editor', () => {
  test('the corner label is the language, or the word for code', () => {
    const editor = mount([code('a', 'x', { language: 'ts' })]);

    expect(label(editor)).toBe('ts');
    expect(editor.setCodeLanguage('a', null)).toBe(true);
    expect(label(editor)).toBe('code');
    expect(editor.setCodeLanguage('a', 'py')).toBe(true);
    expect(label(editor)).toBe('py');
  });

  test('setCodeLanguage is one undo step and one change; the same language is neither', () => {
    const editor = mount([code('a', 'x')]);
    let changes = 0;
    editor.on('change', () => {
      changes += 1;
    });

    expect(editor.setCodeLanguage('a', 'ts')).toBe(true);
    expect(editor.getDocument().blocks[0]?.language).toBe('ts');
    expect(changes).toBe(1);

    expect(editor.setCodeLanguage('a', 'ts')).toBe(true);
    expect(changes).toBe(1);

    expect(editor.undo()).toBe(true);
    expect('language' in editor.getDocument().blocks[0]!).toBe(false);
    expect(editor.redo()).toBe(true);
    expect(editor.getDocument().blocks[0]?.language).toBe('ts');

    expect(editor.setCodeLanguage('a', '')).toBe(true);
    expect('language' in editor.getDocument().blocks[0]!).toBe(false);
  });

  test('it refuses a block that is no code block, a language it cannot name, and a read-only view', () => {
    const editor = mount([code('a', 'x'), { id: 'p', type: 'paragraph', depth: 0, content: [] }]);

    expect(editor.setCodeLanguage('p', 'ts')).toBe(false);
    expect(editor.setCodeLanguage('a', 'a b')).toBe(false);
    expect(editor.setCodeLanguage('gone', 'ts')).toBe(false);
    expect(editor.canUndo).toBe(false);

    const locked = mount([code('a', 'x')], false);

    expect(locked.setCodeLanguage('a', 'ts')).toBe(false);
    expect(locked.getDocument().blocks[0]?.language).toBeUndefined();
  });

  test('the view carries the language for the clipboard reader', () => {
    const editor = mount([code('a', 'x', { language: 'ts' }), code('b', 'y')]);
    // The view's own code blocks; the live region beside them reads as text.
    const read = (): (string | undefined)[] =>
      languages(
        blocksFromHtml(document, editor.element.outerHTML).filter((block) => block.type === 'code'),
      );

    expect(read()).toEqual(['ts', undefined]);

    editor.setCodeLanguage('a', null);

    expect(read()).toEqual([undefined, undefined]);
  });

  test('a language the page wrote on a view block is read only where a block can hold it', () => {
    const editor = mount([code('a', 'x', { language: 'ts' })]);
    const root = editor.element.querySelector<HTMLElement>('.neditor-block');

    root?.setAttribute('data-code-language', 'a b');

    const read = blocksFromHtml(document, editor.element.outerHTML).filter(
      (block) => block.type === 'code',
    );

    expect(languages(read)).toEqual([undefined]);
  });

  test('getMarkdown writes the fence’s language', () => {
    const editor = mount([code('a', 'x', { language: 'sql' })]);

    expect(editor.getMarkdown()).toBe('```sql\nx\n```');
  });
});
