import type { Block } from '@neditor/core';
import { expect, MOD, test } from '../helpers/test.ts';

const BLOCK_RULES: Array<[prefix: string, type: string, checked?: boolean]> = [
  ['# ', 'heading1'],
  ['## ', 'heading2'],
  ['### ', 'heading3'],
  ['#### ', 'heading4'],
  ['##### ', 'heading5'],
  ['###### ', 'heading6'],
  ['- ', 'bulleted_list'],
  ['* ', 'bulleted_list'],
  ['+ ', 'bulleted_list'],
  ['1. ', 'numbered_list'],
  ['1) ', 'numbered_list'],
  ['> ', 'quote'],
  ['[] ', 'todo', false],
  ['[ ] ', 'todo', false],
  // A checked box, as GitHub task-list syntax means it.
  ['[x] ', 'todo', true],
  ['```', 'code'],
];

test.describe('04 · Markdown input rules', () => {
  for (const [prefix, type, checked] of BLOCK_RULES) {
    test(`R1 typing "${prefix}" converts an empty paragraph to ${type}`, async ({ editor }) => {
      await editor.load({ doc: 'empty' });
      await editor.placeCaret('p1', 0);
      await editor.type(prefix);
      const block = (await editor.doc()).blocks[0]!;
      expect(block.type).toBe(type);
      expect(block.content).toEqual([]);
      expect((await editor.selection())?.range).toEqual({ start: 0, end: 0 });

      if (checked !== undefined) {
        expect(block.checked).toBe(checked);
      }

      await editor.type('after');
      expect((await editor.texts())[0]).toBe('after');
    });
  }

  test('R1c a typed heading of each level is drawn as its own element', async ({
    editor,
    page,
  }) => {
    for (const level of [4, 5, 6]) {
      await editor.load({ doc: 'empty' });
      await editor.placeCaret('p1', 0);
      await editor.type(`${'#'.repeat(level)} Deep`);
      const drawn = page.getByRole('heading', { level, name: 'Deep' });
      await expect(drawn).toBeVisible();
      // The stylesheet's heading weight, not the browser's bold.
      expect(await drawn.evaluate((element) => getComputedStyle(element).fontWeight)).toBe('600');
    }
  });

  test('R1b a rule keeps the text that followed the caret, formatting included', async ({
    editor,
    page,
  }) => {
    await editor.load({ doc: 'formatted' });
    await editor.placeCaret('p1', 0);
    await editor.type('# ');
    const block = (await editor.blockData('p1'))!;
    expect(block.type).toBe('heading1');
    expect(block.content).toContainEqual({ text: 'bold', marks: ['bold'] });
    await expect(page.locator('[data-block-id="p1"] h1')).toBeVisible();
  });

  // `***` fires on its trailing space: firing on the third `*` made a
  // paragraph that opens with ***bold italic*** impossible to type.
  for (const trigger of ['---', '*** ']) {
    test(`R2 "${trigger}" makes a divider and a paragraph for the caret`, async ({ editor }) => {
      await editor.load({ doc: 'empty' });
      await editor.placeCaret('p1', 0);
      await editor.type(trigger);
      const outline = await editor.outline();
      expect(outline).toEqual(['divider:', 'paragraph:']);
      await expect(editor.root.locator('hr.neditor-block__divider')).toHaveCount(1);
      const caret = await editor.selection();
      expect(caret?.blockId).toBe((await editor.ids())[1]);
      await editor.type('next');
      expect(await editor.outline()).toEqual(['divider:', 'paragraph:next']);
    });
  }

  test('R3 block rules fire only in paragraphs, never in a table cell', async ({ editor }) => {
    await editor.load({ doc: 'kitchen-sink' });
    await editor.placeCaret('qt', 0);
    await editor.type('# ');
    expect((await editor.blockData('qt'))?.type).toBe('quote');
    expect((await editor.texts())[8]).toBe('# A quote');

    await editor.placeCaret('tbl', 0, 0, { row: 1, column: 0 });
    await editor.type('# ');
    const table = (await editor.blockData('tbl'))!;
    expect(table.type).toBe('table');
    expect(table.rows?.[1]?.[0]).toEqual([{ text: '# one' }]);
  });

  test('R4 a deletion never fires a rule', async ({ editor, page }) => {
    await editor.load({ doc: 'empty' });
    await editor.placeCaret('p1', 0);
    // Typed with the space last would convert; type the text first, then the
    // prefix in front of it, so "# " exists only once the word is deleted.
    await editor.type('word');
    await editor.placeCaret('p1', 0);
    await editor.type('#');
    await page.keyboard.press('ArrowRight'); // "#w|ord"
    await page.keyboard.press('Backspace'); // "#|ord"
    await page.keyboard.press('Delete');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Delete');
    expect(await editor.outline()).toEqual(['paragraph:#']);

    // The literal case from the finding: backspacing the word after "# ".
    await editor.setDocument({
      blocks: [{ id: 'q', type: 'paragraph', depth: 0, content: [{ text: '# word' }] }],
    });
    await editor.caretAtEnd('q');

    for (let index = 0; index < 4; index += 1) {
      await page.keyboard.press('Backspace');
    }

    expect(await editor.outline()).toEqual(['paragraph:# ']);
  });

  const INLINE: Array<[typed: string, expected: object[]]> = [
    ['**b**', [{ text: 'b', marks: ['bold'] }]],
    ['__b__', [{ text: 'b', marks: ['bold'] }]],
    ['*i*', [{ text: 'i', marks: ['italic'] }]],
    ['_i_', [{ text: 'i', marks: ['italic'] }]],
    ['~~s~~', [{ text: 's', marks: ['strikethrough'] }]],
    ['`c`', [{ text: 'c', marks: ['code'] }]],
    ['<u>u</u>', [{ text: 'u', marks: ['underline'] }]],
    ['[t](https://x.y)', [{ text: 't', link: 'https://x.y/' }]],
    ['[t](<https://x.y/a)b>)', [{ text: 't', link: 'https://x.y/a)b' }]],
  ];

  for (const [typed, expected] of INLINE) {
    test(`R5 typing ${typed} applies the mark and the next text is plain`, async ({ editor }) => {
      await editor.load({ doc: 'empty' });
      await editor.placeCaret('p1', 0);
      await editor.type(`go ${typed}`);
      await editor.type(' next');
      expect((await editor.blockData('p1'))?.content).toEqual([
        { text: 'go ' },
        ...expected,
        { text: ' next' },
      ]);
    });
  }

  test('R6 near-misses stay literal: spaced asterisks, unsafe links, code blocks', async ({
    editor,
  }) => {
    await editor.load({ doc: 'code' });
    await editor.caretAtEnd('p1');
    await editor.type(' 2 * 3 * 4');
    expect((await editor.blockData('p1'))?.content).toEqual([{ text: 'Before code 2 * 3 * 4' }]);

    await editor.caretAtEnd('p2');
    await editor.type(' [t](javascript:alert(1))');
    expect((await editor.blockData('p2'))?.content).toEqual([
      { text: 'After code [t](javascript:alert(1))' },
    ]);

    await editor.caretAtEnd('code');
    await editor.type(' **not bold**');
    expect((await editor.blockData('code'))?.content).toEqual([
      { text: 'const x = 1; **not bold**' },
    ]);
  });

  test('R6b inline rules do work in a table cell', async ({ editor }) => {
    await editor.load({ doc: 'table' });
    await editor.placeCaret('tbl', 2, 2, { row: 1, column: 1 });
    await editor.type(' **x**');
    expect((await editor.blockData('tbl'))?.rows?.[1]?.[1]).toEqual([
      { text: 'a2 ' },
      { text: 'x', marks: ['bold'] },
    ]);
  });

  test('R7 one undo after a rule restores the typed text', async ({ editor, page }) => {
    await editor.load({ doc: 'empty' });
    await editor.placeCaret('p1', 0);
    await editor.type('# ');
    expect((await editor.doc()).blocks[0]?.type).toBe('heading1');
    await page.keyboard.press(`${MOD}+z`);
    expect(await editor.outline()).toEqual(['paragraph:# ']);

    await editor.setDocument({ blocks: [{ id: 'q', type: 'paragraph', depth: 0, content: [] }] });
    await editor.placeCaret('q', 0);
    await editor.type('**b**');
    await page.keyboard.press(`${MOD}+z`);
    expect((await editor.blockData('q'))?.content).toEqual([{ text: '**b**' }]);
  });

  test('R8 a delimiter typed into an inline code run is code, and closes nothing', async ({
    editor,
  }) => {
    // TXT-9: `*` at the end of `a*b` in code italicised the `b` and ate both
    // asterisks; `*q*` typed inside a code run italicised `q`. Where a typed
    // character lands -- inside the code element or not -- is the engine's
    // call, so this drives real keys.
    await editor.load({ doc: 'paragraphs', toolbar: 0 });
    await editor.setDocument({
      blocks: [
        {
          id: 'x',
          type: 'paragraph',
          depth: 0,
          content: [{ text: 'x ' }, { text: 'a*b', marks: ['code'] }],
        },
      ],
    });
    await editor.clickAt('x', 5);
    await editor.type('*');
    expect((await editor.blockData('x'))?.content).toEqual([
      { text: 'x ' },
      { text: 'a*b*', marks: ['code'] },
    ]);

    await editor.setDocument({
      blocks: [
        {
          id: 'x',
          type: 'paragraph',
          depth: 0,
          content: [{ text: 'x ' }, { text: 'ab', marks: ['code'] }],
        },
      ],
    });
    await editor.clickAt('x', 3);
    await editor.type('*q*');
    expect((await editor.blockData('x'))?.content).toEqual([
      { text: 'x ' },
      { text: 'a*q*b', marks: ['code'] },
    ]);
  });

  test('R9 a backtick typed into a code run does not pair with one already in it', async ({
    editor,
    page,
  }) => {
    // MRG-3, the auditor's literal sequence: the code rule paired the typed
    // backtick with the one inside ``a`b`` and deleted it.
    await editor.load({ doc: 'empty' });
    await editor.content('p1').click();
    await page.keyboard.type('Use a`b', { delay: 10 });
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press('Shift+ArrowLeft');
    }
    await page.keyboard.press(`${MOD}+e`);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type(' and `c` ok', { delay: 10 });

    // Every backtick typed is still there; which of the typed characters the
    // engine puts in the code run is its own typing style (TXT-11).
    const content = (await editor.blockData('p1'))!.content;
    expect(content.map((run) => run.text).join('')).toBe('Use a`b and `c` ok');
    expect(content).toContainEqual(
      expect.objectContaining({ text: expect.stringMatching(/^a`b/), marks: ['code'] }),
    );
  });
});

/*
 * MD-1, MD-6 (29 Nov audit): the character typed straight after an inline
 * rule fires is written by the editor (so that it does not inherit the
 * span's formatting), and that path asked no rule and no slash menu.
 */
test.describe('04 · Markdown input rules: the key after a rule fired', () => {
  const TYPED: Array<[typed: string, content: unknown[]]> = [
    ['k ***bold italic***', [{ text: 'k ' }, { text: 'bold italic', marks: ['bold', 'italic'] }]],
    ['k *`c`*', [{ text: 'k ' }, { text: 'c', marks: ['italic', 'code'] }]],
    ['k _**x**_', [{ text: 'k ' }, { text: 'x', marks: ['bold', 'italic'] }]],
    ['k *$x$*', [{ text: 'k ' }, { text: '\uFFFC', math: 'x' }]],
    [
      'k *a **b***',
      [{ text: 'k ' }, { text: 'a ', marks: ['italic'] }, { text: 'b', marks: ['bold', 'italic'] }],
    ],
  ];

  for (const [typed, content] of TYPED) {
    test(`typed ${typed} is what the same line pastes as`, async ({ editor, page }) => {
      await editor.load({ doc: 'empty' });
      await editor.placeCaret('p1', 0);
      await page.keyboard.type(typed, { delay: 10 });

      expect((await editor.blockData('p1'))?.content).toEqual(content);
      // The reader of the same characters agrees.
      expect(
        await page.evaluate((source) => window.__e2e.lib.parseInlineMarkdown(source), typed),
      ).toEqual(content);
    });
  }

  test(`${MOD}+B and then "/" in an empty paragraph opens the slash menu`, async ({ editor }) => {
    await editor.load({ doc: 'empty' });
    await editor.placeCaret('p1', 0);
    await editor.press(`${MOD}+b`);
    await editor.type('/');

    await expect(editor.portal('slash-menu')).toBeVisible();
    expect((await editor.blockData('p1'))?.content).toEqual([{ text: '/', marks: ['bold'] }]);
  });

  test('Shift+Enter straight after a rule fired leaves the line break plain', async ({
    editor,
    page,
  }) => {
    await editor.load({ doc: 'empty' });
    await editor.placeCaret('p1', 0);
    await page.keyboard.type('_x_', { delay: 10 });
    await editor.press('Shift+Enter');
    await editor.type('y');

    expect((await editor.blockData('p1'))?.content).toEqual([
      { text: 'x', marks: ['italic'] },
      { text: '\ny' },
    ]);
  });
});

// V2E-2, V3E-2 (29 Nov audit, reviews): the letter typed after a line break
// was each engine's own guess -- after Mod+B, or at the end of bold text,
// plain in Chromium and WebKit and bold in Firefox. One rule: it has the
// marks the caret had before the break, armed or from the text it stood in.
// And marks that were only armed never mark the break itself: abandoned,
// they left a bold line break of its own in the document.
for (const mount of ['plain', 'shadow'] as const) {
  test.describe(`04 · Markdown input rules: marks across a line break (${mount})`, () => {
    const content = async (editor: { blockData(id: string): Promise<Block | undefined> }) =>
      (await editor.blockData('p1'))?.content;

    test(`${MOD}+B, Shift+Enter, letters: a plain break and bold letters`, async ({ editor }) => {
      await editor.load({ doc: 'empty', mount });
      await editor.placeCaret('p1', 0);
      await editor.type('ab');
      await editor.press(`${MOD}+b`);
      await editor.press('Shift+Enter');
      await editor.type('yz');

      expect(await content(editor)).toEqual([{ text: 'ab\n' }, { text: 'yz', marks: ['bold'] }]);
    });

    test(`${MOD}+B, letters, Shift+Enter, letters: bold goes on across the break`, async ({
      editor,
    }) => {
      await editor.load({ doc: 'empty', mount });
      await editor.placeCaret('p1', 0);
      await editor.type('ab');
      await editor.press(`${MOD}+b`);
      await editor.type('cd');
      await editor.press('Shift+Enter');
      await editor.type('yz');

      expect(await content(editor)).toEqual([{ text: 'ab' }, { text: 'cd\nyz', marks: ['bold'] }]);

      // And across a second break.
      await editor.press('Shift+Enter');
      await editor.press('Shift+Enter');
      await editor.type('w');
      expect(await content(editor)).toEqual([
        { text: 'ab' },
        { text: 'cd\nyz\n\nw', marks: ['bold'] },
      ]);
    });

    test('a break at the end of bold text that plain text follows: the letter is bold', async ({
      editor,
    }) => {
      await editor.load({ doc: 'empty', mount });
      await editor.setDocument({
        blocks: [
          {
            id: 'p1',
            type: 'paragraph',
            depth: 0,
            content: [{ text: 'ab' }, { text: 'cd', marks: ['bold'] }, { text: 'ef' }],
          },
        ],
      });
      await editor.placeCaret('p1', 4);
      await editor.press('Shift+Enter');
      await editor.type('y');

      expect(await content(editor)).toEqual([
        { text: 'ab' },
        { text: 'cd\ny', marks: ['bold'] },
        { text: 'ef' },
      ]);
    });

    test('a break in plain text in front of bold text: the letter is plain', async ({ editor }) => {
      await editor.load({ doc: 'empty', mount });
      await editor.setDocument({
        blocks: [
          {
            id: 'p1',
            type: 'paragraph',
            depth: 0,
            content: [{ text: 'ab' }, { text: 'cd', marks: ['bold'] }],
          },
        ],
      });
      await editor.placeCaret('p1', 2);
      await editor.press('Shift+Enter');
      await editor.type('y');

      expect(await content(editor)).toEqual([{ text: 'ab\ny' }, { text: 'cd', marks: ['bold'] }]);
    });

    test(`${MOD}+B, Shift+Enter and then nothing typed leaves no bold break behind`, async ({
      editor,
    }) => {
      await editor.load({ doc: 'empty', mount });
      await editor.placeCaret('p1', 0);
      await editor.type('ab');
      await editor.press(`${MOD}+b`);
      await editor.press('Shift+Enter');
      // Armed and abandoned: the marks toggled off again, then a letter.
      await editor.press(`${MOD}+b`);
      await editor.type('y');

      expect(await content(editor)).toEqual([{ text: 'ab\ny' }]);
      expect(await editor.markdown()).not.toContain('strong');
    });

    test(`${MOD}+B, Shift+Enter, Backspace, a letter: the armed marks ended with the deletion`, async ({
      editor,
    }) => {
      await editor.load({ doc: 'empty', mount });
      await editor.placeCaret('p1', 0);
      await editor.type('ab');
      await editor.press(`${MOD}+b`);
      await editor.press('Shift+Enter');
      await editor.press('Backspace');
      await editor.type('y');

      expect(await content(editor)).toEqual([{ text: 'aby' }]);
    });

    test('typed _x_ then Shift+Enter is italic x and a plain break, as pasted', async ({
      editor,
      page,
    }) => {
      await editor.load({ doc: 'empty', mount });
      await editor.placeCaret('p1', 0);
      await page.keyboard.type('_x_', { delay: 10 });
      await editor.press('Shift+Enter');
      await editor.type('y');

      expect(await content(editor)).toEqual([{ text: 'x', marks: ['italic'] }, { text: '\ny' }]);
    });

    test(`Enter in a table cell: ${MOD}+B then a letter, and at the end of bold text`, async ({
      editor,
    }) => {
      await editor.load({ doc: 'table', mount });
      const cell = async () => (await editor.blockData('tbl'))?.rows?.[0]?.[0];

      await editor.placeCaret('tbl', 2, 2, { row: 0, column: 0 });
      await editor.press(`${MOD}+b`);
      await editor.press('Enter');
      await editor.type('y');
      expect(await cell()).toEqual([{ text: 'H1\n' }, { text: 'y', marks: ['bold'] }]);

      await editor.press('Enter');
      await editor.type('z');
      expect(await cell()).toEqual([{ text: 'H1\n' }, { text: 'y\nz', marks: ['bold'] }]);
    });
  });
}

// V4E-P3a (29 Nov audit, review; on main too): a selected line break replaced
// by a line break is the document it was, and fired `change` and banked an
// undo step all the same.
test.describe('04 · a line break typed over a selected line break is no edit', () => {
  for (const [type, key] of [
    ['paragraph', 'Shift+Enter'],
    ['code', 'Enter'],
  ] as const) {
    test(`${key} over the lone break of a ${type}`, async ({ editor }) => {
      await editor.load({ doc: 'empty' });
      await editor.setDocument({
        blocks: [{ id: 'p1', type, depth: 0, content: [{ text: 'ab\ncd' }] }],
      });
      await editor.placeCaret('p1', 2, 3);
      await editor.clearLog();
      await editor.press(key);

      expect((await editor.blockData('p1'))?.content).toEqual([{ text: 'ab\ncd' }]);
      expect(await editor.events('change')).toHaveLength(0);
      expect(await editor.canUndo()).toBe(false);
      // The caret is where the break left it: the next letter starts line 2.
      await editor.type('x');
      expect((await editor.blockData('p1'))?.content).toEqual([{ text: 'ab\nxcd' }]);
    });
  }
});

// Marks armed at the caret (Mod+B, or the caret's own marks after a line
// break) outlived a host's `setBlockType` to a code block or an equation,
// which hold no marks, and the next letter was written bold into it -- to
// be dropped by the next load.
test.describe('04 · armed marks are never written into literal text', () => {
  for (const literal of ['code', 'math'] as const) {
    test(`bold "ab", Shift+Enter, setBlockType to ${literal}, letters: plain`, async ({
      editor,
      page,
    }) => {
      await editor.load({ doc: 'empty' });
      await editor.placeCaret('p1', 0);
      await editor.press(`${MOD}+b`);
      await editor.type('ab');
      await editor.press('Shift+Enter');
      await page.evaluate((type) => window.__e2e.editor.setBlockType('p1', type), literal);
      await editor.type('xy');

      expect(await editor.blockData('p1')).toMatchObject({
        type: literal,
        content: [{ text: 'ab\nxy' }],
      });
    });
  }

  test(`${MOD}+B alone, then setBlockType to code, a letter: plain`, async ({ editor, page }) => {
    await editor.load({ doc: 'empty' });
    await editor.placeCaret('p1', 0);
    await editor.type('ab');
    await editor.press(`${MOD}+b`);
    await page.evaluate(() => window.__e2e.editor.setBlockType('p1', 'code'));
    expect((await editor.selection())?.marks).toEqual([]);
    await editor.type('x');

    expect((await editor.blockData('p1'))?.content).toEqual([{ text: 'abx' }]);
  });

  test(`${MOD}+B, Shift+Enter, a peer's update that makes the block code, a letter: plain`, async ({
    editor,
  }) => {
    await editor.load({ doc: 'empty' });
    await editor.placeCaret('p1', 0);
    await editor.type('ab');
    await editor.press(`${MOD}+b`);
    await editor.press('Shift+Enter');
    await editor.setDocument({
      blocks: [{ id: 'p1', type: 'code', depth: 0, content: [{ text: 'ab\n' }] }],
    });
    await editor.type('x');

    expect((await editor.blockData('p1'))?.content).toEqual([{ text: 'ab\nx' }]);
  });
});

// Armed marks across a lock were each engine's own: WebKit's lock drops the
// selection, which ended them, while Chromium and Firefox kept the caret and
// typed the next letter bold after the unlock. One rule: a lock ends them.
test.describe('04 · a lock ends armed marks', () => {
  for (const [name, together] of [
    ['an unlock later', false],
    ['an unlock in the same task', true],
  ] as const) {
    for (const afterBreak of [false, true]) {
      test(`${MOD}+B${afterBreak ? ', Shift+Enter' : ''}, a lock, ${name}, a letter: plain`, async ({
        editor,
        page,
      }) => {
        await editor.load({ doc: 'empty' });
        await editor.placeCaret('p1', 0);
        await editor.type('ab');
        await editor.press(`${MOD}+b`);

        if (afterBreak) {
          await editor.press('Shift+Enter');
        }

        if (together) {
          await page.evaluate(() => {
            window.__e2e.editor.setEditable(false);
            window.__e2e.editor.setEditable(true);
          });
        } else {
          await page.evaluate(() => window.__e2e.editor.setEditable(false));
          await editor.settle();
          await page.evaluate(() => window.__e2e.editor.setEditable(true));
        }

        await editor.settle();
        expect((await editor.selection())?.marks).toEqual([]);
        await editor.type('x');

        expect((await editor.blockData('p1'))?.content).toEqual([
          { text: afterBreak ? 'ab\nx' : 'abx' },
        ]);
      });
    }
  }
});
