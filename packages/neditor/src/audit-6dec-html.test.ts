// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'vitest';

import type { Block } from './index.ts';
import {
  blocksFromHtml,
  blocksToHtml,
  parseInert,
  parseRichTextFromHtml,
} from './view/rich-dom.ts';
import { LINEAR, growthOf } from './test-timing.ts';

/**
 * What the 6 December security audit found in the HTML reader and writer.
 * Each test is the finding's own input, and each failed against the unfixed
 * code.
 */

/** A block as the tests compare it: everything but its id. */
const shapes = (blocks: readonly Block[]): unknown =>
  JSON.parse(JSON.stringify(blocks, (key, value: unknown) => (key === 'id' ? undefined : value)));

const paragraph = (text: string): unknown => ({
  type: 'paragraph',
  depth: 0,
  content: [{ text }],
});

/* -------------------------------------------------------------------------- */
/* HTML-1: a form answers for its controls by name                             */
/* -------------------------------------------------------------------------- */

/** The elements a form answers for by `name` or `id`: its listed elements, and its images. */
const LISTED = 'button, fieldset, input, object, output, select, textarea, img';

/** How many times a form may answer with a control before the test gives up on the read. */
const READ_LIMIT = 5_000;

let disarm: (() => void) | null = null;

afterEach(() => {
  disarm?.();
  disarm = null;
});

/**
 * Makes every `<form>` answer for `names` as a browser's does.
 *
 * `HTMLFormElement` overrides its own built-in properties with its controls'
 * names (`[LegacyOverrideBuiltIns]`): with `<input name="parentNode">` inside
 * it, `form.parentNode` is the input, in every engine and in an inert document
 * too. happy-dom looks at the built-in first, so the defect cannot be seen
 * here without this: a getter on the form's own prototype that answers with
 * the control of that name or id, if the form holds one, and with the real
 * value otherwise. The accessors further up (`Node.prototype`,
 * `Element.prototype`) are left alone, as a browser leaves them. Three real
 * engines ran the same payloads (round 1, BRW-1): the reads below never
 * returned there.
 *
 * A form also answers for a control that is not inside it: a browser's
 * parser gives a form opened in a table the controls of the cells after it
 * (`<table><form><tr><td><input>`). happy-dom's parser makes no such tie, so
 * here a control in the form's tree that names it (`form="id"`) stands for
 * one.
 *
 * A read past `READ_LIMIT` throws, so the unfixed reader fails rather than
 * hangs the suite.
 */
function formsAnswerFor(...names: string[]): void {
  const proto = HTMLFormElement.prototype;
  // Asked of the prototypes, since the form's own answers are what is overridden.
  const query = (element: Element): Element[] => [
    ...Element.prototype.querySelectorAll.call(element, LISTED),
  ];
  const attribute = (element: Element, name: string): string | null =>
    Element.prototype.getAttribute.call(element, name);
  const rootOf = (node: Node): Node => Node.prototype.getRootNode.call(node);
  const restores: Array<() => void> = [];
  let reads = 0;
  let busy = false;

  for (const name of names) {
    let holder: object | null = proto;
    let original: PropertyDescriptor | undefined;

    while (holder && !(original = Object.getOwnPropertyDescriptor(holder, name))) {
      holder = Object.getPrototypeOf(holder) as object | null;
    }

    if (!original) {
      throw new Error(`no ${name} to override`);
    }

    const real = original;
    const own = Object.getOwnPropertyDescriptor(proto, name);

    Object.defineProperty(proto, name, {
      configurable: true,
      get(this: HTMLFormElement): unknown {
        const value: unknown = real.get ? real.get.call(this) : real.value;

        // The search below reads the form as well.
        if (busy) {
          return value;
        }

        let control: Element | undefined;
        busy = true;

        try {
          const id = attribute(this, 'id');
          const elsewhere = [...(rootOf(this) as ParentNode).querySelectorAll(LISTED)].filter(
            (element) => id !== null && attribute(element, 'form') === id,
          );

          control = [...query(this), ...elsewhere].find(
            (element) => attribute(element, 'name') === name || attribute(element, 'id') === name,
          );
        } finally {
          busy = false;
        }

        if (!control) {
          return value;
        }

        reads += 1;

        if (reads > READ_LIMIT) {
          throw new Error(`a form answered for "${name}" with its control ${reads} times`);
        }

        return control;
      },
    });

    restores.push(() => {
      if (own) {
        Object.defineProperty(proto, name, own);
      } else {
        delete (proto as unknown as Record<string, unknown>)[name];
      }
    });
  }

  disarm = () => restores.forEach((restore) => restore());
}

/** The tree the readers walk: what `parseInert` hands them. */
const parsed = (html: string): DocumentFragment =>
  parseInert(document, document.implementation.createHTMLDocument(''), html).content;

/** Every element of a fragment that could still name itself on a form. */
const named = (content: DocumentFragment): Element[] => [
  ...content.querySelectorAll('[name], [id], [form]'),
];

describe('HTML-1: nothing in the tree the readers walk can name itself on a form', () => {
  // The pinned artifact is the tree. A form answers for a control only by the
  // control's `name` or `id`, so with neither left anywhere after the parse no
  // engine's form answers for anything but itself, whatever a DOM does with a
  // form's controls: happy-dom does nothing with them, and cannot show more.
  const SHAPES: ReadonlyArray<readonly [html: string, text: string, kept: string]> = [
    ['<form><input name="parentElement">text</form>', 'text', 'form > input'],
    ['<form><input name="parentNode">text</form>', 'text', 'form > input'],
    ['<form><input id="parentElement">text</form>', 'text', 'form > input'],
    ['<form><img name="parentNode" alt="i">text</form>', 'text', 'form > img[alt="i"]'],
    ['<form><button name="parentElement">b</button>text</form>', 'btext', 'form > button'],
    ['<ul><li><form><input id="parentNode">x</form></li></ul>', 'x', 'li > form > input'],
    [
      '<table><tr><td><form><input name="parentElement">cell</form></td></tr></table>',
      'cell',
      'td > form > input',
    ],
    [
      '<form id="x"><p>para <input name="parentElement"> tail</p></form>',
      'para  tail',
      'form > p > input',
    ],
    ['<form><input name="nodeName">text</form>', 'text', 'form > input'],
    ['<form><input name="getAttribute">text</form>', 'text', 'form > input'],
    ['<form><input name="childNodes">text</form>', 'text', 'form > input'],
    ['<form><input name="ownerDocument">text</form>', 'text', 'form > input'],
    ['<form><input name="hasAttribute">text</form>', 'text', 'form > input'],
    ['<form><input name="nodeType">text</form>', 'text', 'form > input'],
    ['<form><input name="removeAttribute">text</form>', 'text', 'form > input'],
    [
      '<form id="f"></form><p>text<input form="f" name="parentElement"></p>',
      'text',
      'form + p > input',
    ],
    [
      // A browser's parser ties the input to the form it has just closed.
      '<table><form></form><tr><td><input name="parentNode">x</td></tr></table>',
      'x',
      'td > input',
    ],
    [
      '<p>before</p><form><img name="parentElement" src="https://x.test/a.png"><span>t</span></form><p>after</p>',
      'beforetafter',
      'p + form > img[src="https://x.test/a.png"] + span',
    ],
  ];

  test.each(SHAPES)('%s', (html, text, kept) => {
    const content = parsed(html);

    expect(named(content)).toEqual([]);
    // The form is still there, with what it held, where it stood.
    expect(content.querySelectorAll('form')).toHaveLength(1);
    expect(content.querySelector(kept)).not.toBeNull();
    expect(content.textContent).toBe(text);
  });

  test('a form inside a form, and every other attribute of each', () => {
    // No parser nests one form in another from plain markup, and happy-dom's
    // does; a browser's is talked into it (`<form><div></form><form>`).
    const content = parsed(
      '<form class="outer" style="white-space: pre-wrap" dir="rtl" data-neditor-depth="2" name="o">' +
        'a <form class="inner" id="i" hidden><input name="parentNode" type="text" value="v">b</form> c</form>',
    );
    const outer = content.firstElementChild!;
    const inner = outer.firstElementChild!;
    const input = inner.firstElementChild!;

    expect(named(content)).toEqual([]);
    expect(content.childNodes).toHaveLength(1);
    expect([outer.localName, inner.localName, input.localName]).toEqual(['form', 'form', 'input']);
    expect(outer.getAttributeNames()).toEqual(['class', 'style', 'dir', 'data-neditor-depth']);
    expect(outer.getAttribute('style')).toBe('white-space: pre-wrap');
    expect(inner.getAttributeNames()).toEqual(['class', 'hidden']);
    expect(input.getAttributeNames()).toEqual(['type', 'value']);
    expect(content.textContent).toBe('a b c');
  });

  test('with no form in the HTML, every id, name and form attribute stays as it was', () => {
    // Nothing reads them today. A reader that comes to need one (an anchor's
    // name, a page's ids) finds them wherever no form is pasted with them.
    const html =
      '<h2 id="top">t</h2><p id="a"><a name="b" href="#top">x</a>' +
      '<input name="parentNode" form="f" id="c"><img name="d" alt=""></p>';
    const content = parsed(html);

    expect(
      named(content).map((element) => [
        element.localName,
        element.getAttribute('id'),
        element.getAttribute('name'),
        element.getAttribute('form'),
      ]),
    ).toEqual([
      ['h2', 'top', null, null],
      ['p', 'a', null, null],
      ['a', null, 'b', null],
      ['input', 'c', 'parentNode', 'f'],
      ['img', null, 'd', null],
    ]);
  });

  test('a form under markup nested 5,000 deep is reached without overflowing', () => {
    // happy-dom's selector search is recursive, and `querySelectorAll` over
    // this threw a RangeError: the elements are reached by a walk that keeps
    // its own stack (and here by a tree walker).
    const html = `${'<div>'.repeat(5_000)}<form><input name="parentNode" id="i">x</form>${'</div>'.repeat(5_000)}`;
    const walker = document.createTreeWalker(parsed(html), NodeFilter.SHOW_ELEMENT);
    let last: Node | null = null;

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      last = node;
    }

    expect((last as Element).localName).toBe('input');
    expect((last as Element).getAttributeNames()).toEqual([]);
    expect(shapes(blocksFromHtml(document, html))).toEqual([paragraph('x')]);
  });

  test('markup that spells the tag another way is disarmed too', () => {
    // The walk is skipped for HTML that cannot hold a form, which is told
    // from its text: every spelling the parser reads as the tag has to pass.
    for (const html of [
      '<FORM><input name="parentNode">text</FORM>',
      '<fOrM\n><input name="parentNode">text</form>',
      '<form/><input name="parentNode">text',
      '<p>a<form\tclass="x"><input name="parentNode">text',
    ]) {
      const content = parsed(html);

      expect(content.querySelectorAll('form')).toHaveLength(1);
      expect(named(content)).toEqual([]);
    }
  });

  test('a template inside the HTML keeps what it holds, and is not read', () => {
    const html =
      '<form><input name="parentNode">a</form>' +
      '<template><form><input name="parentNode" id="k">b</form></template>';
    const inner = parsed(html).querySelector('template')!.content;

    expect(named(parsed(html))).toEqual([]);
    expect(inner.querySelector('input')!.getAttributeNames()).toEqual(['name', 'id']);

    formsAnswerFor('parentNode');

    expect(shapes(blocksFromHtml(document, html))).toEqual([paragraph('a')]);
  });

  test('a form reads as it did: a block of its own, and no container', () => {
    // Each reading is the unfixed reader's, of a form no control names.
    expect(shapes(blocksFromHtml(document, '<b><form>one</form>two</b>'))).toEqual([
      { type: 'paragraph', depth: 0, content: [{ text: 'one\ntwo', marks: ['bold'] }] },
    ]);
    expect(shapes(blocksFromHtml(document, 'before <form>in</form> after'))).toEqual([
      paragraph('before\nin\nafter'),
    ]);
    expect(
      shapes(
        blocksFromHtml(
          document,
          '<form id="m" name="m"><span data-neditor-math="x^2" id="s">$x^2$</span></form><p>after</p>',
        ),
      ),
    ).toEqual([
      { type: 'paragraph', depth: 0, content: [{ text: '￼', math: 'x^2' }] },
      paragraph('after'),
    ]);
    expect(
      shapes(blocksFromHtml(document, '<form><p>one</p><p>two</p></form><p>three</p>')),
    ).toEqual([paragraph('one'), paragraph('two'), paragraph('three')]);
    expect(
      shapes(
        blocksFromHtml(
          document,
          '<form class="outer" style="white-space: pre-wrap" dir="rtl">a <form hidden><input name="q">b</form> c</form>',
        ),
      ),
    ).toEqual([paragraph('a \nb\n c')]);
  });
});

describe('HTML-1: a read with a form whose control is named for one of its properties', () => {
  // The names the reader asks an element for on its way through or up a
  // tree. Each one hung the read, threw out of it, or dropped the form.
  const NAMES = [
    'parentElement',
    'parentNode',
    'nodeName',
    'getAttribute',
    'hasAttribute',
    'childNodes',
    'ownerDocument',
    'nodeType',
  ] as const;

  test.each(NAMES)('%s: read as the text it holds', (name) => {
    formsAnswerFor(name);

    for (const control of [
      `<input name="${name}">`,
      `<input id="${name}">`,
      `<img name="${name}" alt="">`,
      `<button name="${name}"></button>`,
    ]) {
      expect(shapes(blocksFromHtml(document, `<form>${control}text</form>`))).toEqual([
        paragraph('text'),
      ]);
      expect(parseRichTextFromHtml(document, `<form>${control}text</form>`)).toEqual([
        { text: 'text' },
      ]);
    }

    expect(
      shapes(blocksFromHtml(document, `<ul><li><form><input id="${name}">x</form></li></ul>`)),
    ).toEqual([{ type: 'bulleted_list', depth: 0, content: [{ text: 'x' }] }]);
    expect(
      shapes(
        blocksFromHtml(
          document,
          `<table><tr><td><form><input name="${name}">cell</form></td><td>next</td></tr></table>`,
        ),
      ),
    ).toMatchObject([{ type: 'table', rows: [[[{ text: 'cell' }], [{ text: 'next' }]]] }]);
    expect(
      shapes(
        blocksFromHtml(document, `<form id="x"><p>para <input name="${name}"> tail</p></form>`),
      ),
    ).toEqual([paragraph('para tail')]);
    expect(
      shapes(
        blocksFromHtml(document, `<form id="f"></form><p>text<input form="f" name="${name}"></p>`),
      ),
    ).toEqual([paragraph('text')]);
    expect(
      shapes(
        blocksFromHtml(
          document,
          `<table><form id="t"></form><tr><td><input form="t" name="${name}">x</td></tr></table>`,
        ),
      ),
    ).toMatchObject([{ type: 'table', rows: [[[{ text: 'x' }]]] }]);
    expect(
      shapes(
        blocksFromHtml(
          document,
          `<p>before</p><form><img name="${name}" src="https://x.test/a.png"><span>t</span></form><p>after</p>`,
        ),
      ),
    ).toMatchObject([
      { type: 'paragraph', content: [{ text: 'before' }] },
      { type: 'image', src: 'https://x.test/a.png' },
      { type: 'paragraph', content: [{ text: 't' }] },
      { type: 'paragraph', content: [{ text: 'after' }] },
    ]);
  });

  test('a form is disarmed without being asked for anything a control can name', () => {
    // Its children and `removeAttribute` are names a control can take as
    // well, and a form asked for either answered with the control: the
    // children are read through the DOM's own accessor, and the call is the
    // template's.
    formsAnswerFor('removeAttribute', 'children');

    const content = parsed(
      '<form id="f" name="n"><input name="removeAttribute">a<input name="children">' +
        '<form id="g"><button id="removeAttribute"></button><p id="p">b</p></form></form>',
    );

    expect(named(content)).toEqual([]);
    expect(content.querySelectorAll('form')).toHaveLength(2);
    expect(content.textContent).toBe('ab');
  });
});

describe('HTML-1: disarming a form costs time in proportion to what it holds', () => {
  // happy-dom searches a list of an element's children to move one out of it
  // and to step from one to the next. Putting another element in the form's
  // place moved each child, and 80,000 took six seconds; a tree walker steps
  // from child to child, and took half a second over them.
  test('the parse of a form with many children', () => {
    // Sixteen times the children took 289 times as long with the children
    // moved (measured at 5,000), and 117 times with a tree walker.
    const inert = document.implementation.createHTMLDocument('');
    const children = (count: number) => {
      const html = `<form>${'<br>'.repeat(count)}</form>`;

      return () => {
        parseInert(document, inert, html);
      };
    };

    expect(growthOf(children, 20_000)).toBeLessThan(LINEAR);
  }, 120_000);

  test('the read of a form with many blocks', () => {
    const blocks = (count: number) => {
      const html = `<form>${'<p>a</p>'.repeat(count)}</form>`;

      return () => {
        blocksFromHtml(document, html);
      };
    };

    expect(growthOf(blocks, 5_000)).toBeLessThan(LINEAR);
  }, 120_000);
});

/* -------------------------------------------------------------------------- */
/* DOS-1, DOS-4, DOS-5, DOS-6: one long run of whitespace before a miss        */
/* -------------------------------------------------------------------------- */

describe('reading a long run of whitespace takes time in proportion to it', () => {
  // Each generator is its finding's. Unfixed, a run of 40,000 took a third of
  // a second to a second to read, and sixteen times the run 256 times as long.
  const SIZE = 2_500;

  const reading = (html: (run: string) => string, plain?: string) => (size: number) => {
    const source = html(' '.repeat(size));

    return () => {
      blocksFromHtml(document, source, plain === undefined ? {} : { plain });
    };
  };

  type Row = readonly [name: string, html: (run: string) => string, plain: string | undefined];

  test.each<Row>([
    ['DOS-1: before a paragraph’s first letter', (run) => `<p>${run}x</p>`, undefined],
    [
      'DOS-1: between two words, with the plain text beside it',
      (run) => `<p>Hello${run}world</p>`,
      'Hello world',
    ],
    [
      'DOS-1: line feeds in a list item',
      (run) => `<ul><li>${run.replace(/ /g, '\n')}x</li></ul>`,
      undefined,
    ],
    ['HTML-2: in a table cell', (run) => `<table><tr><td>a${run}b</td></tr></table>`, undefined],
    [
      'DOS-4: before a converted space, in a block that keeps its whitespace',
      (run) =>
        `<p style="white-space:pre-wrap">${run}x<span class="Apple-converted-space">&nbsp;</span>y</p>`,
      undefined,
    ],
    [
      'HTML-2: before a converted space, in a paragraph',
      (run) => `<p>a${run}b<span class="Apple-converted-space">&nbsp;</span>c</p>`,
      undefined,
    ],
    [
      'DOS-5: after `mso-list:` in a paragraph’s style',
      (run) => `<p style="mso-list:${run}x">a</p>`,
      undefined,
    ],
    [
      'DOS-6: after `font:` in the style of a Word item’s spacer',
      (run) =>
        `<p class="MsoListParagraph"><span>o</span><span style="font:${run} x">&nbsp;&nbsp;</span>a</p>`,
      undefined,
    ],
  ])(
    '%s',
    (_name, html, plain) => {
      expect(growthOf(reading(html, plain), SIZE)).toBeLessThan(LINEAR);
    },
    120_000,
  );

  test('the whitespace at the end of a block’s text is read as before', () => {
    // What `blockWhitespace` and `isDrawnConvertedSpace` asked a regex and now
    // read from the end: typed spaces, source layout, a converted space beside
    // a space and beside none.
    const texts = (html: string, plain?: string): string[] =>
      blocksFromHtml(document, html, plain === undefined ? {} : { plain }).map((block) =>
        block.content.map((run) => run.text).join(''),
      );

    // The last block of a paste keeps a space it ends with, and no line break.
    expect(texts('<p>one</p><p>Hello </p>')).toEqual(['one', 'Hello ']);
    expect(texts('<p>Hello\t</p>')).toEqual(['Hello ']);
    expect(texts('<p>Hello\f</p>')).toEqual(['Hello ']);
    expect(texts('<p>Hello <b>bold </b></p>')).toEqual(['Hello bold ']);
    expect(texts('<ul><li>item </li></ul>')).toEqual(['item ']);
    expect(texts('<p>Hello\n</p>')).toEqual(['Hello']);
    expect(texts('<p>Hello\r</p>')).toEqual(['Hello']);
    expect(texts('<p>Hello \n </p>')).toEqual(['Hello']);
    expect(texts('<p>Hello <b>bold\n</b></p>')).toEqual(['Hello bold']);
    expect(texts('<p>Hello</p>')).toEqual(['Hello']);
    // A no-break space is no whitespace there, and is one beside a converted space.
    expect(texts('<p>Hello \u00a0</p>')).toEqual(['Hello \u00a0']);
    expect(texts('<p>x\n\u00a0 </p>')).toEqual(['x \u00a0 ']);
    expect(texts('<p>a   b<span class="Apple-converted-space">&nbsp;</span>c</p>')).toEqual([
      'a b c',
    ]);
    expect(texts('<p>a <span class="Apple-converted-space">&nbsp;</span>c</p>')).toEqual(['a  c']);
    expect(texts('<p>a\u00a0<span class="Apple-converted-space">&nbsp;</span>c</p>')).toEqual([
      'a\u00a0 c',
    ]);
    expect(texts('<p>a\u00a0<span class="Apple-converted-space">&nbsp;</span></p>')).toEqual([
      'a\u00a0 ',
    ]);
    expect(texts('<p>a\n<span class="Apple-converted-space">&nbsp;</span>c</p>')).toEqual(['a c']);
    expect(texts('<p>a<span class="Apple-converted-space">&nbsp;</span>c</p>')).toEqual(['a c']);
  });

  test('Word’s list level and spacer are read as before', () => {
    const read = (html: string): unknown => shapes(blocksFromHtml(document, html));
    const item = (type: string, depth: number): unknown => [
      { type, depth, content: [{ text: 'a' }] },
    ];
    const spaced = (style: string): string =>
      `<p class="MsoListParagraph"><span>o</span><span style="${style}">&nbsp;&nbsp;</span>a</p>`;

    // `mso-list`, with and without space around the colon, and across a line.
    expect(
      read('<p style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">1.</span>a</p>'),
    ).toEqual(item('numbered_list', 1));
    expect(
      read('<p style="mso-list : l0 level3"><span style="mso-list:Ignore">·</span>a</p>'),
    ).toEqual(item('bulleted_list', 2));
    expect(
      read(
        '<p style="color:red; mso-list:\n l1 level3 lfo2;"><span style="mso-list:Ignore">a)</span>a</p>',
      ),
    ).toEqual(item('numbered_list', 2));
    expect(read(`<p style="mso-list:${' '.repeat(50)}level4">a</p>`)).toEqual(
      item('bulleted_list', 3),
    );
    expect(read(`<p style="mso-list:${' '.repeat(50)}x">a</p>`)).toEqual([paragraph('a')]);
    expect(read('<p style="mso-list:l0 nolevel2">a</p>')).toEqual([paragraph('a')]);

    // The spacer's 7pt: Word's own, WebKit's, spaced, after another value,
    // and the sizes that only end in it.
    expect(read(spaced('font:7.0pt &quot;Times New Roman&quot;'))).toEqual(
      item('bulleted_list', 0),
    );
    expect(read(spaced('font-size: 7pt'))).toEqual(item('bulleted_list', 0));
    expect(read(spaced('font :  7pt'))).toEqual(item('bulleted_list', 0));
    expect(read(spaced('color:red;font: normal 7.0pt x'))).toEqual(item('bulleted_list', 0));
    expect(read(spaced(`font:7pt${' '.repeat(50)}`))).toEqual(item('bulleted_list', 0));
    expect(read(spaced('font:17pt'))).toEqual([paragraph('o\u00a0\u00a0a')]);
    expect(read(spaced('font-size:7.5pt'))).toEqual([paragraph('o\u00a0\u00a0a')]);
    expect(read(spaced(`font:${' '.repeat(50)} x`))).toEqual([paragraph('o\u00a0\u00a0a')]);
  });
});

/* -------------------------------------------------------------------------- */
/* OUT: what `blocksToHtml` writes of a document nobody normalized             */
/* -------------------------------------------------------------------------- */

describe('OUT: blocksToHtml checks an image source on the way out', () => {
  const image = (src: string): Block[] => [
    { id: 'i', type: 'image', depth: 0, content: [{ text: 'cap' }], src, alt: 'x' },
  ];
  const NO_PICTURE =
    '<figure data-neditor-image="" data-neditor-alt="x">' +
    '<figcaption style="white-space: pre-wrap;">cap</figcaption></figure>';

  test.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    ' JaVa\tScRiPt:alert(1)',
    'vbscript:x',
    'blob:https://a.test/1',
  ])('%s is written as an image with no source', (src) => {
    const html = blocksToHtml(document, image(src));

    // What an image block with no picture is written as, which is what
    // normalizing the block would have left, and what `toMarkdown` writes.
    expect(html).toBe(NO_PICTURE);
    expect(blocksFromHtml(document, html)).toMatchObject([{ type: 'image', src: '', alt: 'x' }]);
  });

  test('a source normalizing keeps is written as it stands', () => {
    for (const src of ['https://a.test/i.png', '/i.png', '#i', 'data:image/png;base64,AAAA']) {
      expect(blocksToHtml(document, image(src))).toBe(
        `<figure><img src="${src}" alt="x">` +
          '<figcaption style="white-space: pre-wrap;">cap</figcaption></figure>',
      );
    }
  });
});

describe('OUT: blocksToHtml and a type that is no block type', () => {
  // `BLOCK_TAGS_OUT[type]` found `Object.prototype.constructor`, and the
  // element was named for its source text; a type it did not know made an
  // `<undefined>`.
  test.each(['constructor', 'toString', '__proto__', 'nope'])(
    '%s is written as a paragraph',
    (type) => {
      const blocks = [{ id: 'a', type, depth: 0, content: [{ text: 'x' }] }] as unknown as Block[];

      expect(blocksToHtml(document, blocks)).toBe('<p style="white-space: pre-wrap;">x</p>');
    },
  );
});
