// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block, TableAlignment } from './index.ts';
import {
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  blocksFromHtml,
  blocksFromMarkdown,
  blocksToHtml,
  createEditor,
  isTableAlign,
  normalizeDocument,
  tableAlignAfter,
  toMarkdown,
  validateDocument,
} from './index.ts';
import type { NEditor } from './editor.ts';
import { resolveLabels } from './labels.ts';
import { cloneBlock, setBlockType, setTableAlign } from './model/document.ts';
import { normalizeTableAlign } from './model/table.ts';

/**
 * A table can align each column's text (`align`): the model, both
 * serializers both ways, the validator, the view, the toolbar and the API.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

const cells = (...texts: string[]) => texts.map((text) => (text ? [{ text }] : []));

const table = (over: Partial<Block> = {}): Block => ({
  id: 't',
  type: 'table',
  depth: 0,
  content: [],
  rows: [cells('A', 'B', 'C'), cells('1', '2', '3')],
  ...over,
});

function mount(blocks: Block[], editable = true): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks }, editable });
  editors.push(editor);

  return editor;
}

const aligns = (blocks: readonly Block[]): (TableAlignment | undefined)[] =>
  blocks.map((block) => block.align);

describe('the model', () => {
  test('isTableAlign takes the three physical alignments and nothing else', () => {
    for (const value of ['left', 'center', 'right']) {
      expect(isTableAlign(value)).toBe(true);
    }

    for (const value of ['start', 'end', 'justify', 'centre', 'LEFT', '', null, 0]) {
      expect(isTableAlign(value)).toBe(false);
    }
  });

  test('normalizeTableAlign fits the width, reads junk as null, and is absent for none', () => {
    expect(normalizeTableAlign(['left', 'bogus'], 3)).toEqual(['left', null, null]);
    expect(normalizeTableAlign(['left', 'right', 'center'], 2)).toEqual(['left', 'right']);
    expect(normalizeTableAlign([null, 'start'], 2)).toBeUndefined();
    expect(normalizeTableAlign('left', 2)).toBeUndefined();
  });

  test('normalizeDocument keeps a table’s alignment, and no other block’s', () => {
    const { blocks } = normalizeDocument({
      blocks: [
        table({ align: ['right', null, 'middle' as never, 'left'] }),
        table({ id: 'u', align: [null, null, null] }),
        { id: 'p', type: 'paragraph', depth: 0, content: [], align: ['left'] },
      ],
    });

    expect(aligns(blocks)).toEqual([['right', null, null], undefined, undefined]);
    expect(blocks.map((block) => 'align' in block)).toEqual([true, false, false]);
  });

  test('a copy is its own, and a table converted away drops it', () => {
    const original = table({ align: ['left', null, null] });
    const copy = cloneBlock(original);

    expect(copy.align).toEqual(original.align);
    expect(copy.align).not.toBe(original.align);
    expect('align' in setBlockType([original], 't', 'paragraph')[0]!).toBe(false);
  });

  test('setTableAlign aligns one column, clears it, and hands back the very block for no change', () => {
    const blocks = [table()];
    const aligned = setTableAlign(blocks, 't', 1, 'center');

    expect(aligned[0]?.align).toEqual([null, 'center', null]);
    expect(setTableAlign(aligned, 't', 1, 'center')[0]).toBe(aligned[0]);
    expect('align' in setTableAlign(aligned, 't', 1, null)[0]!).toBe(false);
    expect(setTableAlign(blocks, 't', 3, 'left')[0]).toBe(blocks[0]);
    expect(setTableAlign(blocks, 't', -1, 'left')[0]).toBe(blocks[0]);
    expect(setTableAlign(blocks, 't', 0, 'justify' as never)[0]).toBe(blocks[0]);
  });

  test('tableAlignAfter moves the alignment with the columns', () => {
    const align: TableAlignment = ['left', null, 'right'];

    expect(tableAlignAfter(align, 3, 'insert', 1)).toEqual(['left', null, null, 'right']);
    expect(tableAlignAfter(align, 3, 'insert', 0)).toEqual([null, 'left', null, 'right']);
    expect(tableAlignAfter(align, 3, 'delete', 0)).toEqual([null, 'right']);
    expect(tableAlignAfter(align, 3, 'delete', 2)).toEqual(['left', null]);
    expect(tableAlignAfter(['left'], 1, 'delete', 0)).toBeUndefined();
    expect(tableAlignAfter(align, 3, 'delete', 5)).toEqual(align);
    expect(tableAlignAfter(undefined, 3, 'insert', 1)).toBeUndefined();

    const full = Array.from({ length: MAX_TABLE_COLUMNS }, () => 'left' as const);

    expect(tableAlignAfter(full, MAX_TABLE_COLUMNS, 'insert', 0)).toEqual(full);
  });
});

describe('Markdown', () => {
  test('each alignment is its delimiter cell, both ways', () => {
    const blocks = [
      table({ rows: [cells('A', 'B', 'C', 'D'), cells('1', '2', '3', '4')] }),
      table({
        id: 'u',
        rows: [cells('A', 'B', 'C', 'D'), cells('1', '2', '3', '4')],
        align: ['left', 'center', 'right', null],
      }),
    ];
    const written = toMarkdown({ blocks });

    expect(written).toContain('| --- | --- | --- | --- |');
    expect(written).toContain('| :--- | :---: | ---: | --- |');
    expect(aligns(blocksFromMarkdown(written))).toEqual([
      undefined,
      ['left', 'center', 'right', null],
    ]);
  });

  test('GFM’s other spellings of the delimiter row read the same', () => {
    expect(aligns(blocksFromMarkdown('| a | b | c |\n|:-|-: | :-:|\n| 1 | 2 | 3 |'))).toEqual([
      ['left', 'right', 'center'],
    ]);
  });

  test('a table longer than one block aligns every block it becomes', () => {
    const body = Array.from({ length: MAX_TABLE_ROWS }, (_, index) => `| ${index} | x |`);
    const blocks = blocksFromMarkdown(['| a | b |', '| ---: | --- |', ...body].join('\n'));

    expect(blocks).toHaveLength(2);
    expect(aligns(blocks)).toEqual([
      ['right', null],
      ['right', null],
    ]);
  });
});

describe('HTML', () => {
  test('the writer aligns every cell of the column, which the reader reads back', () => {
    const html = blocksToHtml(document, [table({ align: [null, 'center', 'right'] })]);
    const read = new DOMParser().parseFromString(html, 'text/html');
    const styled = [...read.querySelectorAll('th, td')].map(
      (cell) => (cell as HTMLElement).style.textAlign,
    );

    expect(styled).toEqual(['', 'center', 'right', '', 'center', 'right']);
    expect(aligns(blocksFromHtml(document, html))).toEqual([[null, 'center', 'right']]);
  });

  test('the reader takes an align attribute, and a style over it', () => {
    const read = (html: string) => aligns(blocksFromHtml(document, html));

    expect(
      read(
        '<table><tr><th>a</th><th>b</th></tr><tr><td align="right">1</td><td>2</td></tr></table>',
      ),
    ).toEqual([['right', null]]);
    expect(
      read(
        '<table><tr><th>a</th></tr><tr><td align="right" style="text-align: center">1</td></tr></table>',
      ),
    ).toEqual([['center']]);
  });

  test('a body cell speaks for its column before the header does', () => {
    const read = (html: string) => aligns(blocksFromHtml(document, html));

    // A browser's copy can write a header cell's centring, which is only the
    // stylesheet's default for one.
    expect(
      read('<table><tr><th style="text-align: center">a</th></tr><tr><td>1</td></tr></table>'),
    ).toEqual([undefined]);
    expect(read('<table><tr><th style="text-align: center">a</th></tr></table>')).toEqual([
      ['center'],
    ]);
  });

  test('the first body cell of a column speaks for it, aligned or not', () => {
    const read = (html: string) => aligns(blocksFromHtml(document, html));

    expect(
      read('<table><tr><td align="right">1</td></tr><tr><td align="center">2</td></tr></table>'),
    ).toEqual([['right']]);
    expect(read('<table><tr><td>1</td></tr><tr><td align="center">2</td></tr></table>')).toEqual([
      undefined,
    ]);
  });

  test('it refuses what a table cannot hold', () => {
    const read = (html: string) => aligns(blocksFromHtml(document, html));

    expect(
      read(
        '<table><tr><td style="text-align: start">1</td><td style="text-align: justify">2</td><td align="char">3</td></tr></table>',
      ),
    ).toEqual([undefined]);
  });

  test('a column the reader drops takes its alignment with it', () => {
    // The empty column between is kept only where a cell starts; a cell
    // spanning two columns starts in the first.
    expect(
      aligns(
        blocksFromHtml(
          document,
          '<table><tr><td colspan="2" align="right">a</td><td align="center">b</td></tr></table>',
        ),
      ),
    ).toEqual([['right', 'center']]);
  });
});

describe('the validator', () => {
  test('a list of alignments passes; anything else fails', () => {
    expect(validateDocument({ blocks: [table({ align: ['left', null, 'right'] })] }).ok).toBe(true);
    expect(validateDocument({ blocks: [table({ align: ['start' as never] })] })).toMatchObject({
      ok: false,
      error: { code: 'align', path: ['blocks', 0, 'align'] },
    });
    expect(validateDocument({ blocks: [table({ align: 'left' as never })] })).toMatchObject({
      ok: false,
      error: { code: 'align' },
    });
    expect(
      validateDocument({
        blocks: [{ id: 'p', type: 'paragraph', depth: 0, content: [], align: ['left'] }],
      }),
    ).toMatchObject({ ok: false, error: { code: 'unknown_field' } });
  });
});

describe('the editor', () => {
  const cellAt = (editor: NEditor, coords: string): HTMLElement =>
    editor.element.querySelector<HTMLElement>(`[data-cell="${coords}"]`)!;

  const drawn = (editor: NEditor): string[] =>
    [...editor.element.querySelectorAll<HTMLElement>('th, td')].map((cell) => cell.style.textAlign);

  const announcement = (editor: NEditor): string =>
    editor.element.querySelector<HTMLElement>('.neditor-live-region')?.textContent ?? '';

  const button = (name: string): HTMLButtonElement =>
    [...document.querySelectorAll<HTMLButtonElement>('.neditor-table-toolbar__button')]
      .reverse()
      .find((one) => one.getAttribute('aria-label') === name)!;

  const pressed = (): string[] =>
    ['Align column left', 'Align column centre', 'Align column right'].map(
      (name) => button(name).getAttribute('aria-pressed') ?? '',
    );

  /** Puts the caret in `coords` and draws the toolbar for it. */
  function enter(editor: NEditor, coords: string): void {
    const cell = cellAt(editor, coords);
    cell.focus();
    const range = document.createRange();
    range.selectNodeContents(cell);
    range.collapse(false);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  }

  test('each column is drawn with its alignment, on its header and body cells', () => {
    const editor = mount([table({ align: ['right', null, 'center'] })]);

    expect(drawn(editor)).toEqual(['right', '', 'center', 'right', '', 'center']);

    editor.setTableAlign('t', 0, null);

    expect(drawn(editor)).toEqual(['', '', 'center', '', '', 'center']);
  });

  test('a button aligns the caret’s column, says so, shows it pressed, and clears it pressed again', () => {
    const editor = mount([table()]);
    enter(editor, '1:1');

    expect(pressed()).toEqual(['false', 'false', 'false']);

    // Operated from the keyboard: focus is on the button, and goes home.
    button('Align column centre').focus();
    button('Align column centre').click();

    expect(editor.getDocument().blocks[0]?.align).toEqual([null, 'center', null]);
    expect(announcement(editor)).toBe('Column aligned centre');
    expect(pressed()).toEqual(['false', 'true', 'false']);
    expect((document.activeElement as HTMLElement | null)?.dataset.cell).toBe('1:1');

    button('Align column right').click();

    expect(editor.getDocument().blocks[0]?.align).toEqual([null, 'right', null]);
    expect(pressed()).toEqual(['false', 'false', 'true']);

    button('Align column right').click();

    expect('align' in editor.getDocument().blocks[0]!).toBe(false);
    expect(announcement(editor)).toBe('Column alignment cleared');
    expect(pressed()).toEqual(['false', 'false', 'false']);
  });

  test('the toolbar drawn for a cell shows that column’s alignment', () => {
    const editor = mount([table({ align: ['left', null, 'right'] })]);
    enter(editor, '0:2');

    expect(pressed()).toEqual(['false', 'false', 'true']);

    enter(editor, '1:0');

    expect(pressed()).toEqual(['true', 'false', 'false']);
  });

  test('the toolbar showing for the column a host aligns shows it pressed', () => {
    const editor = mount([table()]);
    enter(editor, '1:2');

    expect(editor.setTableAlign('t', 2, 'left')).toBe(true);
    expect(pressed()).toEqual(['true', 'false', 'false']);

    // Another column's alignment is not this one's.
    expect(editor.setTableAlign('t', 0, 'right')).toBe(true);
    expect(pressed()).toEqual(['true', 'false', 'false']);
  });

  test('a column inserted or deleted moves the alignment with the columns', () => {
    const editor = mount([table({ align: ['left', null, 'right'] })]);
    enter(editor, '1:0');
    button('Insert column right').click();

    expect(editor.getDocument().blocks[0]?.align).toEqual(['left', null, null, 'right']);

    enter(editor, '1:0');
    button('Insert column left').click();

    expect(editor.getDocument().blocks[0]?.align).toEqual([null, 'left', null, null, 'right']);

    enter(editor, '1:4');
    button('Delete this column').click();

    expect(editor.getDocument().blocks[0]?.align).toEqual([null, 'left', null, null]);

    enter(editor, '1:1');
    button('Delete this column').click();

    expect('align' in editor.getDocument().blocks[0]!).toBe(false);
  });

  test('a row command keeps the alignment', () => {
    const editor = mount([table({ align: ['left', null, 'right'] })]);
    enter(editor, '1:0');
    button('Insert row below').click();

    expect(editor.getDocument().blocks[0]?.rows).toHaveLength(3);
    expect(editor.getDocument().blocks[0]?.align).toEqual(['left', null, 'right']);
  });

  test('setTableAlign is one undo step and one change; the same alignment is neither', () => {
    const editor = mount([table()]);
    let changes = 0;
    editor.on('change', () => {
      changes += 1;
    });

    expect(editor.setTableAlign('t', 2, 'right')).toBe(true);
    expect(editor.getDocument().blocks[0]?.align).toEqual([null, null, 'right']);
    expect(changes).toBe(1);

    expect(editor.setTableAlign('t', 2, 'right')).toBe(true);
    expect(changes).toBe(1);

    expect(editor.undo()).toBe(true);
    expect('align' in editor.getDocument().blocks[0]!).toBe(false);
    expect(editor.redo()).toBe(true);
    expect(editor.getDocument().blocks[0]?.align).toEqual([null, null, 'right']);
  });

  test('it refuses a block that is no table, a column it lacks, any other alignment, and a read-only view', () => {
    const editor = mount([table(), { id: 'p', type: 'paragraph', depth: 0, content: [] }]);

    expect(editor.setTableAlign('p', 0, 'left')).toBe(false);
    expect(editor.setTableAlign('t', 3, 'left')).toBe(false);
    expect(editor.setTableAlign('t', 0.5, 'left')).toBe(false);
    expect(editor.setTableAlign('t', 0, 'justify' as never)).toBe(false);
    expect(editor.setTableAlign('gone', 0, 'left')).toBe(false);
    expect(editor.canUndo).toBe(false);

    const locked = mount([table()], false);

    expect(locked.setTableAlign('t', 0, 'left')).toBe(false);
    expect(locked.getDocument().blocks[0]?.align).toBeUndefined();
  });

  test('the view carries the alignment to the clipboard reader', () => {
    const editor = mount([table({ align: [null, 'center', null] })]);
    const read = () =>
      aligns(
        blocksFromHtml(document, editor.element.outerHTML).filter(
          (block) => block.type === 'table',
        ),
      );

    expect(read()).toEqual([[null, 'center', null]]);
  });

  test('getMarkdown writes the delimiter row’s colons', () => {
    const editor = mount([table({ align: ['right', null, null] })]);

    expect(editor.getMarkdown()).toContain('| ---: | --- | --- |');
  });
});

describe('labels', () => {
  test('a host that translated the older announcements hears no English alignment sentence', () => {
    const labels = resolveLabels({ columnDeleted: 'Colonne supprimée' });

    for (const key of [
      'columnAlignedLeft',
      'columnAlignedCenter',
      'columnAlignedRight',
      'columnAlignmentCleared',
    ] as const) {
      expect({ [key]: labels[key] }).toEqual({ [key]: '' });
    }

    expect(resolveLabels().columnAlignedLeft).toBe('Column aligned left');
  });
});
