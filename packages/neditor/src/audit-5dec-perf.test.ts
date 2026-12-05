// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { Block } from './index.ts';
import { createEditor } from './index.ts';
import type { NEditor } from './editor.ts';
import { keepVisible } from './editor.ts';
import { visibleBlocks, updateBlock } from './model/document.ts';
import { growth } from './test-timing.ts';

/**
 * The 5 December audit's live-editor performance findings (PERFED). happy-dom
 * lays nothing out and its timings say nothing about a browser's, so these pin
 * what the fixes changed in the work done: how many blocks a pointer move
 * measures, the order of two writes, and the cost of `keepVisible` as the
 * document grows. Each fails with its fix reverted.
 */

const editors: NEditor[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }

  document.body.replaceChildren();
});

function mount(blocks: Block[]): NEditor {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createEditor({ element: host, doc: { blocks } });
  editors.push(editor);

  return editor;
}

const paragraphs = (count: number): Block[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `p${index}`,
    type: 'paragraph',
    depth: 0,
    content: [{ text: `Block ${index}` }],
  }));

const hostOf = (editor: NEditor, id: string): HTMLElement =>
  editor.element.querySelector<HTMLElement>(`[data-block-id="${id}"] .neditor-block__content`)!;

const textOf = (editor: NEditor, id: string): string => hostOf(editor, id).textContent ?? '';

/** Types at the end of a host as a browser does: `beforeinput`, then the DOM and `input`. */
function type(host: HTMLElement, typed: string): void {
  for (const char of typed) {
    const before = new InputEvent('beforeinput', {
      inputType: 'insertText',
      data: char,
      bubbles: true,
      cancelable: true,
    });
    host.dispatchEvent(before);

    if (before.defaultPrevented) {
      continue;
    }

    const filler = host.lastChild?.nodeName === 'BR' ? host.lastChild : null;
    const node = document.createTextNode(char);
    host.insertBefore(node, filler);
    host.focus();
    getSelection()?.collapse(node, 1);
    host.dispatchEvent(
      new InputEvent('input', { inputType: 'insertText', data: char, bubbles: true }),
    );
  }
}

/**
 * Lays the blocks out 30px tall with a 10px gap under each, and counts every
 * measurement of a block's box into `measured`.
 */
const ROW = 40;
const HEIGHT = 30;
let measured = 0;

function layOut(editor: NEditor): void {
  editor.element.querySelectorAll<HTMLElement>('.neditor-block').forEach((root, index) => {
    root.getBoundingClientRect = () => {
      measured += 1;
      return new DOMRect(0, index * ROW, 600, HEIGHT);
    };
  });
}

function pointer(target: EventTarget, kind: string, y: number, init: PointerEventInit = {}): void {
  target.dispatchEvent(
    new PointerEvent(kind, {
      clientX: 4,
      clientY: y,
      button: 0,
      buttons: 1,
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: 'mouse',
      ...init,
    }),
  );
}

/** A text press in a block's host, as a browser sends it. */
function pressIn(host: HTMLElement, y: number): void {
  pointer(host, 'pointerdown', y);
  host.dispatchEvent(
    new MouseEvent('mousedown', {
      clientX: 4,
      clientY: y,
      button: 0,
      detail: 1,
      bubbles: true,
      cancelable: true,
    }),
  );
}

const moveTo = (y: number): void => pointer(document, 'pointermove', y);

describe('PERFED-1: a structural edit draws only what it changed', () => {
  // The renderer now skips a view drawn from the very block object it is
  // handed. Typing writes the DOM ahead of the model and hands the renderer
  // no block, so an undo that puts back the object last drawn has to be
  // drawn again: the DOM holds the typed text, not that block's.
  test('typing, then undo, puts the old text back on screen', () => {
    const editor = mount([
      { id: 'a', type: 'paragraph', depth: 0, content: [{ text: 'ab' }] },
      { id: 'b', type: 'paragraph', depth: 0, content: [{ text: 'cd' }] },
    ]);

    editor.focus('a', 2);
    type(hostOf(editor, 'a'), 'XYZ');
    expect(textOf(editor, 'a')).toBe('abXYZ');

    expect(editor.undo()).toBe(true);
    expect(editor.getDocument().blocks[0]?.content).toEqual([{ text: 'ab' }]);
    expect(textOf(editor, 'a')).toBe('ab');

    expect(editor.redo()).toBe(true);
    expect(textOf(editor, 'a')).toBe('abXYZ');
  });

  test('typing in a table cell, then undo, puts the cell back on screen', () => {
    const editor = mount([
      {
        id: 't',
        type: 'table',
        depth: 0,
        content: [],
        rows: [
          [[{ text: 'h1' }], [{ text: 'h2' }]],
          [[{ text: 'c1' }], [{ text: 'c2' }]],
        ],
      },
    ]);
    const cell = editor.element.querySelector<HTMLElement>('[data-cell="1:1"]')!;

    expect(editor.focusRange('t', 2, 2, { row: 1, column: 1 })).toBe(true);
    type(cell, 'Q');
    expect(cell.textContent).toBe('c2Q');

    expect(editor.undo()).toBe(true);
    expect(cell.textContent).toBe('c2');
  });
});

describe('PERFED-1: a peer’s update draws only the blocks it changed', () => {
  // `setDocument` arrives as fresh objects, so the renderer revisited every
  // view on every update: 37.8 ms a call at 10,000 blocks. Blocks equal to the
  // ones they replace keep their objects, and their views are passed over.
  const mixed = (count: number): Block[] =>
    Array.from({ length: count }, (_, index) => {
      const types = ['paragraph', 'todo', 'toggle', 'numbered_list', 'callout'] as const;
      return {
        id: `b${index}`,
        type: types[index % types.length]!,
        depth: 0,
        content: [{ text: `Block ${index}`, marks: index % 2 ? ['bold'] : [] }],
      } as Block;
    });

  /** DOM queries made inside a block's view while `act` runs. */
  const viewQueries = (act: () => void): number => {
    const owner = Object.getPrototypeOf(HTMLElement.prototype) as Element;
    const one = vi.spyOn(owner, 'querySelector');
    const all = vi.spyOn(owner, 'querySelectorAll');

    try {
      act();

      // Read before the restore, which forgets the calls.
      return [...one.mock.contexts, ...all.mock.contexts].filter((element) =>
        (element as Element).closest('.neditor-block'),
      ).length;
    } finally {
      one.mockRestore();
      all.mockRestore();
    }
  };

  test('the views visited do not grow with the document', () => {
    const counted = (count: number): number => {
      const editor = mount(mixed(count));
      const doc = editor.getDocument();
      const next = {
        ...doc,
        blocks: doc.blocks.map((b, index) =>
          index === 2 ? { ...b, content: [{ text: 'changed by a peer' }] } : b,
        ),
      };
      const taken = viewQueries(() => editor.setDocument(next));

      expect(textOf(editor, 'b2')).toBe('changed by a peer');
      expect(textOf(editor, `b${count - 1}`)).toBe(`Block ${count - 1}`);
      editor.destroy();

      return taken;
    };

    expect(counted(960)).toBe(counted(60));
  });

  test('a block that differs anywhere is drawn again', () => {
    const editor = mount([
      { id: 'a', type: 'todo', depth: 0, content: [{ text: 'task' }] },
      { id: 'b', type: 'paragraph', depth: 0, content: [{ text: 'x', marks: ['bold'] }] },
    ]);
    const doc = editor.getDocument();

    editor.setDocument({
      ...doc,
      blocks: [
        { ...doc.blocks[0]!, checked: true },
        { ...doc.blocks[1]!, content: [{ text: 'x', marks: ['italic'] }] },
      ],
    });

    const root = (id: string): HTMLElement =>
      editor.element.querySelector<HTMLElement>(`[data-block-id="${id}"]`)!;
    expect(root('a').dataset.checked).toBe('true');
    expect(hostOf(editor, 'b').querySelector('em')?.textContent).toBe('x');
    expect(hostOf(editor, 'b').querySelector('strong')).toBeNull();
  });
});

describe('PERFED-2: a drag measures a logarithmic number of blocks per move', () => {
  test('the count barely moves with sixteen times the blocks', () => {
    const counted = (count: number): number => {
      const editor = mount(paragraphs(count));
      layOut(editor);
      pressIn(hostOf(editor, 'p0'), 15);
      measured = 0;
      moveTo((count - 2) * ROW + 15);
      const taken = measured;

      expect(editor.getSelectedBlocks()).toHaveLength(count - 1);
      pointer(document, 'pointerup', (count - 2) * ROW + 15, { buttons: 0 });
      editor.destroy();

      return taken;
    };

    const small = counted(64);
    const large = counted(1024);

    // A scan measured every block above the pointer: 63 and 1023.
    expect(small).toBeLessThan(20);
    expect(large).toBeLessThan(small + 10);
  });

  // The scan's answers, which the search must keep: the block under the
  // pointer; in a gap, the one above it; above the first block, the first;
  // below the last, the last.
  const reference = (y: number, count: number): number => {
    let above = -1;

    for (let index = 0; index < count; index += 1) {
      const top = index * ROW;

      if (y >= top && y <= top + HEIGHT) {
        return index;
      }

      if (y > top + HEIGHT) {
        above = index;
      }
    }

    return above === -1 ? 0 : above;
  };

  test('a text drag selects to the block the scan would have named, at every height', () => {
    const count = 12;
    const anchor = 5;
    const editor = mount(paragraphs(count));
    layOut(editor);
    pressIn(hostOf(editor, `p${anchor}`), anchor * ROW + 15);

    const heights = [-50, 0, 15, 30, 31, 35, 39, 40, 205, 230, 236, 239, 240, 270, 279, 280];
    heights.push((count - 1) * ROW + HEIGHT, (count - 1) * ROW + 35, 2000, 100, -1);

    for (const y of heights) {
      moveTo(y);
      const over = reference(y, count);
      const from = Math.min(over, anchor);
      const to = Math.max(over, anchor);
      const expected =
        over === anchor ? [] : Array.from({ length: to - from + 1 }, (_, i) => `p${from + i}`);

      expect({ y, selected: editor.getSelectedBlocks() }).toEqual({ y, selected: expected });
    }
  });

  /** Drags a block by its handle to `y` and releases it there. */
  function dragHandle(editor: NEditor, id: string, y: number, release = true): void {
    const root = editor.element.querySelector(`[data-block-id="${id}"]`)!;
    root.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerId: 7 }));
    const handle = editor.element.querySelector('.neditor-gutter__handle')!;
    pointer(handle, 'pointerdown', 15, { pointerId: 7 });
    measured = 0;
    pointer(document, 'pointermove', y, { pointerId: 7 });

    if (release) {
      pointer(document, 'pointerup', y, { pointerId: 7, buttons: 0 });
    }
  }

  test('a handle drag measures a logarithmic number of blocks per move', () => {
    const counted = (count: number): number => {
      const editor = mount(paragraphs(count));
      layOut(editor);
      dragHandle(editor, 'p0', (count - 2) * ROW + 5, false);
      const taken = measured;
      pointer(document, 'pointercancel', 0, { pointerId: 7 });
      editor.destroy();

      return taken;
    };

    const small = counted(64);
    const large = counted(1024);

    expect(small).toBeLessThan(20);
    expect(large).toBeLessThan(small + 10);
  });

  test('a handle drag drops before the first block whose middle is below the pointer', () => {
    // Middles are at 15, 55, 95, ...: 214 is above block 5's (215), 216 below.
    for (const [y, order] of [
      [214, ['p1', 'p2', 'p3', 'p4', 'p0', 'p5']],
      [216, ['p1', 'p2', 'p3', 'p4', 'p5', 'p0']],
      [-40, ['p0', 'p1', 'p2', 'p3', 'p4', 'p5']],
      [900, ['p1', 'p2', 'p3', 'p4', 'p5', 'p0']],
    ] as const) {
      const editor = mount(paragraphs(6));
      layOut(editor);
      dragHandle(editor, 'p0', y);

      expect({ y, order: editor.getDocument().blocks.map((b) => b.id) }).toEqual({ y, order });
      editor.destroy();
    }
  });
});

describe('PERFED P3 #5: keepVisible opens toggles in one pass', () => {
  /** The algorithm the one pass replaced: open the innermost, look again. */
  function reference(before: readonly Block[], after: Block[], alsoShow: string[] = []): Block[] {
    const seen = new Set(visibleBlocks(before).map((block) => block.id));
    alsoShow.forEach((id) => seen.add(id));
    let result = after;

    for (;;) {
      const shown = new Set(visibleBlocks(result).map((block) => block.id));
      const lost = result.findIndex((block) => seen.has(block.id) && !shown.has(block.id));

      if (lost === -1) {
        return result;
      }

      let depth = result[lost]!.depth;
      let opened = false;

      for (let index = lost - 1; index >= 0 && depth > 0; index -= 1) {
        const candidate = result[index]!;

        if (candidate.depth < depth) {
          depth = candidate.depth;

          if (candidate.type === 'toggle' && candidate.collapsed) {
            result = updateBlock(result, candidate.id, { collapsed: false });
            opened = true;
            break;
          }
        }
      }

      if (!opened) {
        return result;
      }
    }
  }

  const collapsedOf = (blocks: readonly Block[]): string[] =>
    blocks.filter((b) => b.collapsed).map((b) => b.id);

  test('opens the same toggles as looking again after each, on random documents', () => {
    let seed = 7;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const randomDoc = (count: number): Block[] => {
      const blocks: Block[] = [];
      let depth = 0;

      for (let index = 0; index < count; index += 1) {
        depth = Math.max(0, Math.min(depth + Math.floor(random() * 3) - 1, depth + 1));
        const toggle = random() < 0.5;
        blocks.push({
          id: `b${index}`,
          type: toggle ? 'toggle' : 'paragraph',
          depth: index === 0 ? 0 : depth,
          content: [],
          ...(toggle && random() < 0.6 ? { collapsed: true } : {}),
        } as Block);
      }

      return blocks;
    };

    for (let round = 0; round < 3000; round += 1) {
      const before = randomDoc(2 + Math.floor(random() * 10));
      // A re-shuffle of the depths and fold states over the same ids.
      const after = before.map((block, index) => ({
        ...block,
        depth: index === 0 ? 0 : Math.floor(random() * 4),
        ...(block.type === 'toggle' ? { collapsed: random() < 0.6 } : {}),
      }));
      const alsoShow = random() < 0.3 ? [`b${Math.floor(random() * after.length)}`] : [];
      const expected = reference(before, after, alsoShow);
      const actual = keepVisible(before, after, alsoShow);

      expect({ round, opened: collapsedOf(actual) }).toEqual({
        round,
        opened: collapsedOf(expected),
      });
      // Untouched blocks are the same objects, and nothing to open is no change.
      const rebuilt = actual.filter(
        (block, index) => block.collapsed === after[index]!.collapsed && block !== after[index],
      );
      expect(rebuilt).toEqual([]);
      expect(expected === after ? actual : after).toBe(after);
    }
  });

  test('is linear in the toggles it opens', () => {
    // Every paragraph indented under the collapsed toggle before it: one
    // toggle opened per pair, which cost the whole document each.
    const pairs = (count: number): { before: Block[]; after: Block[] } => {
      const before: Block[] = [];

      for (let index = 0; index < count; index += 1) {
        before.push(
          { id: `t${index}`, type: 'toggle', depth: 0, content: [], collapsed: true },
          { id: `p${index}`, type: 'paragraph', depth: 0, content: [] },
        );
      }

      return {
        before,
        after: before.map((b) => (b.type === 'paragraph' ? { ...b, depth: 1 } : b)),
      };
    };

    expect(
      growth((count) => {
        const { before, after } = pairs(count);
        const kept = keepVisible(before, after);

        if (kept[0]?.collapsed) {
          throw new Error('the toggle stayed closed');
        }
      }, 100),
    ).toBeLessThan(90);
  }, 30_000);
});
