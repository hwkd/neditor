// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';

import type { Block, Mark, TextRun } from './index.ts';
import {
  blocksFromHtml,
  blocksFromMarkdown,
  blocksToHtml,
  createEditor,
  normalizeDocument,
  richToPlainText,
  toMarkdown,
} from './index.ts';
import { LINEAR, growth, ratioOf } from './test-timing.ts';

/**
 * Round-trip properties.
 *
 * `toMarkdown` output is parsed again by `blocksFromMarkdown`, and `blocksToHtml`
 * output by `blocksFromHtml` — that is how the clipboard and every save/reload
 * cycle work. So both pairs must be inverses, and where they are not, a user
 * silently loses content.
 *
 * The suite is green, but it is not claiming the editor round-trips everything:
 * `KNOWN_MARKDOWN_FAILURES` and `KNOWN_HTML_FAILURES` below are an inventory of
 * cases that are currently broken, each tagged with its audit finding. The test
 * asserts BOTH directions — untagged cases must round-trip, and tagged cases
 * must still fail. So fixing one of them turns this suite red and tells you to
 * delete its line, and the registry can never quietly go stale.
 */

let counter = 0;
const b = (over: Partial<Block>): Block =>
  ({ id: `b${++counter}`, type: 'paragraph', depth: 0, content: [], ...over }) as Block;
const t = (text: string, extra: Record<string, unknown> = {}) => [{ text, ...extra }];
/** One inline formula: the atom character, carrying its TeX. */
const m = (tex: string) => ({ text: '\uFFFC', math: tex });
/** A URL longer than the inline rules reach, holding what they would read. */
const LONG_URL = `https://a.test/${'b'.repeat(2100)}/_x_/*y*/~~z~~?p=$5$`;

const CORPUS: Record<string, Block[]> = {
  'front matter': [
    b({ type: 'code', language: 'frontmatter', content: t('title: Hi\ntags: [a, b]\n\n# c') }),
    b({ content: t('after') }),
  ],
  'front matter that is no YAML': [
    b({ type: 'code', language: 'frontmatter', content: t('just prose') }),
  ],
  'front matter holding its own closer': [
    b({ type: 'code', language: 'frontmatter', content: t('a: b\n---\nc: d') }),
  ],
  'front matter as the first block in a callout': [
    b({ type: 'callout', icon: '\u{1F4A1}', content: t('x') }),
    b({ type: 'code', language: 'frontmatter', content: t('title: A'), depth: 1 }),
  ],
  'front matter below the top': [
    b({ content: t('first') }),
    b({ type: 'code', language: 'frontmatter', content: t('title: Hi') }),
  ],
  'a divider, then text like a key': [b({ type: 'divider' }), b({ content: t('note: this') })],
  'relative links': [
    b({
      content: [
        { text: 'a', link: './x.md' },
        { text: 'b', link: '../y/z.md#h' },
        { text: 'c', link: 'docs/a_b_(c).md' },
        { text: 'd', link: '?page=2' },
      ],
    }),
  ],
  'relative image': [b({ type: 'image', src: '../img/a b.png', alt: 'x' })],
  'linked image': [
    b({ type: 'image', src: 'a.png', alt: 'x [y]', href: 'https://a.test/M_(p)?a=1&b=2' }),
  ],
  'linked image with a width and a caption': [
    b({ type: 'image', src: '/a.png', width: 50, href: 'docs/x.md', content: t('caption') }),
  ],
  'subscript, superscript and highlight': [
    b({
      content: [
        { text: 'H' },
        { text: '2', marks: ['subscript'] },
        { text: 'O x' },
        { text: '2', marks: ['superscript'] },
        { text: ' lit ', marks: ['highlight'] },
        { text: 'both', marks: ['bold', 'highlight'] },
        { text: 'a*b', marks: ['superscript'], link: 'https://a.test/' },
      ],
    }),
  ],
  'callout of every named type': [
    '\u2139\uFE0F',
    '\u{1F4A1}',
    '\u2757',
    '\u26A0\uFE0F',
    '\u{1F41B}',
  ].map((icon) => b({ type: 'callout', icon, content: t('text') })),
  'named callout whose text reads as another block': [
    '# x',
    '- x',
    '---',
    '1. x',
    '> x',
    '[!TIP] x',
    '[x=1]',
    '$$',
    '| a |',
  ].map((text) => b({ type: 'callout', icon: '\u26A0\uFE0F', content: t(text) })),
  'callout text with line breaks': [
    b({ type: 'callout', icon: '\u{1F4A1}', content: t('a\nb\n\n- c\n') }),
    b({ type: 'callout', icon: '\u{1F389}', content: t('a\nb') }),
  ],
  'callout holding blocks': [
    b({ type: 'bulleted_list', content: t('item') }),
    b({ type: 'callout', icon: '\u26A0\uFE0F', depth: 1, content: t('careful') }),
    b({ type: 'numbered_list', depth: 2, content: t('one') }),
    b({ type: 'bulleted_list', depth: 3, content: t('inner') }),
    b({ type: 'code', language: 'js', depth: 2, content: t('[!TIP]\n\n  x') }),
    b({ type: 'callout', icon: '\u{1F389}', depth: 2, content: t('nested') }),
    b({ depth: 3, content: t('deepest') }),
    b({ depth: 1, content: t('after it') }),
  ],
  'callout with no text of its own': [
    b({ type: 'callout', icon: '\u2139\uFE0F' }),
    b({ depth: 1, content: t('child') }),
  ],
  'text in brackets that would be an equation': [
    b({ content: t('[x=1]') }),
    b({ content: t('[a^2]\nmore') }),
    b({ content: t('[plain]') }),
    b({ content: t('a \\(b\\) and \\[c\\]') }),
  ],
  'plain paragraph': [b({ content: t('hello world') })],
  'bold run': [b({ content: [{ text: 'a ' }, { text: 'bold', marks: ['bold'] }] })],
  'italic after space': [b({ content: [{ text: 'a ' }, { text: 'it', marks: ['italic'] }] })],
  'italic after word char': [
    b({ content: [{ text: 'Chapter' }, { text: 'One', marks: ['italic'] }] }),
  ],
  'bold+italic': [b({ content: [{ text: 'a' }, { text: 'b', marks: ['bold', 'italic'] }] })],
  underline: [b({ content: t('u', { marks: ['underline'] }) })],
  strike: [b({ content: t('s', { marks: ['strikethrough'] }) })],
  'inline code': [b({ content: t('c', { marks: ['code'] }) })],
  'simple link': [b({ content: t('site', { link: 'https://a.test/' }) })],
  'link with paren': [b({ content: t('Mercury', { link: 'https://a.test/M_(planet)' }) })],
  // A tag rule took its inner text's first occurrence in the match for where
  // the text starts -- the tag's own letter, when the text begins with it --
  // so the inner mark was deleted with the wrong character: `<u>**u**</u>`
  // came back underlined only.
  'bold+underline whose text is the tag letter': [
    b({ content: [{ text: 'a' }, { text: 'u', marks: ['bold', 'underline'] }, { text: 'b' }] }),
  ],
  'code+underline whose text is the tag letter': [
    b({ content: [{ text: 'a' }, { text: 'u', marks: ['code', 'underline'] }, { text: 'b' }] }),
  ],
  'bold+strike whose text is the tag letter': [
    b({ content: [{ text: 'a' }, { text: 's', marks: ['bold', 'strikethrough'] }, { text: 'b' }] }),
  ],
  'bold+code whose text is a letter of the tag': [
    b({ content: [{ text: 'a' }, { text: 'o', marks: ['bold', 'code'] }, { text: 'b' }] }),
  ],
  // Base64 wrapped at 76 columns, as mail and many generators write it. The
  // newline went into the model, the writer percent-encoded it, and the
  // reader refused the `%`, so the image came back as a paragraph of base64.
  'image with wrapped base64': [
    b({ type: 'image', src: 'data:image/png;base64,iVBORw0KGgo\nAAAANSUhEUg==', alt: 'logo' }),
  ],
  heading1: [b({ type: 'heading1', content: t('Title') })],
  'empty heading1': [b({ type: 'heading1', content: [] })],
  'empty quote': [b({ type: 'quote', content: [] })],
  'empty todo': [b({ type: 'todo', content: [], checked: false })],
  'empty bulleted': [b({ type: 'bulleted_list', content: [] })],
  'empty callout': [b({ type: 'callout', content: [], icon: '\u{1F4A1}' })],
  'empty toggle': [b({ type: 'toggle', content: [], collapsed: false })],
  quote: [b({ type: 'quote', content: t('quoted') })],
  'quote starting with emoji': [b({ type: 'quote', content: t('\u{1F525} hot take') })],
  'callout emoji icon': [b({ type: 'callout', content: t('note'), icon: '\u{1F4A1}' })],
  'callout arrow icon': [b({ type: 'callout', content: t('note'), icon: '→' })],
  'bulleted list': [b({ type: 'bulleted_list', content: t('one') })],
  'nested list': [
    b({ type: 'bulleted_list', content: t('one') }),
    b({ type: 'bulleted_list', content: t('two'), depth: 1 }),
  ],
  'numbered list': [b({ type: 'numbered_list', content: t('first') })],
  todo: [b({ type: 'todo', content: t('task'), checked: true })],
  divider: [b({ type: 'divider', content: [] })],
  'paragraph of dashes': [b({ content: t('---') })],
  'paragraph of asterisks': [b({ content: t('***') })],
  'code block': [b({ type: 'code', content: t('const a = 1;') })],
  'code block with fence': [b({ type: 'code', content: t('```js\nx = 1\n```') })],
  // R2-PARSE-7: a line that starts with three backticks and holds another is a
  // code span in chat apps and in CommonMark, never an opening fence.
  'text in triple backticks, then a line': [
    b({ content: t('```npm install```') }),
    b({ content: t('then run it') }),
  ],
  'code run in triple backticks, then a line': [
    b({ content: t('a```b', { marks: ['code'] }) }),
    b({ content: t('then run it') }),
  ],
  image: [b({ type: 'image', src: 'https://a.test/x.png', alt: 'cat' })],
  'image with a width': [b({ type: 'image', src: 'https://a.test/x.png', alt: 'cat', width: 50 })],
  'image with a width, a caption and neighbours': [
    b({ content: t('above') }),
    b({
      type: 'image',
      src: 'https://a.test/x.png?a=1&amp;b=2',
      alt: 'say "hi" <b> & go | `x`',
      width: 1,
      content: [{ text: 'A ' }, { text: 'cat', marks: ['bold'] }, { text: '\nline two' }],
    }),
    b({ content: t('below') }),
  ],
  'image with a width in a list': [
    b({ type: 'bulleted_list', content: t('item') }),
    b({ type: 'image', src: '/a(1).png', alt: '', width: 100, depth: 1 }),
  ],
  // The writer's own image tag, as text somebody wrote about it.
  'text that spells an image tag': [
    b({ content: t('<img src="https://a.test/x.png" alt="cat" width="50%" />') }),
    b({ type: 'code', content: t('<img src="https://a.test/x.png" alt="" width="50%" />') }),
  ],
  'image with paren in src': [b({ type: 'image', src: 'https://a.test/a(1).png', alt: 'cat' })],
  table: [
    b({
      type: 'table',
      rows: [
        [t('h1'), t('h2')],
        [t('a'), t('b')],
      ],
    }),
  ],
  'table with pipe in cell': [
    b({
      type: 'table',
      rows: [
        [t('a|b'), t('c')],
        [t('d'), t('e')],
      ],
    }),
  ],
  'text with asterisks': [b({ content: t('2 * 3 * 4') })],
  'text with underscore': [b({ content: t('snake_case_name') })],
  'text with brackets': [b({ content: t('array[0] and [x](y)') })],
  'soft break': [b({ content: t('line one\nline two') })],
  'empty paragraph between': [b({ content: t('A') }), b({ content: [] }), b({ content: t('B') })],
  // F1 (e2e finding): the reader trims every line, so whitespace at either edge
  // of a block's text was lost -- and Enter mid-sentence leaves exactly that.
  'leading space': [b({ content: t(' one') })],
  'trailing space': [b({ content: t('one ') })],
  'tab-led paragraph': [b({ content: t('\tTab') })],
  'edge spaces in a heading': [b({ type: 'heading1', content: t(' Title ') })],
  'bullet with a leading space': [b({ type: 'bulleted_list', content: t(' one') })],
  'bold run after a leading space': [
    b({ content: [{ text: ' ' }, { text: 'bold', marks: ['bold'] }] }),
  ],
  'edge whitespace in a table cell': [
    b({
      type: 'table',
      rows: [
        [t(' a '), t('b')],
        [t('c'), t(' ')],
      ],
    }),
  ],
  // The escape that makes the one above possible must not eat this.
  'literal numeric reference': [b({ content: t('write &#32; or &#x20; for a space') })],
  // Found auditing F1: decoding references everywhere corrupted hrefs.
  'link whose href holds a numeric reference': [
    b({ content: t('x', { link: 'https://a.test/?q=a&#38;b' }) }),
  ],
  'code span holding a numeric reference': [b({ content: t('&#169;', { marks: ['code'] }) })],
  // F14 (found auditing F1): a newline at either edge of a block -- Shift+Enter
  // at the end of one -- was dropped the same way edge spaces were.
  'trailing newline': [b({ content: t('a\n') })],
  'leading newline': [b({ content: t('\na') })],
  'newlines and spaces at both edges': [b({ content: t(' \na b\n ') })],
  'trailing literal backslash then newline': [b({ content: t('a\\\n') })],
  // A11 (audit): whitespace at the edge of a marked run was written outside
  // its delimiters, so the mark on it was lost -- invisible for bold, visible
  // as a gap in an underline, a strike, a code span or a link.
  'bold run with edge spaces, mid-text': [
    b({ content: [{ text: 'a' }, { text: ' x ', marks: ['bold'] }, { text: 'b' }] }),
  ],
  'bold run with edge spaces, whole block': [b({ content: t(' x ', { marks: ['bold'] }) })],
  'bold on a lone space': [
    b({ content: [{ text: 'a' }, { text: ' ', marks: ['bold'] }, { text: 'b' }] }),
  ],
  'italic run with edge spaces, mid-text': [
    b({ content: [{ text: 'a' }, { text: ' x ', marks: ['italic'] }, { text: 'b' }] }),
  ],
  'italic run with edge spaces, whole block': [b({ content: t(' x ', { marks: ['italic'] }) })],
  'italic on a lone space': [
    b({ content: [{ text: 'a' }, { text: ' ', marks: ['italic'] }, { text: 'b' }] }),
  ],
  'strikethrough run with edge spaces, mid-text': [
    b({ content: [{ text: 'a' }, { text: ' x ', marks: ['strikethrough'] }, { text: 'b' }] }),
  ],
  'strikethrough run with edge spaces, whole block': [
    b({ content: t(' x ', { marks: ['strikethrough'] }) }),
  ],
  'strikethrough on a lone space': [
    b({ content: [{ text: 'a' }, { text: ' ', marks: ['strikethrough'] }, { text: 'b' }] }),
  ],
  'underline run with edge spaces, mid-text': [
    b({ content: [{ text: 'a' }, { text: ' x ', marks: ['underline'] }, { text: 'b' }] }),
  ],
  'underline run with edge spaces, whole block': [
    b({ content: t(' x ', { marks: ['underline'] }) }),
  ],
  'underline on a lone space': [
    b({ content: [{ text: 'a' }, { text: ' ', marks: ['underline'] }, { text: 'b' }] }),
  ],
  'code run with edge spaces, mid-text': [
    b({ content: [{ text: 'a' }, { text: ' x ', marks: ['code'] }, { text: 'b' }] }),
  ],
  'code run with edge spaces, whole block': [b({ content: t(' x ', { marks: ['code'] }) })],
  'code on a lone space': [
    b({ content: [{ text: 'a' }, { text: ' ', marks: ['code'] }, { text: 'b' }] }),
  ],
  'link text with edge spaces': [
    b({ content: [{ text: 'a' }, { text: ' x ', link: 'https://a.test/' }, { text: 'b' }] }),
  ],
  'bold and underlined, edge spaces': [
    b({ content: [{ text: 'a' }, { text: ' x ', marks: ['bold', 'underline'] }, { text: 'b' }] }),
  ],
  'bold link, edge spaces': [
    b({
      content: [
        { text: 'a' },
        { text: ' x ', marks: ['bold'], link: 'https://a.test/' },
        { text: 'b' },
      ],
    }),
  ],
  'italic code, edge spaces': [
    b({ content: [{ text: 'a' }, { text: ' x ', marks: ['code', 'italic'] }, { text: 'b' }] }),
  ],
  // F15 (found fixing A11): an emphasis rule fired inside a link destination
  // before its `)` arrived, so `_y_` in a URL came back as `y`.
  'link whose destination holds underscores': [
    b({ content: t('x', { link: 'https://a.test/_y_/z' }) }),
  ],
  'link whose destination holds asterisks': [
    b({ content: t('x', { link: 'https://a.test/*y*' }) }),
  ],
  'link whose destination holds backticks': [
    b({ content: t('x', { link: 'https://a.test/`y`' }) }),
  ],
  // A11 (audit): the caption was not written to Markdown at all.
  'image with a caption': [
    b({ type: 'image', src: 'https://a.test/x.png', alt: 'cat', content: t('A cat') }),
  ],
  'image with a formatted caption': [
    b({
      type: 'image',
      src: 'https://a.test/x.png',
      alt: 'cat',
      content: [
        { text: 'See ' },
        { text: 'this', marks: ['bold'] },
        { text: ' ' },
        { text: 'link', link: 'https://a.test/' },
      ],
    }),
  ],
  'image with a caption edged in spaces': [
    b({ type: 'image', src: 'https://a.test/x.png', alt: 'cat', content: t(' cap ') }),
  ],
  'empty image with a caption': [b({ type: 'image', src: '', alt: '', content: t('coming soon') })],
  // F4 (e2e finding): an image with no source came back as literal "![]()".
  'empty image': [b({ type: 'image', src: '', alt: '' })],
  'empty image with alt': [b({ type: 'image', src: '', alt: 'pending' })],
  // An image below a list item, a to-do or a toggle is written outside the
  // item with its depth, and read back to the same place among its siblings.
  'images among a list item’s children': [
    b({ type: 'bulleted_list', content: t('item') }),
    b({ type: 'image', src: 'https://a.test/1.png', alt: 'one', depth: 1 }),
    b({ type: 'bulleted_list', content: t('child'), depth: 1 }),
    b({ type: 'image', src: 'https://a.test/2.png', alt: 'two', depth: 2 }),
    b({ type: 'code', content: t('c'), depth: 1 }),
    b({ type: 'image', src: 'https://a.test/3.png', alt: 'three', depth: 1 }),
  ],
  'an image under a to-do': [
    b({ type: 'todo', content: t('task'), checked: true }),
    b({ type: 'image', src: 'https://a.test/x.png', alt: 'shot', depth: 1 }),
  ],
  'an image under a collapsed toggle': [
    b({ type: 'toggle', content: t('more'), collapsed: true }),
    b({ type: 'image', src: 'https://a.test/x.png', alt: 'hidden', depth: 1 }),
    b({ type: 'paragraph', content: t('after'), depth: 1 }),
  ],
  'long block with bold': [
    b({ content: [{ text: 'x'.repeat(2100) }, { text: 'bold', marks: ['bold'] }] }),
  ],

  // Math. TeX is written between dollars exactly as it stands and read back
  // from the source between them, so every character the writer escapes in
  // prose has a case here inside a formula.
  'inline formula': [b({ content: [{ text: 'Let ' }, m('x^2'), { text: ' be' }] })],
  'formula holding Markdown punctuation': [
    // `<1>`: a `<` no tag can start with goes out as it stands. One that can
    // is written with a space after it, registered below. So is a `]` a `(`
    // or a `:` follows; `[0,1]` before anything else goes out as it stands.
    b({ content: [m('a_1 * b_2 + \\|x\\| + [0,1][y] + \\#\\&\\_ + `c` + <1>')] }),
  ],
  'formula holding a tag opener': [b({ content: [m('a<b + <u> + </i> + <!x + <?y')] })],
  'display TeX holding a tag opener': [b({ type: 'math', content: t('x\n<script>y</script>') })],
  'formula holding a label closer': [b({ content: [m('f[0,1](y) + [a,b]:=c')] })],
  'display TeX holding a label closer': [
    b({ type: 'math', content: t('x\n[r]: y\n![a](b) + [c](d)') }),
  ],
  'formula holding emphasis that would close': [b({ content: [m('a*b*c + __d__ + ~~e~~')] })],
  'formula with an escaped dollar': [b({ content: [m('\\$5 + x')] })],
  'formula ending in a TeX line break': [b({ content: [m('a \\\\')] })],
  'adjacent formulas': [b({ content: [m('\\alpha'), m('b')] })],
  'formula between bold runs': [
    b({
      content: [{ text: 'a', marks: ['bold'] }, m('x'), { text: 'b', marks: ['bold'] }],
    }),
  ],
  'formula after a literal dollar': [b({ content: [{ text: 'US$' }, m('5')] })],
  'formula opening a heading': [
    b({ type: 'heading2', content: [m('\\mathbb{R}'), { text: ' is' }] }),
  ],
  'formula in a list item': [b({ type: 'bulleted_list', content: [{ text: 'take ' }, m('n')] })],
  'formula in an image caption': [
    b({ type: 'image', src: 'https://a.test/x.png', alt: 'plot', content: [m('y = e^x')] }),
  ],
  'formulas with pipes in a table cell': [
    b({
      type: 'table',
      rows: [
        [[m('|x| + \\|y\\|')], t('h')],
        [t('a'), [{ text: 'b ' }, m('a|b')]],
      ],
    }),
  ],
  'formula inside a link label': [
    b({ content: [{ text: 'see ', link: 'https://a.test/' }, m('x'), { text: ' here' }] }),
  ],
  'text with dollars': [b({ content: t('costs $5 and $6, or $$ even, or US$') })],
  'text that looks like a formula': [b({ content: t('$x$ and $$y$$') })],
  'code span holding dollars': [b({ content: t('echo $HOME $x$', { marks: ['code'] }) })],
  'display equation': [b({ type: 'math', content: t('\\int_0^1 x\\,dx') })],
  'multi-line display equation': [
    b({ type: 'math', content: t('\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}') }),
  ],
  'display equation whose rows look like a table': [
    b({ type: 'math', content: t('| a | b |\n|---|---|') }),
  ],
  'display equation with edge newlines': [b({ type: 'math', content: t('\nx\n') })],
  'empty display equation': [b({ type: 'math', content: [] })],
  'display equation nested under a bullet': [
    b({ type: 'bulleted_list', content: t('item') }),
    b({ type: 'math', content: t('a\nb'), depth: 1 }),
  ],
  // Audit round 1.
  // A digit after a formula is written as a reference: bare, Pandoc's rule
  // (which the reader follows so `$5-$10` stays a price) refuses the close.
  'formula followed by a digit': [b({ content: [m('x'), { text: '2 apples' }] })],
  // A `$` in a finished code span is code, not an opener for the next `$`.
  'code span holding a dollar before a formula': [
    b({ content: [{ text: '$a', marks: ['code'] }, { text: ',' }, m('b')] }),
  ],
  'shell variable in code before a formula': [
    b({ content: [{ text: 'echo $HOME', marks: ['code'] }, { text: '/' }, m('x')] }),
  ],
  // A `$` in an autolink's text paired with a formula's after it.
  'URL holding a dollar before a formula': [
    b({ content: [{ text: 'see https://a.test/?q=$x (' }, m('y'), { text: ')' }] }),
  ],
  // TeX ends a line with a lone backslash for a control space: in an
  // equation that is no soft break, and the line is not joined to the next.
  'display equation with a control space at a line end': [
    b({ type: 'math', content: t('a\\\nb') }),
  ],
  // The writer spells this code span as HTML with `]` escaped, so its `](` is
  // never an open destination when the formula after it closes.
  'code span holding a link opener before a formula': [
    b({ content: [{ text: 'f](x', marks: ['code'] }, m('y')] }),
  ],
  // Audit round 2. A code span's `$` is code: written bare against the
  // formula's opener (`` `x$`$y$ ``), it read as a doubled `$$` and the
  // formula came back as text -- in every block that holds runs.
  'formula after a code span ending in a dollar': [
    b({ content: [{ text: 'x$', marks: ['code'] }, m('y')] }),
  ],
  'formula after a code span that is one dollar': [
    b({ content: [{ text: '$', marks: ['code'] }, m('y')] }),
  ],
  'formula after a code span ending in two dollars, then a digit': [
    b({ content: [{ text: 'a$$', marks: ['code'] }, m('y'), { text: '2' }] }),
  ],
  'formulas between code spans of dollars': [
    b({
      content: [
        { text: '$', marks: ['code'] },
        m('x'),
        { text: '$', marks: ['code'] },
        m('y'),
        { text: '$', marks: ['code'] },
      ],
    }),
  ],
  'formula after a dollar code span in a heading': [
    b({ type: 'heading3', content: [{ text: 'x$', marks: ['code'] }, m('y')] }),
  ],
  'formula after a dollar code span in a list item': [
    b({ type: 'numbered_list', content: [{ text: 'x$', marks: ['code'] }, m('y')] }),
  ],
  'formula after a dollar code span in a quote': [
    b({ type: 'quote', content: [{ text: 'x$', marks: ['code'] }, m('y')] }),
  ],
  'formula after a dollar code span in a table cell': [
    b({
      type: 'table',
      rows: [
        [[{ text: 'x$', marks: ['code'] }, m('y')], t('h')],
        [t('a'), [{ text: '$', marks: ['code'] }, m('z'), { text: '1' }]],
      ],
    }),
  ],
  'formula after a dollar code span inside a link': [
    b({
      content: [
        { text: 'x$', marks: ['code'], link: 'https://a.test/' },
        m('y'),
        { text: 'z', link: 'https://a.test/' },
      ],
    }),
  ],
  // A `$` in a URL is written in an autolink unless a bare `$` follows it in
  // the block, which the reader would pair with once the autolink closed.
  'URL holding dollars, no formula': [
    b({ content: t('see https://h.test/?$filter=a&$top=2 now') }),
  ],
  'URL holding a dollar after a formula': [
    b({ content: [m('y'), { text: ' at https://h.test/?$top=2' }] }),
  ],
  'URL holding a dollar before a code span holding one': [
    b({ content: [{ text: 'see https://a.test/?q=$x ' }, { text: 'a$', marks: ['code'] }] }),
  ],
  'URL holding a dollar before a formula, in a table cell': [
    b({
      type: 'table',
      rows: [
        [[{ text: 'https://a.test/a$b c ' }, m('y')], t('h')],
        [t('https://h.test/?$top=2'), t('b')],
      ],
    }),
  ],
  'struck URL holding a dollar before a formula': [
    b({
      content: [{ text: 'https://a.test/a$b c', marks: ['strikethrough'] }, m('y')],
    }),
  ],
  // U+FFFF is what a code span's `$` is read as (`CODE_DOLLAR`), a barrier
  // to the formula rule: TeX holding it was written `$a￿b$` and read
  // back as text. It means nothing in TeX, so the model drops it.
  'inline TeX holding U+FFFF': [b({ content: [m('a￿b')] })],
  // The reader refuses a destination holding the formula atom, and a
  // relative href is kept as it was written (`sanitizeUrl`), so a literal
  // U+FFFC there lost the link. Registered below: it comes back encoded.
  'relative link whose href holds U+FFFC': [b({ content: t('x', { link: '/a￼' }) })],
  'image whose src holds U+FFFC': [b({ type: 'image', src: '/i￼.png', alt: 'p' })],
  // A `](` with no label before it opens no destination (`labelStart` in
  // inline-rules.ts), so the `$` after it closes the formula.
  // A link opener or an autolink opener inside TeX is the TeX's: only one
  // that opened before the formula's `$` holds it. Asked of the whole line,
  // each held the formula open, and `$[0,1](x$)` -- an interval in
  // parentheses -- came back as text. The writer no longer writes a `](` in
  // TeX (registered below), so what the reader makes of one is pinned from
  // the Markdown itself, in `audit-6dec-markdown.test.ts`.
  'inline TeX holding an unclosed link opener': [b({ content: [m('x \\in ]0,1](')] })],
  'inline TeX holding a labelled link opener, in parentheses': [
    b({ content: [...t('(see '), m('[0,1](x'), ...t(')')] }),
  ],
  'inline TeX holding a link opener, a ")" straight after': [
    b({ content: [m('[a](b'), ...t(')')] }),
  ],
  'inline TeX holding an autolink opener': [b({ content: [m('a<http://b')] })],
  // Known failures, registered below.
  'inline TeX with a backtick, beside a code span in a table cell': [
    b({
      type: 'table',
      rows: [
        [[m('a`b'), { text: '\nc ' }, { text: 'd', marks: ['code'] }], t('h')],
        [t('x'), t('y')],
      ],
    }),
  ],
  'inline TeX holding a bare dollar': [b({ content: [m('a$b'), ...t('5 and '), m('c')] })],
  'inline TeX holding a bare dollar, in a table cell': [
    b({
      type: 'table',
      rows: [
        [[m('\\text{if $|x|$}')], t('h')],
        [t('x'), t('y')],
      ],
    }),
  ],
  'inline TeX holding a bare dollar and a \\)': [b({ content: [m('a$b\\)')] })],
  'inline TeX ending in an unpaired backslash': [b({ content: [m('x\\')] })],
  'display TeX holding a $$ line': [b({ type: 'math', content: t('a\n$$\nb') })],
  'inline formula longer than the reader reaches': [b({ content: [m('x'.repeat(2100))] })],
  'link longer than the reader reaches': [b({ content: t('see', { link: LONG_URL }) })],
  // The fields a block carries beside its text.
  heading4: [b({ type: 'heading4', content: t('Four') })],
  heading5: [b({ type: 'heading5', content: t('Five') })],
  heading6: [b({ type: 'heading6', content: t('Six') })],
  'numbered list from 5': [
    b({ type: 'numbered_list', content: t('five'), start: 5 }),
    b({ type: 'numbered_list', content: t('six') }),
  ],
  'numbered list from 0, nested under one from 3': [
    b({ type: 'numbered_list', content: t('three'), start: 3 }),
    b({ type: 'numbered_list', content: t('zero'), depth: 1, start: 0 }),
    b({ type: 'numbered_list', content: t('four') }),
  ],
  'two numbered lists apart, the second from 7': [
    b({ type: 'numbered_list', content: t('one') }),
    b({ content: t('between') }),
    b({ type: 'numbered_list', content: t('seven'), start: 7 }),
  ],
  'code block naming its language': [b({ type: 'code', content: t('let a;'), language: 'ts' })],
  'code block naming c++': [b({ type: 'code', content: t('int a;'), language: 'c++' })],
  'table with aligned columns': [
    b({
      type: 'table',
      rows: [
        [t('h1'), t('h2'), t('h3')],
        [t('a'), t('b'), t('c')],
      ],
      align: ['center', null, 'right'],
    }),
  ],
};

/** Currently broken through `toMarkdown` -> `blocksFromMarkdown`. */
const KNOWN_MARKDOWN_FAILURES: Record<string, string> = {
  // Markdown has no way to express an empty paragraph: the writer emits a blank
  // line and the reader skips blank lines. The HTML path preserves them.
  'empty paragraph between': 'documented gap: Markdown cannot express an empty paragraph',
  // Each of the next three is invalid TeX, which no spelling can carry: a
  // `\)` ends math mode in TeX as it ends the span here, a trailing
  // backslash escapes the closing `$`, and a `$$` line ends display math.
  // The HTML path carries the TeX in an attribute and keeps all three.
  'inline TeX holding a bare dollar and a \\)': 'invalid TeX: the \\) ends the formula early',
  'inline TeX ending in an unpaired backslash': 'invalid TeX: the backslash escapes the closing $',
  'display TeX holding a $$ line': 'invalid TeX: a $$ line closes the equation early',
  // GFM pairs backticks across a cell before any inline parsing, so a lone
  // one in TeX pairs with a code span's, and the <br> between them is code.
  'inline TeX with a backtick, beside a code span in a table cell':
    "a backtick in TeX pairs with a code span's in the cell's line",
  // The reader looks back INLINE_SPAN_LIMIT characters for an opening `$`,
  // and a formula has no other spelling to cut it into.
  'inline formula longer than the reader reaches': 'beyond INLINE_SPAN_LIMIT, as for any span',
  // The link rule reaches back no further than any other, and a URL has no
  // shorter spelling: a long signed or tracking URL comes back as its
  // Markdown, with no link (its text intact, pinned below). HTML carries it.
  'link longer than the reader reaches': 'beyond INLINE_SPAN_LIMIT, as for any span',
  // Kept as a link, which is what `formula atom in a link destination` below
  // pins: the writer percent-encodes the atom, so the same resource comes
  // back under another spelling, as `/a b` comes back `/a%20b`.
  'relative link whose href holds U+FFFC': 'the atom comes back percent-encoded, %EF%BF%BC',
  // A `<` a letter, `/`, `!` or `?` follows is written with a space after
  // it, which math mode ignores: TeX written raw was HTML -- an `<img
  // onerror>`, a `<script>` line -- to every reader with no math extension
  // (SECOUT-1). The reader keeps the space, so `a<b` comes back `a< b`, and
  // a second trip keeps that as it is. HTML carries the TeX in an attribute.
  'formula holding a tag opener': 'a < that could open a tag comes back with a space after it',
  'display TeX holding a tag opener': 'a < that could open a tag comes back with a space after it',
  'inline TeX holding an autolink opener':
    'a < that could open a tag comes back with a space after it',
  // A `]` a `(` or a `:` follows is written with a space after it too, for
  // the same reason: TeX written raw was a link (`[click](javascript:…)`),
  // an image that loads, or a reference definition to every reader with no
  // math extension, and to the rest once a `$` in the TeX ended the span
  // early (OUT-1). The reader keeps the space, so `[0,1](x)` comes back
  // `[0,1] (x)`, and a second trip keeps that as it is. HTML carries the TeX
  // in an attribute.
  'formula holding a label closer': 'a ] that could close a label comes back with a space after it',
  'display TeX holding a label closer':
    'a ] that could close a label comes back with a space after it',
  'inline TeX holding an unclosed link opener':
    'a ] that could close a label comes back with a space after it',
  'inline TeX holding a labelled link opener, in parentheses':
    'a ] that could close a label comes back with a space after it',
  'inline TeX holding a link opener, a ")" straight after':
    'a ] that could close a label comes back with a space after it',
};

/** Currently broken through `blocksToHtml` -> `blocksFromHtml`. */
const KNOWN_HTML_FAILURES: Record<string, string> = {};

/** The parts of a block a round trip has to preserve. */
function shape(blocks: readonly Block[]): unknown {
  return blocks.map((block) => ({
    type: block.type,
    depth: block.depth ?? 0,
    // The runs themselves, not a summary of them. Runs are canonical after
    // normalizeDocument, so equal content is deeply equal -- and a summary
    // ("some run was bold") could not see which characters carried a mark,
    // which is how a mark falling off edge whitespace passed here unnoticed.
    content: block.content ?? [],
    src: block.src ?? '',
    alt: block.alt ?? '',
    icon: block.icon ?? '',
    checked: block.checked ?? null,
    rows: block.rows ?? null,
    start: block.start ?? null,
    language: block.language ?? null,
    align: block.align ?? null,
    width: block.width ?? null,
    href: block.href ?? null,
    collapsed: block.collapsed ?? null,
  }));
}

const start = (blocks: Block[]): Block[] => normalizeDocument({ blocks }).blocks;

const throughMarkdown = (blocks: Block[]): Block[] =>
  normalizeDocument({ blocks: blocksFromMarkdown(toMarkdown({ blocks })) }).blocks;

const throughHtml = (blocks: Block[]): Block[] =>
  normalizeDocument({ blocks: blocksFromHtml(document, blocksToHtml(document, blocks)) }).blocks;

function survives(blocks: Block[], through: (b: Block[]) => Block[]): boolean {
  const before = start(blocks);

  try {
    return JSON.stringify(shape(before)) === JSON.stringify(shape(through(before)));
  } catch {
    return false;
  }
}

describe.each([
  ['markdown', throughMarkdown, KNOWN_MARKDOWN_FAILURES],
  ['html', throughHtml, KNOWN_HTML_FAILURES],
] as const)('%s round trip', (_name, through, known) => {
  const names = Object.keys(CORPUS);
  const expected = names.filter((name) => !known[name]).map((name) => [name] as const);
  const broken = names.filter((name) => known[name]).map((name) => [name, known[name]!] as const);

  test.each(expected)('%s round-trips', (name) => {
    const before = start(CORPUS[name]!);

    expect(shape(through(before))).toEqual(shape(before));
  });

  // If one of these starts passing, the defect is fixed: delete its registry
  // entry so the case is held to the real property from then on.
  test.each(broken)('KNOWN FAILURE: %s — %s', (name) => {
    expect(
      survives(CORPUS[name]!, through),
      `"${name}" now round-trips. Remove it from the known-failure registry.`,
    ).toBe(false);
  });
});

describe('link destinations holding a backtick or a pipe, generated', () => {
  /**
   * A small seeded fuzz over the two characters a destination has to escape
   * because of what else is on its line: a backtick, which a reader that pairs
   * code spans before links would match with one later in the line, and a
   * pipe, which a table row splits on. Each run
   * may be code, linked, or both, beside prose carrying the same characters,
   * in a paragraph and in a table cell. Seeded, so a failure names its case.
   */
  let seed = 7;
  const random = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;

    return seed / 0x7fffffff;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const LINKS = [
    'https://x.test/',
    'https://x.test/?q=`',
    'https://x.test/?q=``',
    'https://x.test/?q=a`b`c',
    'https://x.test/?q=(`)',
    'https://x.test/?q=a|b',
    'https://x.test/?q=`|`',
    'https://x.test/?q=a\\`',
    // A mailto query keeps its parens, so the destination is bracketed.
    'mailto:a@x.test?subject=Re:%20(draft)',
    'mailto:a@x.test?subject=(`)',
    'mailto:a@x.test?subject=a|b',
    // A safe `[x](y)` inside a bracketed destination is part of the URL.
    'https://x.test/?q=[foo](https://y.test/)',
  ];
  // None begins with a space: a table cell is trimmed, as GFM trims it.
  const WORDS = ['a', 'b c', '`', 'x`y', '|', 'p|q', '(', ')', 'and'];
  const runs = (): TextRun[] =>
    Array.from({ length: 2 + Math.floor(random() * 4) }, (_, at): TextRun => ({
      text: `${at === 0 ? '' : ' '}${pick(WORDS)}z`,
      ...(random() < 0.35 ? { marks: ['code'] } : {}),
      ...(random() < 0.5 ? { link: pick(LINKS) } : {}),
    }));
  const cases = Array.from({ length: 300 }, (_, at) => {
    const blocks =
      at % 3 === 0
        ? [
            b({
              type: 'table',
              rows: [
                [runs(), runs()],
                [runs(), runs()],
              ],
            }),
          ]
        : [b({ content: runs() })];

    return [at, blocks] as const;
  });

  /**
   * Each character with its marks and link. Run boundaries are not compared:
   * the writer hoists whitespace out of a span, so a linked run that begins
   * with a space comes back as two runs, which is the documented behaviour and
   * not the question here. The whitespace's own formatting is dropped for the
   * same reason; its text is still compared.
   */
  const characters = (blocks: readonly Block[]): unknown =>
    blocks.map((block) => {
      const cells = block.rows ? block.rows.flat() : [block.content ?? []];

      return cells.map((cell) => ({
        text: cell.map((run) => run.text).join(''),
        formatted: cell.flatMap((run) =>
          // Every character generated here is ASCII.
          run.text
            .split('')
            .filter((char) => /\S/.test(char))
            .map((char) => `${char} ${(run.marks ?? []).join('+')} ${run.link ?? ''}`),
        ),
      }));
    });

  test.each(cases)('case %i round-trips through Markdown', (_at, blocks) => {
    const before = start(blocks);

    expect(characters(throughMarkdown(before))).toEqual(characters(before));
  });
});

describe('an image pasted with wrapped base64', () => {
  test('is still an image after a Markdown save', () => {
    // The finding's literal input: HTML in, Markdown out and back.
    const pasted = blocksFromHtml(
      document,
      '<p>before</p><img alt="logo" src="data:image/png;base64,iVBORw0KGgo\nAAAANSUhEUg==">',
    );
    const back = blocksFromMarkdown(toMarkdown({ blocks: pasted }));

    expect(back.map((block) => [block.type, block.src ?? null, block.alt ?? null])).toEqual([
      ['paragraph', null, null],
      ['image', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', 'logo'],
    ]);
  });
});

describe('round-trip coverage is not silently shrinking', () => {
  test('the corpus still covers every block type the editor can produce', () => {
    const covered = new Set(Object.values(CORPUS).flatMap((blocks) => blocks.map((x) => x.type)));

    for (const type of [
      'paragraph',
      'heading1',
      'heading2',
      'heading3',
      'heading4',
      'heading5',
      'heading6',
      'quote',
      'code',
      'bulleted_list',
      'numbered_list',
      'todo',
      'callout',
      'toggle',
      'divider',
      'image',
      'table',
      'math',
    ]) {
      expect(covered, `no round-trip case covers "${type}"`).toContain(type);
    }
  });

  test('the corpus still covers every field a block carries beside its text', () => {
    const blocks = Object.values(CORPUS).flat();

    for (const field of [
      'start',
      'language',
      'align',
      'checked',
      'icon',
      'src',
      'rows',
      'width',
      'href',
      'collapsed',
    ] as const) {
      expect(
        blocks.some((block) => block[field] !== undefined),
        `no round-trip case covers "${field}"`,
      ).toBe(true);
    }
  });

  test('every registry entry names a case that exists', () => {
    for (const name of [
      ...Object.keys(KNOWN_MARKDOWN_FAILURES),
      ...Object.keys(KNOWN_HTML_FAILURES),
    ]) {
      expect(CORPUS, `registry names "${name}", which is not in the corpus`).toHaveProperty(name);
    }
  });
});

describe('math is read and written in linear time', () => {
  test.each([
    ['dollars', '$ '],
    ['escaped dollars', '\\$'],
    ['openers', '$a '],
    ['closers', 'a$ '],
    ['formulas', '$x$ '],
    ['prices', '$5-$10 '],
    // A finished code span's dollars are projected as it closes.
    ['code spans of dollars before formulas', '`x$`$y$ '],
    ['code spans full of dollars', '`$$$$$$` '],
    ['dollar code spans in a link destination', '[a](b`$`c) '],
  ])(
    'a line of %s',
    (_name, piece) => {
      // About 8,000 characters at the small size, whatever the piece: past the
      // bounded look-back for an opening `$` (`INLINE_SPAN_LIMIT`, 2,000),
      // inside which a line grows as its square up to the bound. At 1,000
      // pieces the two-character pieces were still under it, and the ratio
      // read 60-100 for honest code; at 4,000 pieces the long ones took
      // seconds a call.
      expect(
        growth(
          (size) => {
            blocksFromMarkdown(piece.repeat(size));
          },
          Math.ceil(8000 / piece.length),
        ),
      ).toBeLessThan(LINEAR);
    },
    60_000,
  );

  test('a long run of equation fences', () => {
    expect(
      growth((size) => {
        blocksFromMarkdown('$$\nx\n$$\n\n'.repeat(size));
      }, 500),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  test('many formulas are written in linear time', () => {
    expect(
      growth((size) => {
        toMarkdown({
          blocks: [
            b({
              content: Array.from({ length: size }, (_, at) => [m('x'), { text: `${at} ` }]).flat(),
            }),
          ],
        });
        // 2,000: an `indexOf` per run reads about 76x at 500, under the line,
        // and about 150x here, while linear code reads about 19 at both.
      }, 2000),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  test('KaTeX nested in itself with no TeX to find reads in linear time', () => {
    expect(
      growth((size) => {
        blocksFromHtml(document, `<p>${'<span class="katex">'.repeat(size)}x</p>`);
      }, 200),
    ).toBeLessThan(LINEAR);
  }, 60_000);
});

describe('an empty image is ours to write, not a reading of foreign markup', () => {
  // F4 made `<figure data-neditor-image>` read back as an empty image block.
  // The marker is what licenses it: a page's own `<img src="">` or a figure
  // with no usable picture must still produce nothing, not a placeholder.
  test('a foreign image with no usable source still produces no block', () => {
    expect(blocksFromHtml(document, '<figure><img src=""></figure>')).toEqual([]);
    expect(blocksFromHtml(document, '<p><img src="javascript:alert(1)"></p>')).toEqual([]);
    expect(blocksFromMarkdown('![x](javascript:alert(1))').map((block) => block.type)).toEqual([
      'paragraph',
    ]);
  });
});

describe('numeric references are decoded only where the writer puts them', () => {
  // The writer emits references only at the edges of a block's text. Decoding
  // them anywhere else changed foreign text: a pasted code span, a link.
  test('mid-text, in code and in link destinations they stay literal', () => {
    const [code] = blocksFromMarkdown('use `&#169;` here');
    expect(code?.content).toEqual([
      { text: 'use ' },
      { text: '&#169;', marks: ['code'] },
      { text: ' here' },
    ]);

    const [link] = blocksFromMarkdown('see [x](https://a.test/?q=a&#38;b) now');
    expect(link?.content[1]).toEqual({ text: 'x', link: 'https://a.test/?q=a&#38;b' });

    const [prose] = blocksFromMarkdown('a &#32; b');
    expect(prose?.content).toEqual([{ text: 'a &#32; b' }]);
  });

  test('at the edges they are decoded', () => {
    const [block] = blocksFromMarkdown('&#32;one&#10;');
    expect(block?.content).toEqual([{ text: ' one\n' }]);
  });
});

describe('inside a link destination only the link rule applies', () => {
  test('typing the closing underscore of a URL does not italicise it', async () => {
    const { matchInlineRule } = await import('./index.ts');
    expect(matchInlineRule('[x](https://a.test/_y_')).toBeNull();
    expect(matchInlineRule('[x](<https://a.test/*y*')).toBeNull();
    expect(matchInlineRule('[x](https://a.test/_y_)')?.link).toBe('https://a.test/_y_');
  });

  test('outside one, emphasis still fires', async () => {
    const { matchInlineRule } = await import('./index.ts');
    expect(matchInlineRule('see _y_')?.mark).toBe('italic');
    expect(matchInlineRule('[x](https://a.test/) and _y_')?.mark).toBe('italic');
  });
});

describe('audit 2: what other readers see, and what this one must not misread', () => {
  // Checked against commonmark.js 0.31: `a**bold&#32;**b` is literal asterisks
  // there -- the closer is preceded by punctuation and followed by a letter, so
  // it is not right-flanking. Runs with edge whitespace are written as HTML
  // tags, which CommonMark renders as written.
  test.each([
    [
      [{ text: 'a' }, { text: 'bold ', marks: ['bold'] }, { text: 'b' }],
      'a<strong>bold </strong>b',
    ],
    [[{ text: 'a' }, { text: ' it', marks: ['italic'] }, { text: 'b' }], 'a<em> it</em>b'],
    [[{ text: 'a' }, { text: 'x ', marks: ['strikethrough'] }, { text: 'b' }], 'a<s>x </s>b'],
    [[{ text: 'a' }, { text: ' x ', marks: ['code'] }, { text: 'b' }], 'a<code> x </code>b'],
    [[{ text: 'a' }, { text: ' ', marks: ['bold'] }, { text: 'b' }], 'a<strong> </strong>b'],
    [[{ text: 'a ' }, { text: 'bold', marks: ['bold'] }, { text: ' b' }], 'a **bold** b'],
  ] as const)('%j is written %s', (content, markdown) => {
    const blocks = [b({ content: content as never })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // B12. CommonMark takes a backtick code span's content literally, so the
  // backslash escapes the writer put there were shown: `snake\_case` on GitHub.
  // A code run that needs escaping is written as <code>, where they are honoured.
  test.each([
    ['snake_case', 'a<code>snake\\_case</code>b'],
    ['a*b<c', 'a<code>a\\*b\\<c</code>b'],
    ['one\ntwo', 'a<code>one\\\ntwo</code>b'],
    ['plain', 'a`plain`b'],
  ])('code %j is written %s', (text, markdown) => {
    const blocks = [b({ content: [{ text: 'a' }, { text, marks: ['code'] }, { text: 'b' }] })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test('a whitespace-only bold run is written once, not a reference per space', () => {
    const blocks = [
      b({ content: [{ text: 'a' }, { text: ' '.repeat(3000), marks: ['bold'] }, { text: 'b' }] }),
    ];
    expect(toMarkdown({ blocks }).length).toBeLessThan(3100);
  });

  test('a paragraph opening with "!" and a link is not read back as an image', () => {
    const one = [b({ content: [{ text: '!' }, { text: 'a', link: 'https://i.test/x.png' }] })];
    const two = [
      b({
        content: [
          { text: '!' },
          { text: 'a', link: 'https://i.test/x.png' },
          { text: '\nsecond line' },
        ],
      }),
    ];
    expect(shape(throughMarkdown(one))).toEqual(shape(start(one)));
    expect(shape(throughMarkdown(two))).toEqual(shape(start(two)));
  });

  test('"1." before a line break stays a paragraph', () => {
    const blocks = [b({ content: t('1.\nnext') })];
    expect(shape(throughMarkdown(blocks))).toEqual(shape(start(blocks)));
  });

  test('a continuation line that opens with a block marker is escaped for other readers', () => {
    const blocks = [
      b({ content: t('first\n# not a heading\n- not a list\n---') }),
      b({ type: 'image', src: 'https://a.test/x.png', alt: 'cat', content: t('# caption') }),
    ];
    const markdown = toMarkdown({ blocks });
    expect(markdown).toContain('\\# not a heading');
    expect(markdown).toContain('\\- not a list');
    expect(markdown).toContain('\\---');
    expect(markdown).toContain('\\# caption');
    expect(shape(throughMarkdown(blocks))).toEqual(shape(start(blocks)));
  });

  test('code spans holding an unclosed "](" are still code', () => {
    for (const line of ['a `](` b', 'x `[a](b` y', '`see ](x`']) {
      const runs = blocksFromMarkdown(line)[0]?.content ?? [];
      expect(runs.some((run) => run.marks?.includes('code'))).toBe(true);
    }
  });

  test('an unclosed "](<" does not suppress emphasis for the rest of the line', () => {
    // A destination never holds whitespace -- the writer percent-encodes it in
    // the angled form too -- so a space ends the question.
    const runs = blocksFromMarkdown('see [a](<b and *y*')[0]?.content ?? [];
    expect(runs.at(-1)).toEqual({ text: 'y', marks: ['italic'] });
  });

  test('the open-destination check costs what the line costs', () => {
    // The check works on a bounded window, so what it cost was a constant
    // factor (3.6 s here, against about 50 ms) rather than a growth rate.
    // Timed against the same line with no `](` in it.
    const line = `${']('.repeat(1000)}${' *'.repeat(1000)}`.repeat(10);
    const control = `${'x('.repeat(1000)}${' *'.repeat(1000)}`.repeat(10);

    expect(
      ratioOf(
        () => () => blocksFromMarkdown(line),
        () => () => blocksFromMarkdown(control),
        8,
      ),
    ).toBeLessThan(8);
  });
});

describe('audit 3', () => {
  const lines = Array.from({ length: 90 }, (_, index) => `src/components/Widget${index}.tsx`).join(
    '\n',
  );

  // A regression from keeping multi-line runs whole: with no space in reach the
  // writer could not split a long run, and the reader cannot close a span that
  // long, so it came back as raw markup.
  test.each(['code', 'bold'] as const)(
    'a long %s run of lines with no spaces round-trips',
    (mark) => {
      const blocks = [b({ content: [{ text: lines, marks: [mark] }] })];
      expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
    },
  );

  // The same with nothing to cut at: prose in a script written without spaces,
  // or one long token in inline code. Written whole past the reader's reach it
  // came back unmarked, with its `**`, `~~` or backticks as text. 1,990 fits
  // one span; the others are cut, between characters, into pieces the reader
  // joins back into the one run.
  const UNBROKEN: Record<string, string> = {
    CJK: '吾輩は猫である。名前はまだ無い。',
    Thai: 'ภาษาไทยไม่มีช่องว่าง',
    'a JSON token': '{"key":7919,"k_2":[1,2],"u":"a*b~c$d"},',
    base64: 'QUJDREVGR0g+/',
    emoji: '👨‍👩‍👧🇺🇸é',
  };
  const MARK_SETS: Mark[][] = [
    ['bold'],
    ['italic'],
    ['strikethrough'],
    ['underline'],
    ['code'],
    ['bold', 'italic'],
    ['bold', 'code'],
    ['bold', 'italic', 'underline', 'strikethrough', 'code'],
  ];

  describe.each(Object.entries(UNBROKEN))('a long run of %s with no space in it', (_, unit) => {
    test.each([1990, 2001, 5000, 20000])('round-trips at %i characters', (size) => {
      for (const marks of MARK_SETS) {
        const text = unit.repeat(Math.ceil(size / unit.length));
        const blocks = [b({ content: [{ text: 'payload: ' }, { text, marks }, { text: ' end' }] })];

        expect(throughMarkdown(blocks)[0]?.content, `marks ${marks.join('+')}`).toEqual(
          start(blocks)[0]?.content,
        );
      }
    });
  });

  test('a long unbroken run keeps its mark in a link, a heading and a table cell', () => {
    const text = '字'.repeat(5000);
    const linked = [
      b({ content: [{ text, marks: ['bold'], link: `https://a.test/${'q'.repeat(900)}` }] }),
    ];
    const heading = [b({ type: 'heading2', content: [{ text, marks: ['strikethrough'] }] })];
    const table = [
      b({ type: 'table', rows: [[[{ text: '字|'.repeat(1500), marks: ['code'] }], t('b')]] }),
    ];

    expect(throughMarkdown(linked)[0]?.content).toEqual(start(linked)[0]?.content);
    expect(throughMarkdown(heading)[0]?.content).toEqual(start(heading)[0]?.content);
    expect(throughMarkdown(table)[0]?.rows).toEqual(start(table)[0]?.rows);
  });

  /** The text of each piece of a bold run cut inside unbroken text. */
  const boldPieces = (markdown: string): string[] =>
    markdown.replace(/^<strong>|(?:<\/strong>|\*\*)$/g, '').split(/<\/strong>(?:<strong>|\*\*)/);

  // A piece that ends at such a cut closes with an HTML tag, so two delimiter
  // runs never touch (`**a****b**` is one run of four asterisks), and no piece
  // cuts a character: not a surrogate pair, and not a family joined by ZWJ.
  test('an unbroken run is cut between characters, each cut closed by a tag', () => {
    const family = '👨‍👩‍👧';
    const markdown = toMarkdown({
      blocks: [b({ content: [{ text: family.repeat(400), marks: ['bold'] }] })],
    });
    const pieces = boldPieces(markdown);

    expect(markdown.startsWith('<strong>')).toBe(true);
    expect(markdown).not.toContain('****');
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join('')).toBe(family.repeat(400));

    for (const piece of pieces) {
      expect(piece.length % family.length).toBe(0);
    }
  });

  // Only the piece that ends at the cut needs the tag. What follows it starts
  // after `</strong>`, where a delimiter opens as it does after any other
  // punctuation, so it is written as any run of its text would be.
  test('the piece after a cut inside unbroken text is written with delimiters', () => {
    const tail = [b({ content: [{ text: '字'.repeat(2100), marks: ['bold'] }] })];
    const middle = [
      b({ content: [{ text: '字'.repeat(1600) + ' word'.repeat(400), marks: ['bold'] }] }),
    ];
    const cell = [b({ type: 'table', rows: [[[{ text: '字'.repeat(2100), marks: ['bold'] }]]] })];

    expect(toMarkdown({ blocks: tail })).toMatch(/^<strong>字+<\/strong>\*\*字+\*\*$/);
    // The piece after that one starts with a space, which no delimiter opens against.
    expect(toMarkdown({ blocks: middle })).toMatch(
      /^<strong>字+<\/strong>\*\*字+( word)+\*\*<strong>( word)+<\/strong>$/,
    );
    expect(toMarkdown({ blocks: cell })).toContain('</strong>**字');

    for (const blocks of [tail, middle]) {
      expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
    }

    expect(throughMarkdown(cell)[0]?.rows).toEqual(start(cell)[0]?.rows);

    for (const marks of MARK_SETS) {
      const text = `${'a*_`~'.repeat(700)} w_ *x ${'字'.repeat(1700)}\`${' y'.repeat(900)}`;
      const blocks = [b({ type: 'heading2', content: [...t('x'), { text, marks }, ...t('1')] })];

      expect(throughMarkdown(blocks)[0]?.content, `marks ${marks.join('+')}`).toEqual(
        start(blocks)[0]?.content,
      );
    }
  });

  // The segmenter was handed the text up to one code unit past the cut,
  // half of an astral character, and answered a boundary inside a flag,
  // before a skin tone and after a ZWJ. Every cut, at every phase of the
  // cluster against the piece length, is where `Intl.Segmenter` puts one in
  // the whole text.
  test.each([
    ['a flag', '\u{1F1FA}\u{1F1F8}'],
    ['a skin tone', '\u{1F44D}\u{1F3FD}'],
    ['a ZWJ family', '\u{1F468}‍\u{1F469}‍\u{1F467}'],
    ['a keycap', '1️⃣'],
    ['a tag flag', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}'],
    ['a surrogate pair', '\u{1F600}'],
    ['a letter and its accent', 'é'],
  ])('an unbroken run of %s is never cut inside one', (_, cluster) => {
    const boundaries = (text: string): Set<number> => {
      const starts = new Set<number>([text.length]);

      for (const part of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
        starts.add(part.index);
      }

      return starts;
    };

    for (let phase = 0; phase < 12; phase += 1) {
      const text = 'x'.repeat(phase) + cluster.repeat(Math.ceil(4000 / cluster.length));
      const blocks = [b({ content: [{ text, marks: ['bold'] }] })];
      const pieces = boldPieces(toMarkdown({ blocks }));
      const allowed = boundaries(text);
      let at = 0;

      expect(pieces.length, `phase ${phase}`).toBeGreaterThan(1);
      expect(pieces.join(''), `phase ${phase}`).toBe(text);

      for (const piece of pieces) {
        at += piece.length;
        expect(allowed.has(at), `phase ${phase}, cut at ${at}`).toBe(true);
      }

      expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
    }
  });

  test('a `$` in a URL that such a cut divides pairs with no later one', () => {
    const text = 'https://a.test/x$y/'.repeat(120);
    const blocks = [b({ content: [{ text, marks: ['bold'] }] })];

    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test.each(['字', '*', '👨‍👩‍👧'])(
    'a long unbroken run of %s is written in linear time',
    (unit) => {
      expect(
        growth((size) => {
          toMarkdown({
            blocks: [b({ content: [{ text: unit.repeat(size), marks: ['bold'] }] })],
          });
        }, 10000),
      ).toBeLessThan(LINEAR);
    },
    60_000,
  );

  // What the split writes for ordinary runs, pinned before the piece loop was
  // changed to bound a linked run's output (below): a label under the limit,
  // and long spaced runs with a short destination or none, are written as
  // they were, to the byte. Length and an FNV-1a hash of each.
  describe('ordinary long runs are written as they always were', () => {
    const fnv = (text: string): string => {
      let hash = 0x811c9dc5;

      for (let at = 0; at < text.length; at += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193) >>> 0;
      }

      return hash.toString(16);
    };
    const words = (length: number): string => {
      const list = ['lorem', 'ipsum', 'dolor', 'sit', 'amet,', 'consectetur', 'a', 'of'];
      let out = '';

      for (let at = 0; out.length < length; at += 1) {
        out += (out ? ' ' : '') + list[at % list.length];
      }

      return out;
    };
    const url = 'https://a.test/page?x=1';
    const bold: Mark[] = ['bold'];

    test.each<[string, TextRun[], number, string]>([
      ['a short linked label', [{ text: words(400), link: url }], 428, '8eaa6a93'],
      [
        'a bold linked label under the limit',
        [{ text: words(1200), marks: bold, link: url }],
        1240,
        '2c902a5e',
      ],
      [
        'a label under the limit beside a 1,000-character URL',
        [{ text: words(500), link: `https://a.test/${'q'.repeat(985)}` }],
        1504,
        'a85156d0',
      ],
      [
        'a long spaced label beside a short URL',
        [{ text: words(3000), link: url }],
        3063,
        '7e8b31a6',
      ],
      [
        'a long spaced bold label beside a short URL',
        [{ text: 'see ' }, { text: words(6000), marks: bold, link: url }, { text: ' end' }],
        6173,
        '3f15bade',
      ],
      [
        'a long spaced label beside a 400-character URL',
        [{ text: words(5000), link: `https://a.test/${'q'.repeat(385)}` }],
        6616,
        '26c6e875',
      ],
      ['a long spaced bold run', [{ text: words(5000), marks: bold }], 5055, 'a240bf5c'],
      [
        'a long spaced code run',
        [{ text: 'x ' }, { text: words(4000), marks: ['code'] }],
        4031,
        '1a3dd0b3',
      ],
      [
        'a long spaced italic struck run of lines',
        [{ text: words(7000).replaceAll(' a ', '\n'), marks: ['italic', 'strikethrough'] }],
        6917,
        'ddf786a9',
      ],
      [
        'a long spaced run with escapes here and there',
        [{ text: `${words(60)} a_b *c* [d] `.repeat(40), marks: bold }],
        3221,
        '58ffd2d0',
      ],
    ])('%s', (_, content, length, hash) => {
      const blocks = [b({ content })];
      const markdown = toMarkdown({ blocks: start(blocks) });

      expect([markdown.length, fnv(markdown)]).toEqual([length, hash]);
      expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
    });
  });

  // A linked run is written once per piece with its destination each time, so
  // the pieces have to be few: as large as the reader closes, never cut
  // again, and none at all where a piece could carry less than a quarter of
  // the reach beside the destination (the link is then written whole and
  // comes back as its text, the registry's long link). Cut by the unbroken
  // rule with nothing bounding it, a link labelled with its own
  // 1,950-character URL was written 59 times over, and a 280,000-character
  // label beside a 1,992-character URL threw `Invalid string length`; cut at
  // its spaces and then again a word at a time, a 3,000-character label
  // beside a 1,000-character URL was 343,356 characters of Markdown.
  describe("a linked run's Markdown is bounded by its input", () => {
    /**
     * At most this many times the label and destination, plus `OVERHEAD`: 14
     * at the very worst (the writer's comment has the sum) and 8 where the
     * destination holds no escape. `FACTOR` is what these label shapes
     * measure under, not a bound for every label: words of 300 characters
     * beside a 1,496-character URL write close to 6 times.
     */
    const WORST = 14;
    const FACTOR: Record<string, number> = { spaced: 4, unbroken: 4, mixed: 8 };
    const OVERHEAD = 6000;
    const LABELS: Record<string, (length: number) => string> = {
      spaced: (length) => 'ab '.repeat(Math.ceil(length / 3)).slice(0, length - 1) + 'c',
      unbroken: (length) => '字'.repeat(length),
      // Words, then a stretch with nowhere to cut, then one letter and a
      // space: the shape that leaves the smallest pieces between cuts.
      mixed: (length) =>
        `${'word '.repeat(40)}${'u'.repeat(1490)} a ${'v'.repeat(700)} `
          .repeat(Math.ceil(length / 2395))
          .slice(0, length - 1) + 'c',
    };
    const destination = (length: number, fill = 'q'): string =>
      `https://a.test/${fill.repeat(Math.max(1, length - 15))}`;
    const written = (label: string, href: string, marks?: Mark[]) => {
      const run: TextRun = marks ? { text: label, link: href, marks } : { text: label, link: href };
      const blocks = start([b({ content: [run] })]);
      const markdown = toMarkdown({ blocks });
      const spans = markdown.split('](').length - 1;

      return {
        blocks,
        markdown,
        spans,
        size: markdown.length,
        input: label.length + href.length,
        // What the run reads back as where it was cut; where it was written
        // once it is the registry's long link, and nothing is asked of it.
        back: spans > 1 ? throughMarkdown(blocks)[0]?.content : blocks[0]?.content,
      };
    };

    test.each(Object.keys(LABELS))(
      'a %s label, every destination length',
      (shape) => {
        // Every length the floor and the reach turn on, and a sweep between.
        const lengths = [16, 100, 400, 470, 480, 492, 493, 700, 990, 1000, 1200, 1400];

        lengths.push(1440, 1470, 1490, 1496, 1497, 1500, 1600, 1900, 1950, 1980, 1990);
        lengths.push(1992, 1993, 1995, 1999);

        for (let length = 20; length < 2000; length += 37) {
          lengths.push(length);
        }

        for (const size of [2100, 5000, 30000]) {
          const label = LABELS[shape]!(size);

          for (const length of lengths) {
            const result = written(label, destination(length));

            expect(result.size, `label ${size}, destination ${length}`).toBeLessThanOrEqual(
              FACTOR[shape]! * result.input + OVERHEAD,
            );
            // Wherever the run was cut, the link reads back.
            expect(result.back, `label ${size}, destination ${length}`).toEqual(
              result.blocks[0]?.content,
            );
            // It is cut for every destination that leaves a piece a quarter
            // of the reach, and written once for every one that does not.
            expect(length > 1400 || result.spans > 1, `cut at destination ${length}`).toBe(true);
            expect(
              length < 1500 || result.size === result.input + 4,
              `written once at destination ${length}`,
            ).toBe(true);
          }
        }
      },
      120_000,
    );

    test.each(Object.keys(LABELS))(
      'a %s label of 300,000 characters',
      (shape) => {
        const label = LABELS[shape]!(300_000);

        for (const length of [16, 400, 1000, 1400, 1490, 1900, 1992, 1999]) {
          const result = written(label, destination(length), ['bold']);

          expect(result.size, `destination ${length}`).toBeLessThanOrEqual(
            FACTOR[shape]! * result.input + OVERHEAD,
          );
        }

        const result = written(label, destination(1000));

        expect(result.spans).toBeGreaterThan(1);
        expect(result.back).toEqual(result.blocks[0]?.content);
      },
      120_000,
    );

    // The worst there is: a destination of nothing but escapes, written
    // twice as long as it counts, beside the label that leaves every other
    // piece nearly empty -- and labels that are all escapes themselves.
    test('the bound holds for a destination and a label that are all escapes', () => {
      for (const length of [400, 1000, 1400, 1480, 1490, 1600, 1990]) {
        for (const label of [LABELS.mixed!(30000), '*'.repeat(30000), '* '.repeat(15000)]) {
          const result = written(label, destination(length, '|'));

          expect(result.size, `destination ${length}`).toBeLessThanOrEqual(
            WORST * label.length + OVERHEAD,
          );
          expect(result.back, `destination ${length}`).toEqual(result.blocks[0]?.content);
        }
      }
    });

    test("the finding's cases", () => {
      const own = destination(1950);
      const spaced = written(LABELS.spaced!(3000), destination(1000));

      // A link labelled with its own URL, past what a piece can carry: once.
      expect(written(own, own).markdown).toBe(`[${own}](${own})`);
      // Pieces of label beside 1,000 characters of URL, not one a word.
      expect(spaced.spans).toBe(4);
      expect(spaced.size).toBeLessThan(8000);
      expect(spaced.back).toEqual(spaced.blocks[0]?.content);
      expect(() => written('u'.repeat(280_000), destination(1992))).not.toThrow();
    });

    // A run with no link has only its tags to repeat, and a piece that
    // escaping wrote long was cut again a word at a time, each word in its
    // own tags.
    test('a piece is not cut again for what escaping added', () => {
      const blocks = start([
        b({ content: [{ text: '*a '.repeat(2000).trim(), marks: ['bold'] }] }),
      ]);
      const markdown = toMarkdown({ blocks });

      expect(markdown.split('<strong>').length - 1).toBeLessThanOrEqual(5);
      expect(throughMarkdown(blocks)[0]?.content).toEqual(blocks[0]?.content);
    });

    test.each(Object.keys(LABELS))(
      'a %s label beside a long URL is written in linear time',
      (shape) => {
        const href = destination(1400);

        expect(
          growth((size) => {
            toMarkdown({ blocks: [b({ content: [{ text: LABELS[shape]!(size), link: href }] })] });
          }, 10000),
        ).toBeLessThan(LINEAR);
      },
      60_000,
    );
  });

  // An ATX heading is one line in every other reader, so a break inside one
  // is `<br>`: the span stays whole, and the break keeps its mark.
  test('a heading writes a break inside a formatted run as <br>', () => {
    const blocks = [b({ type: 'heading1', content: t('Title\nsub', { marks: ['bold'] }) })];
    expect(toMarkdown({ blocks })).toBe('# **Title<br>sub**');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test('a named entity in the text is escaped, and comes back as typed', () => {
    const blocks = [b({ content: t('a &amp; b &copy; c & d') })];
    expect(toMarkdown({ blocks })).toBe('a \\&amp; b \\&copy; c & d');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // CommonMark: `**` after a letter and before punctuation cannot open.
  test.each([
    [[{ text: 'word' }, { text: '(x)', marks: ['bold'] }], 'word<strong>(x)</strong>'],
    [[{ text: '(x)', marks: ['italic'] }, { text: 'word' }], '<em>(x)</em>word'],
    [[{ text: 'a (' }, { text: 'x', marks: ['bold'] }, { text: ') b' }], 'a (**x**) b'],
    [[{ text: 'a ' }, { text: '(x)', marks: ['bold'] }, { text: ' b' }], 'a **(x)** b'],
    // The delimiter sits against what is written inside it, not the run's text:
    // a code span's backtick is punctuation.
    [
      [{ text: 'x y', marks: ['bold', 'code'] }, { text: '1' }],
      '<strong><code>x y</code></strong>1',
    ],
    [[{ text: 'a' }, { text: 'b', marks: ['italic', 'code'] }], 'a<em><code>b</code></em>'],
    [[{ text: 'a ' }, { text: 'x y', marks: ['bold', 'code'] }, { text: ' b' }], 'a **`x y`** b'],
    // Two runs' delimiters that touch are one delimiter run to CommonMark, and
    // between punctuation it can both open and close, so the rule of three
    // leaves it unmatched. The second run is written as HTML.
    [
      [
        { text: '(', marks: ['bold'] },
        { text: '(', marks: ['bold', 'code'] },
      ],
      '**(**<strong><code>(</code></strong>',
    ],
    [
      [
        { text: '<', marks: ['bold', 'italic'] },
        { text: '_', marks: ['italic'] },
      ],
      '***\\<***<em>\\_</em>',
    ],
    // Between letters it cannot, and the delimiters are kept.
    [
      [
        { text: 'a', marks: ['bold'] },
        { text: 'b', marks: ['bold', 'italic'] },
      ],
      '**a*****b***',
    ],
    // Except `***a***` then `*b*`, which micromark -- remark, and so most of
    // the ecosystem -- reads as `<em><strong>a</strong>**b</em>`.
    [
      [
        { text: 'a', marks: ['bold', 'italic'] },
        { text: 'b', marks: ['italic'] },
      ],
      '***a***<em>b</em>',
    ],
  ] as const)('%j is written %s', (content, markdown) => {
    const blocks = [b({ content: content as never })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test('a "!" right before a link is escaped, so it is not an image', () => {
    const blocks = [b({ content: [{ text: 'x!' }, { text: 'l', link: 'https://a.test/' }] })];
    expect(toMarkdown({ blocks })).toBe('x\\![l](https://a.test/)');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test('a literal backslash before that "!" does not stop it being escaped', () => {
    const blocks = [b({ content: [{ text: 'x\\!' }, { text: 'l', link: 'https://a.test/' }] })];
    expect(toMarkdown({ blocks })).toBe('x\\\\\\![l](https://a.test/)');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test('"===" on a continuation line is escaped, so it is not a heading underline', () => {
    const blocks = [b({ content: t('a\n===') })];
    expect(toMarkdown({ blocks })).toBe('a\\\n\\===');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test('leading spaces after a line break are kept, for other readers too', () => {
    const blocks = [b({ content: t('a\n  b') })];
    expect(toMarkdown({ blocks })).toBe('a\\\n&#32;&#32;b');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });
});

/**
 * How much more a nesting may cost than the same items flat. Linear work
 * measures one to two (under a loaded suite, up to about three); reading every
 * level through the rest is well past this.
 */
const NESTED_OVER_FLAT = 8;
describe('audit 4', () => {
  test('a long soft-broken paragraph parses in linear time', () => {
    expect(
      growth((size) => {
        blocksFromMarkdown(
          Array.from({ length: size }, (_, index) => `line ${index} text\\`).join('\n'),
        );
      }, 5000),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  test('a long run of references in the middle of a line parses in linear time', () => {
    expect(
      growth((size) => {
        blocksFromMarkdown(`a ${'&#32;'.repeat(size)} b`);
      }, 2500),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  test('a long run of backslashes before a link is written in linear time', () => {
    expect(
      growth((size) => {
        toMarkdown({
          blocks: [
            b({ content: [{ text: '\\'.repeat(size) }, { text: 'x', link: 'https://a.test/' }] }),
          ],
        });
      }, 4000),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  test('a long formatted run of short lines is written in linear time', () => {
    expect(
      growth((size) => {
        toMarkdown({
          blocks: [
            b({
              content: [
                { text: Array.from({ length: size }, () => 'ab').join('\n'), marks: ['bold'] },
              ],
            }),
          ],
        });
      }, 10000),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // CommonMark decodes no reference inside a code span, and neither does this
  // reader, so inline code about HTML needs no escape and no HTML fallback.
  test.each(['&nbsp;', 'a &amp;&amp; b', '&#32;'])('code %j stays a backtick span', (text) => {
    const blocks = [
      b({ content: [{ text: 'use ' }, { text, marks: ['code'] }, { text: ' here' }] }),
    ];
    expect(toMarkdown({ blocks })).toBe(`use \`${text}\` here`);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // A heading's break is `<br>`, inside the span, and the span's delimiters
  // meet the same neighbours a paragraph's would. Each comes back exactly.
  test.each([
    [[{ text: 'a' }, { text: '(x)\ny', marks: ['bold'] }], '# a<strong>(x)<br>y</strong>'],
    [[{ text: 'y\n(x)', marks: ['bold'] }, { text: 'a' }], '# <strong>y<br>(x)</strong>a'],
    [
      [
        { text: '(', marks: ['bold'] },
        { text: '(\nx', marks: ['bold', 'code'] },
      ],
      '# **(**<strong><code>(<br>x</code></strong>',
    ],
  ] as const)('heading %j is written %s', (content, markdown) => {
    const blocks = [b({ type: 'heading1', content: content as never })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // GFM: `~~` follows the same flanking rule, and against `**` it touches
  // punctuation. Between letters that also keeps two runs' tildes from meeting;
  // between punctuation they would, and `~~~~` is no delimiter at all.
  test.each([
    [
      [{ text: 'a' }, { text: 'x', marks: ['bold', 'strikethrough'] }, { text: 'b' }],
      'a<s><strong>x</strong></s>b',
    ],
    [
      [{ text: 'a ' }, { text: 'x', marks: ['bold', 'strikethrough'] }, { text: ' b' }],
      'a ~~**x**~~ b',
    ],
    [
      [
        { text: 'one', marks: ['strikethrough'] },
        { text: 'two', marks: ['strikethrough', 'italic'] },
      ],
      '~~one~~<s><em>two</em></s>',
    ],
    [
      [
        { text: '(', marks: ['strikethrough'] },
        { text: ')', marks: ['strikethrough', 'italic'] },
      ],
      '~~(~~<s><em>)</em></s>',
    ],
  ] as const)('%j is written %s', (content, markdown) => {
    const blocks = [b({ content: content as never })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // CommonMark 4.2: a run of `#` after a space closes an ATX heading.
  test.each([
    ['a #', '# a \\#'],
    ['#', '# \\#'],
    ['a ##', '# a \\##'],
    ['a#', '# a#'],
  ])('heading %j is written %j', (text, markdown) => {
    const blocks = [b({ type: 'heading1', content: t(text) })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // Inside a list item or a quote, every other reader starts a new block at a marker.
  test.each([
    ['bulleted_list', '1. x', '- 1\\. x'],
    ['bulleted_list', '---', '- \\---'],
    ['numbered_list', '- x', '1. \\- x'],
    ['quote', '# x', '> \\# x'],
    ['quote', '> x', '> \\> x'],
  ] as const)('%s %j is written %j', (type, text, markdown) => {
    const blocks = [b({ type, content: t(text) })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    const back = throughMarkdown(blocks)[0];
    expect(back?.type).toBe(type);
    expect(back?.content).toEqual(start(blocks)[0]?.content);
  });
});

describe('audit 5', () => {
  const B = ['bold'] as const;
  const I = ['italic'] as const;
  const X = ['bold', 'italic'] as const;

  // Pairs of touching runs resolve between letters; chains do not. `*a*` +
  // `***b***` + `**c**` is a run of four then a run of five, both able to open
  // and close, and four plus five is a multiple of three: CommonMark's rules 9
  // and 10 leave `***b***` literal. Checked against commonmark.js and micromark.
  test.each([
    [[I, X, B], '*a*<em><strong>b</strong></em>**c**'],
    [[B, I, X, B], '**a***b*<em><strong>c</strong></em>**d**'],
    [[I, X, B, I], '*a*<em><strong>b</strong></em>**c***d*'],
    [[I, X, B, X], '*a*<em><strong>b</strong></em>**c*****d***'],
    // The chains that do resolve are left as delimiters.
    [[B, X, B], '**a*****b*****c**'],
    [[I, B, I], '*a***b***c*'],
  ] as const)('the chain %j is written %s', (chain, markdown) => {
    const blocks = [
      b({ content: chain.map((marks, index) => ({ text: 'abcd'[index]!, marks: [...marks] })) }),
    ];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // GFM links a bare URL and takes a backslash as part of it: `x\_y` linked to
  // `x%5C_y` and showed the backslash. An http(s) URL is written as an autolink,
  // where nothing is escaped; a `www.` one has no autolink spelling, so a `_`
  // between two letters or digits in it is written bare, which is no delimiter
  // in CommonMark -- and the reader takes no `_` inside a bare URL for one.
  test.each([
    ['see https://a.test/x_y now', 'see <https://a.test/x_y> now'],
    ['www.a.test/a_b_c', 'www.a.test/a_b_c'],
    ['HTTPS://A.TEST/x_y and Www.a.test/x_y', '<HTTPS://A.TEST/x_y> and Www.a.test/x_y'],
    ['snake_case and https://a.test/x_y', 'snake\\_case and <https://a.test/x_y>'],
    // Not between letters either: inside an autolink nothing is a delimiter.
    ['https://a.test/_x_/', '<https://a.test/_x_/>'],
  ])('%j is written %j', (text, markdown) => {
    const blocks = [b({ content: t(text) })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // A closing tag alone on the last line of a list item or a quote is an HTML
  // block to micromark, which ends the item there. The break is written as a
  // reference inside the tag, as one at the very edge of a block already is.
  test.each(['bulleted_list', 'quote', 'paragraph'] as const)(
    'a formatted run ending in a line break at the end of a %s keeps its tag on the line',
    (type) => {
      const blocks = [b({ type, content: [{ text: 'abc\n', marks: ['bold'] }] })];
      expect(toMarkdown({ blocks })).toMatch(/<strong>abc&#10;<\/strong>$/);
      expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
    },
  );

  // Only the break needs moving: a space before it is safe inside the tag, and
  // written as `&#32;` against a URL it is taken into the link by GFM.
  test('spaces before that break stay as they are', () => {
    const blocks = [b({ content: [{ text: 'see https://a.test/ \n', marks: ['bold'] }] })];
    expect(toMarkdown({ blocks })).toBe('<strong>see <https://a.test/> &#10;</strong>');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test.each([
    ['spaces', ' '],
    ['line breaks', '\n'],
  ])(
    'a long run of %s inside a paragraph is written in linear time',
    (_name, unit) => {
      expect(
        growth((size) => {
          toMarkdown({ blocks: [b({ content: t(`a${unit.repeat(size)}b`) })] });
        }, 2500),
      ).toBeLessThan(LINEAR);
    },
    60_000,
  );
});

describe('audit 10', () => {
  // The punctuation clause of the touching rule on its own: the two cases in
  // audit 3's table are also caught by the rule of three added later, and
  // passed with this clause removed. This one has junctions of four and four.
  test('touching delimiters between punctuation, where the rule of three says nothing', () => {
    const blocks = [
      b({
        content: [
          { text: 'a"_)', marks: ['bold'] },
          { text: '!', marks: ['bold', 'code'] },
          { text: '*a*(', marks: ['bold'] },
        ],
      }),
    ];
    expect(toMarkdown({ blocks })).toBe('**a"\\_)**<strong><code>!</code></strong>**\\*a\\*(**');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // The href was read off the projection the rules match against, where an
  // escaped character is a placeholder: it came back as a NUL in the URL.
  test.each([
    ['[x](https://a.test/a\\_b)', 'https://a.test/a_b'],
    [
      '[wiki](https://en.wikipedia.org/wiki/Foo_\\(bar\\))',
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ],
    ['[x](https://a.test/?a=1\\&b=2)', 'https://a.test/?a=1&b=2'],
    ['[x](<https://a.test/a\\_b>)', 'https://a.test/a_b'],
  ])('%s links to %s', (markdown, href) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([
      { text: markdown.slice(1, markdown.indexOf(']')), link: href },
    ]);
  });

  test('an image destination is unescaped the same way', () => {
    expect(blocksFromMarkdown('![alt](https://a.test/a\\_b.png)')[0]?.src).toBe(
      'https://a.test/a_b.png',
    );
  });

  // Backslashes, in both forms of a destination; a pipe, which would end a
  // table cell; and an entity, which other readers decode even there.
  test.each([
    ['https://a.test/?q=a\\_b', '[x](https://a.test/?q=a\\\\_b)'],
    ['https://a.test/?q=a\\', '[x](https://a.test/?q=a\\\\)'],
    ['https://a.test/?q=(a\\)', '[x](<https://a.test/?q=(a\\\\)>)'],
    ['https://a.test/?q=a|b', '[x](https://a.test/?q=a\\|b)'],
    ['https://a.test/?q=a&amp;b', '[x](https://a.test/?q=a\\&amp;b)'],
  ])('a link to %s is written %s', (href, markdown) => {
    const blocks = [b({ content: [{ text: 'x', link: href }] })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test.each(['https://a.test/?q=a|b', 'https://a.test/?q=a\\|b'])(
    'a link to %s in a table cell stays in its cell',
    (href) => {
      const blocks = [
        b({
          type: 'table',
          rows: [
            [[{ text: 'x', link: href }], [{ text: 'z' }]],
            [[{ text: '1' }], [{ text: '2' }]],
          ] as never,
        }),
      ];
      expect(throughMarkdown(blocks)[0]?.rows).toEqual(start(blocks)[0]?.rows);
    },
  );

  // A long destination with an escape in it: the href was once read before the
  // whole of it was in hand, from whatever tail was left, which here names
  // another host. The backticks are part of the URL -- a code span cannot open
  // inside a destination -- so what this guards is that the href is the whole
  // destination, on the host the reader sees first.
  test('a destination holding many backticks and an escape keeps its link', () => {
    const markdown = `[click](https://good.test/?${'`a`b'.repeat(20)}\`a\`//evil.test/${'`a`b'.repeat(15)}\\_c)`;
    const content = blocksFromMarkdown(markdown)[0]?.content ?? [];
    const links = new Set(content.map((run) => run.link));

    expect(links).toEqual(
      new Set([`https://good.test/?${'`a`b'.repeat(20)}\`a\`//evil.test/${'`a`b'.repeat(15)}_c`]),
    );
    expect(new URL([...links][0]!).host).toBe('good.test');
  });

  test('a destination that unescapes to nothing usable is not a link', () => {
    // `/\x` is `//x` to a browser: a protocol-relative URL, which is refused.
    // The projection shows `/` + placeholder + `x`, which passes on its own.
    expect(blocksFromMarkdown('[x](/\\\\x)')[0]?.content).toEqual(t('[x](/\\x)'));
  });

  // Line-wrapped base64 is accepted as a source; percent-encoding the breaks
  // wrote one the reader then refused, and the image came back as a paragraph.
  test('an image whose data: source holds whitespace survives', () => {
    const blocks = [
      b({ type: 'image', src: 'data:image/png;base64,iVBORw0KGgo\nAAAA', alt: 'cat' }),
    ];
    const back = throughMarkdown(blocks)[0];
    expect(back?.type).toBe('image');
    expect(back?.src).toBe('data:image/png;base64,iVBORw0KGgoAAAA');
  });

  test('an image whose source holds a backslash round-trips', () => {
    const blocks = [b({ type: 'image', src: 'https://a.test/?q=a\\_b', alt: 'a' })];
    expect(throughMarkdown(blocks)[0]?.src).toBe('https://a.test/?q=a\\_b');
  });
});

describe('audit 12', () => {
  // Every escape the writer puts in a destination has to leave it a link to
  // the rule that decides there is one, which looks at the projection.
  test.each([
    // `\&` in the host: the placeholder made the URL unparseable.
    ['https://a&amp;b.test/x', '[x](https://a\\&amp;b.test/x)'],
    // A backtick in a query is not percent-encoded by the URL parser, and two
    // of them closed a code span inside the destination.
    ['https://a.test/?q=`y`', '[x](https://a.test/?q=\\`y\\`)'],
    // The angle form with a `)` in it: the plain rule fired at that paren with
    // `<mailto:…` for a destination, which was "fixed up" into an https URL.
    [
      'mailto:team@example.com?subject=Feedback%20(v2)',
      '[x](<mailto:team@example.com?subject=Feedback%20(v2)>)',
    ],
  ])('a link to %s is written %s', (href, markdown) => {
    const blocks = [b({ content: [{ text: 'x', link: href }] })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test('a destination that opens with "<" and does not close is not a link', () => {
    expect(blocksFromMarkdown('[x](<mailto:a@b.test?s=(v2)')[0]?.content).toEqual(
      t('[x](<mailto:a@b.test?s=(v2)'),
    );
  });

  // An escaped character is a placeholder to the rules, and it stands for
  // punctuation: `www.` after one is a URL, as it is after the character itself.
  test.each(['\\[1\\]www.a.test/_y_', '\\(www.a.test/_y_'])(
    '%s keeps its underscores',
    (markdown) => {
      expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(t(markdown.replaceAll('\\', '')));
    },
  );
});

describe('a link longer than the reader reaches', () => {
  // Registered above as a known failure: the link itself cannot survive. Its
  // URL's text must: unescaped, `_x_` came back italic with its underscores
  // gone, `*y*` and `~~z~~` likewise, and `$5$` became a formula.
  test('comes back as its own Markdown, character for character', () => {
    const markdown = toMarkdown({ blocks: [b({ content: t('see', { link: LONG_URL }) })] });

    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([{ text: `[see](${LONG_URL})` }]);
  });

  test('so does one whose label has spaces, written once rather than once a word', () => {
    // Split at its spaces, every piece carried the whole URL and none could be
    // read: `[see](URL)[ the](URL)[ docs](URL)`.
    const markdown = toMarkdown({
      blocks: [b({ content: t('see the docs', { link: LONG_URL }) })],
    });

    expect(markdown.split('](').length).toBe(2);
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([
      { text: `[see the docs](${LONG_URL})` },
    ]);
  });

  test.each(['I agree with this', `a${' '.repeat(50)}b`])(
    'so does %j beside a URL that leaves no room for a label',
    (label) => {
      // `[`, `](`, `)` and a 1,996-character destination leave the reach no
      // room for one character of label, so no piece of a split is readable:
      // cut at its spaces, it wrote the URL once a word -- once a space, for a
      // run of them -- and came back as all of those spellings.
      const url = `https://a.test/${'u'.repeat(1981)}`;
      const markdown = toMarkdown({ blocks: [b({ content: t(label, { link: url }) })] });

      expect(markdown.split('](').length).toBe(2);
      expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([{ text: `[${label}](${url})` }]);
    },
  );

  // Room for a word at a time beside the URL: each word was its own piece,
  // sixty copies of a 1,990-character URL for sixty words. A piece that can
  // carry less than a quarter of the reach beside its destination is not
  // worth the destination again, so the run is written once and comes back
  // as its text, like any link the reader cannot reach.
  test('a long label beside a URL that leaves room for a word is written once', () => {
    const url = `https://a.test/${'u'.repeat(1975)}`;
    const label = 'word '.repeat(60).trim();
    const markdown = toMarkdown({ blocks: [b({ content: t(label, { link: url }) })] });

    expect(markdown).toBe(`[${label}](${url})`);
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([{ text: `[${label}](${url})` }]);
  });

  // Written twice as long as it reads (every `|` escaped), but readable in
  // pieces beside a label: the room is counted as the reader counts it.
  test('a long label beside a URL written longer than it reads still comes back as one link', () => {
    const url = `https://a.test/${'|'.repeat(1385)}`;
    const label = 'word '.repeat(400).trim();
    const markdown = toMarkdown({ blocks: [b({ content: t(label, { link: url }) })] });

    expect(markdown.split('](').length - 1).toBe(4);
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([{ text: label, link: url }]);
  });

  test.each([
    // A rest longer than the reach is kept as the model's raw text, as a
    // marker that it is too long. Measured as the reader counts -- each
    // backslash pair once -- it passed for Markdown and went out unescaped and
    // unlinked: an asterisk pair became italic, a bracketed link a live one,
    // and a fence swallowed the paragraph after it. Measured as written, it
    // never can.
    ['a label of paths', 'C:\\dir words '.repeat(278).trim()],
    [
      'a label carrying markup',
      `${'a\\b '.repeat(970)}*not italic* [plain](https://other.test/) \n\n\`\`\`\nafter`,
    ],
  ])('a long label holding backslashes is written as text: %s', (_name, label) => {
    const url = 'https://a.test/x';
    const blocks = blocksFromMarkdown(
      toMarkdown({
        blocks: [b({ content: t(label, { link: url }) }), b({ content: t('next paragraph') })],
      }),
    );

    expect(blocks.map((block) => block.content)).toEqual([
      [{ text: label, link: url }],
      [{ text: 'next paragraph' }],
    ]);
  });

  test('a link reachable only once its escapes are counted as one reads the same', () => {
    // Over the reach as written, within it as read: the escapes it gains are
    // resolved, and the href is the URL's own.
    const url = `https://a.test/${'|'.repeat(1000)}_x_`;
    const markdown = toMarkdown({ blocks: [b({ content: t('see', { link: url }) })] });

    expect(markdown.length).toBeGreaterThan(2000);
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([{ text: 'see', link: url }]);
  });

  test('a link the reader does reach is untouched by the escapes', () => {
    const url = 'https://a.test/_x_/*y*/~~z~~?p=$5$';
    const markdown = toMarkdown({ blocks: [b({ content: t('see', { link: url }) })] });

    expect(markdown).toBe(`[see](${url})`);
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([{ text: 'see', link: url }]);
  });
});

describe('audit 13', () => {
  // A closed angle form whose URL is refused is not a link, and neither is
  // anything inside it: the plain rule used to retry from a `[` in the URL.
  // Within the reader's reach (`INLINE_SPAN_LIMIT`): a link longer than that
  // is never read as one, and what it holds is read on its own.
  test.each(['[y](<x:.[x](/q>)', '[y](<javascript:void[x](//evil.test/>)'])(
    '%s is not a link',
    (markdown) => {
      expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(t(markdown));
    },
  );

  // Nor is anything inside one whose label is a formula alone, which makes no
  // link either: refused that way, the angled rule handed the line to the
  // plain one, which retried from the `[` inside the URL.
  test.each(['[$x$](<javascript:void[x](//evil.test/>)', '[$x$](<[y](https://b.test/>)'])(
    '%s links nothing',
    (markdown) => {
      const runs = blocksFromMarkdown(markdown)[0]?.content ?? [];

      expect(runs.some((run) => run.link !== undefined)).toBe(false);
      expect(runs.filter((run) => run.math === undefined).map((run) => run.text)).toEqual([
        '[',
        markdown.slice(markdown.indexOf('$](') + 1),
      ]);
    },
  );

  // An unclosed one is just text, and a link after it is a link, as in CommonMark.
  test('a link after an unclosed angle form is still a link', () => {
    expect(blocksFromMarkdown('[y](<a[x](/q)')[0]?.content).toEqual([
      { text: '[y](<a' },
      { text: 'x', link: '/q' },
    ]);
  });

  test('an image destination that opens with "<" and does not close is not an image', () => {
    const block = blocksFromMarkdown('![a](<u:p@b.test/x.png)')[0];
    expect(block?.type).toBe('paragraph');
  });

  test('an image with no destination yet is still an image', () => {
    expect(blocksFromMarkdown('![a]()')[0]?.type).toBe('image');
  });
});

describe('audit 14', () => {
  // A `](` inside a destination is a link's hinge to the rules: a link-shaped
  // `[foo](b.ar)` in a query was made into a link of its own and its brackets
  // taken out of the URL, and a closed `](b)` made the rest of the destination
  // look like prose, so `*x*` after it was emphasised. The writer escapes the
  // bracket, and no `](` is left for a rule to find.
  test.each([
    ['https://a.test/?q=[foo](b.ar)', '[see](<https://a.test/?q=[foo\\](b.ar)>)'],
    ['mailto:a@b.test?subject=[x](/y)', '[see](<mailto:a@b.test?subject=[x\\](/y)>)'],
    ['https://a.test/?q=](b)*x*', '[see](<https://a.test/?q=\\](b)*x*>)'],
    ['mailto:a@b.test?subject=](b)_x_', '[see](<mailto:a@b.test?subject=\\](b)_x_>)'],
  ])('a link to %s is written %s', (href, markdown) => {
    const blocks = [b({ content: [{ text: 'see', link: href }] })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test('and in a table cell', () => {
    const blocks = [
      b({
        type: 'table',
        rows: [
          [[{ text: 'see', link: 'https://a.test/?q=[foo](b.ar)|](b)*x*' }], [{ text: 'z' }]],
          [[{ text: '1' }], [{ text: '2' }]],
        ] as never,
      }),
    ];
    expect(throughMarkdown(blocks)[0]?.rows).toEqual(start(blocks)[0]?.rows);
  });
});

describe('audit 15', () => {
  // A label is inline content to other readers: a backtick in the alt text
  // paired with one in the caption and the image was gone, and `<!a` with a
  // `>` later on the line was an HTML declaration.
  test.each([
    ['the ` key', '![the \\` key](https://a.test/x.png)\\\npress `Esc`'],
    ['x <!a', '![x \\<!a](https://a.test/x.png)\\\npress `Esc`'],
  ])('an image with alt %j is written %j', (alt, markdown) => {
    const blocks = [
      b({
        type: 'image',
        src: 'https://a.test/x.png',
        alt,
        content: [{ text: 'press ' }, { text: 'Esc', marks: ['code'] }],
      }),
    ];
    expect(toMarkdown({ blocks })).toBe(markdown);
    const back = throughMarkdown(blocks)[0];
    expect(back?.alt).toBe(alt);
    expect(back?.content).toEqual(start(blocks)[0]?.content);
  });

  test('a callout icon holding a backtick is escaped too', () => {
    const blocks = [
      b({
        type: 'callout',
        icon: '`',
        content: [{ text: 'run ' }, { text: 'x', marks: ['code'] }],
      }),
    ];
    expect(toMarkdown({ blocks })).toBe('> [!\\`] run `x`');
    expect(throughMarkdown(blocks)[0]?.icon).toBe('`');
  });

  // Foreign Markdown: a plain destination may hold `<` after its first
  // character, and nothing but the link closes inside it.
  test.each([
    ['[a](/p?a<b&q=*x*)', '/p?a<b&q=*x*'],
    ['[a](/p?a<b&q=_x_)', '/p?a<b&q=_x_'],
    ['[a](https://a.test/?q=<em>y</em>&r=1)', 'https://a.test/?q=%3Cem%3Ey%3C/em%3E&r=1'],
  ])('%s links to %s', (markdown, href) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([{ text: 'a', link: href }]);
  });

  // An unclosed angle form holds no whitespace, so prose after one is prose.
  test('emphasis after an unclosed angle destination still closes', () => {
    expect(blocksFromMarkdown('see [a](<b c *x*')[0]?.content).toEqual([
      { text: 'see [a](<b c ' },
      { text: 'x', marks: ['italic'] },
    ]);
  });
});

describe('audit 16', () => {
  // An alt attribute pasted from HTML can be wrapped. Written raw, the break
  // split the image line in two and the image came back as two paragraphs.
  test.each(['A chart of revenue\nby quarter', 'a\r\n  b', 'a\rb'])(
    'an alt text holding %j keeps its image',
    (alt) => {
      const blocks = [b({ type: 'image', src: 'https://a.test/x.png', alt })];
      const back = throughMarkdown(blocks);
      expect(back).toHaveLength(1);
      expect(back[0]?.type).toBe('image');
      expect(back[0]?.alt).toBe(alt.replace(/\s*[\r\n]+\s*/g, ' '));
    },
  );

  // An icon is one character (`normalizeCalloutIcon`), so the model holds
  // none with a line break; the writer still puts a label it is handed on one
  // line, and what is read back is the icon the model would have kept.
  test('a callout icon holding a line break keeps its callout', () => {
    const blocks = [b({ type: 'callout', icon: 'a\nb', content: t('text') })];
    expect(toMarkdown({ blocks })).toBe('> [!a b] text');
    const back = throughMarkdown(blocks);
    expect(back).toHaveLength(1);
    expect(back[0]?.type).toBe('callout');
    expect(back[0]?.icon).toBe('a');
    expect(start(blocks)[0]?.icon).toBe('a');
  });

  // The other edge of `inOpenDestination`'s plain form: a closed angle form
  // that was refused is over, and emphasis after it is emphasis.
  test('emphasis straight after a closed angle form that is not a link still closes', () => {
    expect(blocksFromMarkdown('[a](<b>*x*')[0]?.content).toEqual([
      { text: '[a](<b>' },
      { text: 'x', marks: ['italic'] },
    ]);
  });
});

describe('audit 17', () => {
  // The pattern that collapsed a break in a label led with `\s*`, which was
  // retried from every character of a whitespace run holding no break at all.
  test('a long run of spaces in an alt text is written in linear time', () => {
    expect(
      growth((size) => {
        toMarkdown({
          blocks: [b({ type: 'image', src: 'https://a.test/x.png', alt: `a${' '.repeat(size)}b` })],
        });
      }, 2500),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  test.each([
    ['a \n\t b', 'a b'],
    ['\na', ' a'],
    ['a\n', 'a '],
    ['a\n\n \n b', 'a b'],
    ['a  b', 'a  b'],
    // Only the whitespace around a break goes: a label's own edges are kept.
    [' a\nb', ' a b'],
    ['a\nb ', 'a b '],
    // A part between two breaks loses the whitespace on both its sides.
    ['a\n x \nb', 'a x b'],
  ])('a label %j is written with %j', (alt, written) => {
    expect(toMarkdown({ blocks: [b({ type: 'image', src: '/x.png', alt })] })).toBe(
      `![${written}](/x.png)`,
    );
  });

  // A carriage return is a line break to every reader, this one included, so
  // written raw it split the block -- and took a table apart.
  test.each(['a\rb', 'a\r\nb'])('a paragraph holding %j stays one block', (text) => {
    const back = throughMarkdown([b({ content: t(text) })]);
    expect(back).toHaveLength(1);
    expect(back[0]?.content).toEqual(t('a\nb'));
  });

  test('a table cell holding a carriage return keeps its table', () => {
    const blocks = [
      b({
        type: 'table',
        rows: [
          [[{ text: 'a\rb' }], [{ text: 'c' }]],
          [[{ text: 'd\r\ne' }], [{ text: 'f' }]],
        ] as never,
      }),
    ];
    const back = throughMarkdown(blocks);
    expect(back).toHaveLength(1);
    expect(back[0]?.rows).toEqual([
      [[{ text: 'a\nb' }], [{ text: 'c' }]],
      [[{ text: 'd\ne' }], [{ text: 'f' }]],
    ]);
  });

  test('an image caption holding a carriage return stays with its image', () => {
    const back = throughMarkdown([
      b({ type: 'image', src: '/x.png', alt: 'x', content: t('a\rb') }),
    ]);
    expect(back).toHaveLength(1);
    expect(back[0]?.content).toEqual(t('a\nb'));
  });

  test('a carriage return in a later run is rewritten too', () => {
    const back = throughMarkdown([
      b({ content: [{ text: 'x' }, { text: 'a\rb', marks: ['bold'] }] }),
    ]);
    expect(back).toHaveLength(1);
    expect(back[0]?.content).toEqual([{ text: 'x' }, { text: 'a\nb', marks: ['bold'] }]);
  });

  // In a code block too, and not only in the middle: a trailing one joined the
  // newline before the closing fence into one CRLF, and the last break was gone.
  test.each([
    ['a\r', 'a\n'],
    ['a\r\nb', 'a\nb'],
    ['\ra\r', '\na\n'],
  ])('a code block holding %j comes back as %j', (text, expected) => {
    const back = throughMarkdown([b({ type: 'code', content: t(text) })]);
    expect(back).toHaveLength(1);
    expect(back[0]?.content).toEqual(t(expected));
  });
});

describe('audit 19', () => {
  // A carriage return in a heading is a break like any other: `<br>`.
  test('a carriage return in a heading is written as a break', () => {
    const blocks = [b({ type: 'heading1', content: [{ text: 'a\rb', marks: ['bold'] }] })];
    expect(toMarkdown({ blocks })).toBe('# **a<br>b**');
  });

  // The two bounds of an open destination, which is what keeps an unclosed
  // `](` from switching emphasis off for the rest of the line: whitespace ends
  // the plain form, and a `<` ends the angle form.
  test.each([
    ['[a](b and *x*', [{ text: '[a](b and ' }, { text: 'x', marks: ['italic'] }]],
    ['[a](<b<c*x*', [{ text: '[a](<b<c' }, { text: 'x', marks: ['italic'] }]],
  ])('%s still emphasises', (markdown, content) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(content);
  });
});

describe('audit 20', () => {
  // A caption of `=` under an image line is a setext underline to other
  // readers: the image became a heading and the caption was gone.
  test.each(['===', '='])('an image caption %j is escaped', (caption) => {
    const blocks = [b({ type: 'image', src: '/x.png', alt: 'cat', content: t(caption) })];
    expect(toMarkdown({ blocks })).toBe(`![cat](/x.png)\\\n\\${caption}`);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(t(caption));
  });

  // Boundaries a mutation pass found nothing held in place. Each row is the
  // exact Markdown, and the block must come back as it went in.
  test.each([
    // References: hex in either case, and a named one with a digit in it.
    ['paragraph', '&#x41;', '\\&#x41;'],
    ['paragraph', '&#X41;', '\\&#X41;'],
    ['paragraph', 'a &frac12; b', 'a \\&frac12; b'],
    // An ordinal closed by a paren is a list marker too.
    ['paragraph', '1) x', '1\\) x'],
    ['paragraph', 'a\n1. x', 'a\\\n1\\. x'],
    // A `_` is left bare only between ASCII letters or digits, in a URL.
    ['paragraph', 'https://a.test/x_1', '<https://a.test/x_1>'],
    ['paragraph', 'http://a.test/x_y', '<http://a.test/x_y>'],
    ['paragraph', 'awww.a/a__b__c', 'awww.a/a\\_\\_b\\_\\_c'],
    ['paragraph', 'awww.é_b_é', 'awww.é\\_b\\_é'],
    // A closing sequence follows a tab as well as a space, at every level.
    ['heading1', 'a\t#', '# a\t\\#'],
    ['heading2', 'a #', '## a \\#'],
    ['heading3', 'a #', '### a \\#'],
    // Every trailing whitespace character is a reference, whatever its length.
    ['paragraph', 'a  ', 'a&#32;&#32;'],
    ['paragraph', 'a\u00a0', 'a&#160;'],
    ['paragraph', 'a\u3000', 'a&#12288;'],
  ] as const)('%s %j is written %j', (type, text, markdown) => {
    const blocks = [b({ type, content: t(text) })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    const back = throughMarkdown(blocks)[0];
    expect(back?.type).toBe(type);
    expect(back?.content).toEqual(t(text));
  });

  test('a code run with edge whitespace still has its reference escaped', () => {
    const blocks = [b({ content: [{ text: ' &#x41;', marks: ['code'] }] })];
    expect(toMarkdown({ blocks })).toBe('<code> \\&#x41;</code>');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test.each([
    ['\\_', '\\\\\\_'],
    ['a[b', 'a\\[b'],
  ])('a label %j is written %j', (label, written) => {
    const image = [b({ type: 'image', src: '/x.png', alt: label })];
    expect(toMarkdown({ blocks: image })).toBe(`![${written}](/x.png)`);
    expect(throughMarkdown(image)[0]?.alt).toBe(label);

    // The writer escapes whatever label it is handed; the model keeps an
    // icon's first character, here and when the label is read back.
    const callout = [b({ type: 'callout', icon: label, content: t('x') })];
    expect(toMarkdown({ blocks: callout })).toBe(`> [!${written}] x`);
    expect(throughMarkdown(callout)[0]?.icon).toBe(label[0]);
    expect(start(callout)[0]?.icon).toBe(label[0]);
  });

  // One character that the label has to escape, as an icon the model holds.
  test.each(['[', ']', '\\', '*', '_', '`', '<', '&', '!', '~', '#', '$'])(
    'a callout icon %j round-trips',
    (icon) => {
      const callout = [b({ type: 'callout', icon, content: t('x') })];
      expect(start(callout)[0]?.icon).toBe(icon);
      expect(throughMarkdown(callout).map((block) => [block.type, block.icon])).toEqual([
        ['callout', icon],
      ]);
    },
  );

  test.each([
    ['/a<b', '[x](</a%3Cb>)'],
    ['/a>b', '[x](</a%3Eb>)'],
  ])('a link to %s is written %s and is still a link', (href, markdown) => {
    const blocks = [b({ content: [{ text: 'x', link: href }] })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual([
      { text: 'x', link: markdown.slice(5, -2) },
    ]);
  });

  // The length bound, at its edges. The reader reaches back 2000 characters,
  // so a span written as exactly that is left whole and one character more is
  // split -- on the first pass and on every later one.
  test.each([
    ['a span written as exactly the limit', 'a'.repeat(1996)],
    ['one character over, with a space to split at', `${'ab '.repeat(665)}ab`],
    ['a remainder that is itself over the limit', `${'ab '.repeat(1166)}a`],
    ['a remainder written as exactly one over', `${'ab '.repeat(1166)}${'ab '.repeat(165)}ab`],
  ])('%s round-trips', (_name, text) => {
    const blocks = [b({ content: [{ text: 'p ' }, { text, marks: ['bold'] }] })];
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test('a tail that cannot be split is still written with its mark', () => {
    const blocks = [
      b({ content: [{ text: 'p ' }, { text: `aaa ${'x'.repeat(2500)}`, marks: ['bold'] }] }),
    ];
    const markdown = toMarkdown({ blocks });
    expect(markdown.startsWith('p **aaa**<strong> xxx')).toBe(true);
    expect(markdown).toMatch(/x<\/strong>\*\*x+\*\*$/);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // The reader, on typed or foreign text.
  test.each([
    // Any whitespace ends a URL's token, not only a space.
    ['https://a.test/\t_y_', [{ text: 'https://a.test/\t' }, { text: 'y', marks: ['italic'] }]],
    // The open destination is the last `](`, not the first.
    [
      '[a](b)[c](/p*x*q*)',
      [
        { text: 'a', link: 'b' },
        { text: 'c', link: '/p*x*q*' },
      ],
    ],
    ['[a](b:c)[c](/p*x*q*)', [{ text: '[a](b:c)' }, { text: 'c', link: '/p*x*q*' }]],
    // An angle destination holds no `<`.
    ['[a](<https://a.test/x<y>)', [{ text: '[a](<https://a.test/x<y>)' }]],
    // A reference is decoded up to U+10FFFF, and never to a NUL or half a pair.
    ['a&#1114111;', [{ text: `a${String.fromCodePoint(0x10ffff)}` }]],
    ['&#0;', [{ text: '&#0;' }]],
    ['&#55357;', [{ text: '&#55357;' }]],
    // A decoded character is text: two placeholders for an astral one, so
    // offsets stay aligned, and never a delimiter.
    ['&#128512;*a*', [{ text: '\u{1F600}' }, { text: 'a', marks: ['italic'] }]],
    ['&#42;a*', [{ text: '*a*' }]],
  ])('%j is read as %j', (markdown, content) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(content);
  });

  test('an even number of trailing backslashes is not a soft break', () => {
    expect(blocksFromMarkdown('C:\\\\dir\\\\\nnext').map((block) => block.content)).toEqual([
      t('C:\\dir\\'),
      t('next'),
    ]);
  });
});

describe('audit 21', () => {
  // A GFM delimiter row needs no pipe: `:---` under a line makes that line a
  // one-column table header. The `-`-led spellings were already escaped.
  test.each([':---', ':-', ':-:'])('an image caption %j is not a table delimiter', (caption) => {
    const blocks = [b({ type: 'image', src: '/x.png', alt: 'cat', content: t(caption) })];
    expect(toMarkdown({ blocks })).toBe(`![cat](/x.png)\\\n:\\${caption.slice(1)}`);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(t(caption));
  });

  test.each([':---', ':-', ':-:'])('nor is %j on the line after a soft break', (line) => {
    const blocks = [b({ content: t(`a\n${line}`) })];
    expect(toMarkdown({ blocks })).toBe(`a\\\n:\\${line.slice(1)}`);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(t(`a\n${line}`));
  });

  test('on every such line, not only the first', () => {
    const blocks = [b({ content: t('a\n:-\n:---') })];
    expect(toMarkdown({ blocks })).toBe('a\\\n:\\-\\\n:\\---');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(t('a\n:-\n:---'));
  });

  test('a caption whose colon is not followed by a hyphen is left alone', () => {
    const blocks = [b({ type: 'image', src: '/x.png', alt: 'cat', content: t(':b') })];
    expect(toMarkdown({ blocks })).toBe('![cat](/x.png)\\\n:b');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(t(':b'));
  });

  test('a colon that is not followed by a hyphen is left alone', () => {
    expect(toMarkdown({ blocks: [b({ content: t('a\n:b') })] })).toBe('a\\\n:b');
  });

  // Only a triangle that opens a bullet's text can be taken for a toggle's
  // marker, and the reader only unescapes one there.
  test('a triangle inside a bullet is not escaped', () => {
    const blocks = [b({ type: 'bulleted_list', content: t('press \u25BE now') })];
    expect(toMarkdown({ blocks })).toBe('- press \u25BE now');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(t('press \u25BE now'));
  });
});

describe('open items', () => {
  const shape = (blocks: Block[]) =>
    blocks.map(({ type, depth, content }) => ({ type, depth, content }));

  // A code block under a list item: its body has to be indented as far as
  // its fence, or every other reader ends the item at the first body line.
  test.each([
    [1, 'a\nb', '- p\n\n  ```\n  a\n  b\n  ```'],
    [1, '  x\ny', '- p\n\n  ```\n    x\n  y\n  ```'],
    [1, 'a\n\nb', '- p\n\n  ```\n  a\n\n  b\n  ```'],
  ] as const)('a code block at depth %i holding %j is written %j', (depth, code, markdown) => {
    const blocks = [
      b({ type: 'bulleted_list', content: t('p') }),
      b({ type: 'code', depth, content: t(code) }),
    ];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(shape(throughMarkdown(blocks))).toEqual(shape(start(blocks)));
  });

  test('two levels down, under nested bullets', () => {
    const blocks = [
      b({ type: 'bulleted_list', content: t('p') }),
      b({ type: 'bulleted_list', depth: 1, content: t('q') }),
      b({ type: 'code', depth: 2, content: t('a\n  b') }),
    ];
    expect(toMarkdown({ blocks })).toBe('- p\n  - q\n\n    ```\n    a\n      b\n    ```');
    expect(shape(throughMarkdown(blocks))).toEqual(shape(start(blocks)));
  });

  // What older versions wrote -- the body at the margin -- still reads back.
  test('a nested code block with an unindented body still reads', () => {
    const back = blocksFromMarkdown('- p\n\n  ```\na\n  b\n  ```');
    expect(back[1]?.type).toBe('code');
    expect(back[1]?.content).toEqual(t('a\n  b'));
    expect(back[1]?.depth).toBe(1);
  });

  // GFM table rows are single lines: a break written as `\` + newline inside a
  // cell split the row. `<br>` is how GFM tables spell one.
  test.each([
    ['a\nb', '| a<br>b | c |'],
    ['a\\\nb', '| a\\\\<br>b | c |'],
    ['x <br> y', '| x \\<br\\> y | c |'],
  ])('a cell holding %j is written in its row as %j', (text, row) => {
    const blocks = [
      b({
        type: 'table',
        rows: [
          [[{ text }], [{ text: 'c' }]],
          [[{ text: '1' }], [{ text: '2' }]],
        ] as never,
      }),
    ];
    expect(toMarkdown({ blocks }).split('\n')[0]).toBe(row);
    expect(throughMarkdown(blocks)[0]?.rows).toEqual(start(blocks)[0]?.rows);
  });

  test('a marked run across a break in a cell keeps its mark', () => {
    const blocks = [
      b({
        type: 'table',
        rows: [
          [
            [{ text: 'a\nb', marks: ['bold'] }],
            [{ text: 'k', marks: ['code'] }, { text: '\n' }, { text: 'm', marks: ['code'] }],
          ],
          [[{ text: 'x\ny', marks: ['code'] }], [{ text: '2' }]],
        ] as never,
      }),
    ];
    expect(throughMarkdown(blocks)[0]?.rows).toEqual(start(blocks)[0]?.rows);
  });

  test('a <br> in a foreign table cell is a line break', () => {
    expect(blocksFromMarkdown('| a<br>b | c<br/>d |\n| --- | --- |')[0]?.rows?.[0]).toEqual([
      t('a\nb'),
      t('c\nd'),
    ]);
  });

  // An escaped one is text: only a `<` behind an even run of backslashes counts.
  test('an escaped <br> in a cell is text', () => {
    expect(blocksFromMarkdown('| a\\<br>b | c\\\\<br>d |\n| --- | --- |')[0]?.rows?.[0]).toEqual([
      t('a<br>b'),
      t('c\\\nd'),
    ]);
  });

  // A quote opening with a link whose text starts with `!` was read back as a
  // callout with an icon cut out of the link.
  test('a quote opening with a link that starts with "!" stays a quote', () => {
    const blocks = [b({ type: 'quote', content: [{ text: '!a] b', link: '/u' }, { text: ' c' }] })];
    expect(toMarkdown({ blocks })).toBe('> [\\!a\\] b](/u) c');
    const back = throughMarkdown(blocks)[0];
    expect(back?.type).toBe('quote');
    expect(back?.content).toEqual(start(blocks)[0]?.content);
  });

  test('a cell full of backslashes is read in linear time', () => {
    expect(
      growth((size) => {
        blocksFromMarkdown(`| ${'\\'.repeat(size)}a | b |\n| --- | --- |`);
      }, 4000),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // A numbered item's content starts after `1. `, so its children are
  // indented that far: at two spaces every other reader ended the list there.
  test('a block nested under a numbered item is indented to its content', () => {
    const blocks = [
      b({ type: 'numbered_list', content: t('p') }),
      b({ type: 'paragraph', depth: 1, content: t('q') }),
      b({ type: 'code', depth: 1, content: t('a\nb') }),
      b({ type: 'bulleted_list', depth: 1, content: t('r') }),
      b({ type: 'paragraph', depth: 2, content: t('s') }),
    ];
    expect(toMarkdown({ blocks })).toBe(
      '1. p\n\n   q\n\n   ```\n   a\n   b\n   ```\n\n   - r\n\n     s',
    );
    expect(shape(throughMarkdown(blocks))).toEqual(shape(start(blocks)));
  });

  test('and under a two-digit number, four spaces', () => {
    const blocks = [
      ...Array.from({ length: 10 }, (_, index) =>
        b({ type: 'numbered_list', content: t(`n${index}`) }),
      ),
      b({ type: 'paragraph', depth: 1, content: t('child') }),
    ];
    expect(toMarkdown({ blocks }).endsWith('10. n9\n\n    child')).toBe(true);
    expect(shape(throughMarkdown(blocks))).toEqual(shape(start(blocks)));
  });

  // What older versions wrote -- two spaces a level, whatever the parent --
  // still reads at the same depths.
  test.each([
    ['1. p\n\n  q', [0, 1]],
    ['- a\n\n  - b\n\n    c', [0, 1, 2]],
    ['- a\n\n - b', [0, 0]],
    ['- a\n\n   - b\n\n  c', [0, 1, 1]],
  ])('%j reads at depths %j', (markdown, depths) => {
    expect(blocksFromMarkdown(markdown).map((block) => block.depth)).toEqual(depths);
  });

  // CommonMark admits balanced parentheses in a plain destination, which is
  // how Wikipedia's URLs are pasted: the link used to end at the first `)`.
  test.each([
    [
      '[wiki](https://en.wikipedia.org/wiki/Foo_(bar))',
      [{ text: 'wiki', link: 'https://en.wikipedia.org/wiki/Foo_(bar)' }],
    ],
    ['[a](https://a.test/x_(b_(c)))', [{ text: 'a', link: 'https://a.test/x_(b_(c))' }]],
    // Unbalanced, it is no destination at all, as in CommonMark.
    ['[a](https://a.test/(b)', [{ text: '[a](https://a.test/(b)' }]],
    // Parentheses around a link are prose.
    ['(see [a](/b))', [{ text: '(see ' }, { text: 'a', link: '/b' }, { text: ')' }]],
    ['[a](/b)(c)', [{ text: 'a', link: '/b' }, { text: '(c)' }]],
    [
      '[a](/b)[c](/d)',
      [
        { text: 'a', link: '/b' },
        { text: 'c', link: '/d' },
      ],
    ],
    // And nothing closes inside the destination while a paren is open.
    ['[a](/p_(x_y)_z)', [{ text: 'a', link: '/p_(x_y)_z' }]],
  ])('%s is read as %j', (markdown, content) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(content);
  });

  test('an image line with balanced parentheses in its source is an image', () => {
    const block = blocksFromMarkdown('![cat](https://a.test/c_(1).png)')[0];
    expect(block?.type).toBe('image');
    expect(block?.src).toBe('https://a.test/c_(1).png');
  });

  test('a line of links and parentheses parses in linear time', () => {
    expect(
      growth((size) => {
        blocksFromMarkdown('[a](b)(c)'.repeat(size));
      }, 200),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // GFM links a bare URL up to the next whitespace or `<`, so anything written
  // against one went into the link: an escape's backslash, a line break's, the
  // reference for a trailing space. A bare URL is written as an autolink,
  // inside which nothing is escaped and against which nothing can join; GFM's
  // trailing punctuation and unbalanced parentheses stay outside it.
  test.each([
    ['see https://a.test/~x now', 'see <https://a.test/~x> now'],
    ['https://a.test/docs\nnext', '<https://a.test/docs>\\\nnext'],
    ['see https://a.test ', 'see <https://a.test>&#32;'],
    ['see https://a.test/x.', 'see <https://a.test/x>.'],
    ['go (https://a.test/x)', 'go (<https://a.test/x>)'],
    ['https://en.wikipedia.org/wiki/Foo_(bar)', '<https://en.wikipedia.org/wiki/Foo_(bar)>'],
    ['https://a.test/x_y, then', '<https://a.test/x_y>, then'],
    ['HTTPS://A.TEST/x~y', '<HTTPS://A.TEST/x~y>'],
    // GFM leaves an entity-shaped `&…;` out of the end of the link too.
    ['see https://a.test/x&amp;', 'see <https://a.test/x>\\&amp;'],
    // A backslash ends it: this reader resolves escapes before autolinks.
    ['http://a.b/c\\:', '<http://a.b/c>\\\\:'],
    // A scheme with nothing after it links nowhere, and is left alone.
    ['see http:// now', 'see http:// now'],
    // A `www.` URL has no autolink spelling, and is left as it was.
    ['www.a.test/x_y', 'www.a.test/x_y'],
  ])('%j is written %j', (text, markdown) => {
    const blocks = [b({ content: t(text) })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(t(text));
  });

  test.each([
    [[{ text: 'https://a.test/x_y', marks: ['bold'] }], '**<https://a.test/x_y>**'],
    [
      [{ text: 'a' }, { text: 'https://a.test/x', marks: ['bold'] }, { text: 'b' }],
      'a<strong><https://a.test/x></strong>b',
    ],
    // Link text and code are not bare URLs.
    [[{ text: 'https://a.test', link: 'https://a.test/' }], '[https://a.test](https://a.test/)'],
    [[{ text: 'https://a.test/x', marks: ['code'] }], '`https://a.test/x`'],
  ] as const)('%j is written %s', (content, markdown) => {
    const blocks = [b({ content: content as never })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  test.each([
    ['<https://a.test/x_y>', [{ text: 'https://a.test/x_y' }]],
    ['<https://a.test/*x*>', [{ text: 'https://a.test/*x*' }]],
    ['a <https://a.test/x_y_> b', [{ text: 'a https://a.test/x_y_ b' }]],
    // The angle form of a destination is not an autolink.
    ['[a](<https://a.test/x>)', [{ text: 'a', link: 'https://a.test/x' }]],
    // Whitespace ends an unclosed one, and what follows is prose.
    ['<https://a.test/x *y*', [{ text: '<https://a.test/x ' }, { text: 'y', marks: ['italic'] }]],
    // Only an absolute http(s) URL is one; `<u>` and the rest are tags.
    ['<b>x', [{ text: '<b>x' }]],
  ])('%j is read as %j', (markdown, content) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(content);
  });

  // Inside `<code>…</code>` GFM autolinks a URL as it does anywhere, so the
  // escape after it went into the link; in a backtick span it does not.
  test.each([
    [[{ text: 'see http://a.b~x', marks: ['code'] }], '<code>see <http://a.b~x></code>'],
    [[{ text: 'see http://a.b', marks: ['code'] }], '`see http://a.b`'],
  ] as const)('code %j is written %s', (content, markdown) => {
    const blocks = [b({ content: content as never })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // The `](<…>)` of a destination is a link's own spelling, not an autolink:
  // taken for one, a URL holding an unbalanced `)` lost its link.
  test('a link whose URL holds an unbalanced paren keeps its link', () => {
    const blocks = [b({ content: [{ text: 'a', link: 'https://a.test/x)y' }] })];
    expect(toMarkdown({ blocks })).toBe('[a](<https://a.test/x)y>)');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // An autolink's text is plain once it closes, so what follows can pair with
  // it: a URL holding a delimiter or a bracket keeps the escaped spelling.
  test.each([
    [[{ text: 'https://a.test/*x' }, { text: 'y', marks: ['italic'] }], 'https://a.test/\\*x*y*'],
    [[{ text: 'https://a.test/)![a](b' }, { text: ')' }], 'https://a.test/)!\\[a\\](b)'],
    [[{ text: 'https://a.test/`x' }, { text: 'y', marks: ['code'] }], 'https://a.test/\\`x`y`'],
  ] as const)('%j is written %s', (content, markdown) => {
    const blocks = [b({ content: content as never })];
    expect(toMarkdown({ blocks })).toBe(markdown);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // A `|` ends it, so a URL in a table cell does not split the cell.
  test('a URL holding a pipe in a table cell stays in its cell', () => {
    const blocks = [
      b({
        type: 'table',
        rows: [
          [[{ text: 'https://a.test/x_y_| a |' }], [{ text: 'c' }]],
          [[{ text: '1' }], [{ text: '2' }]],
        ] as never,
      }),
    ];
    expect(toMarkdown({ blocks }).split('\n')[0]).toBe('| <https://a.test/x_y>\\_\\| a \\| | c |');
    expect(throughMarkdown(blocks)[0]?.rows).toEqual(start(blocks)[0]?.rows);
  });

  test('a struck URL holding a tilde keeps the escaped spelling', () => {
    const blocks = [b({ content: [{ text: 'https://a.test/~x', marks: ['strikethrough'] }] })];
    expect(toMarkdown({ blocks })).toBe('~~https://a.test/\\~x~~');
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // Through the HTML clipboard. A to-do is written `☐ ` and its text; the
  // reader stripped the box and every space after it, so a to-do whose text
  // starts with whitespace, or is only a line break, lost it.
  test.each(['\tx', '  3.', '\n', ' a'])(
    'a to-do holding %j survives the HTML clipboard',
    (text) => {
      const blocks = [b({ type: 'todo', checked: true, content: t(text) })];
      expect(throughHtml(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
    },
  );

  // In a list this editor wrote, an empty item is a block. Another editor's
  // HTML may use one only to hold a nested list, which is why foreign ones go.
  test.each(['bulleted_list', 'numbered_list', 'todo'] as const)(
    'an empty %s with a nested item survives the HTML clipboard',
    (type) => {
      const blocks = [b({ type, content: [] }), b({ type, depth: 1, content: t('child') })];
      expect(shape(throughHtml(blocks))).toEqual(shape(start(blocks)));
    },
  );

  // Text that is only whitespace, ahead of a nested list, reads as the HTML's
  // own formatting: the writer puts it in a span so it reads as text.
  test.each([' ', '\t\n  '])('a list item holding only %j survives the HTML clipboard', (text) => {
    const blocks = [
      b({ type: 'bulleted_list', content: t(text) }),
      b({ type: 'bulleted_list', depth: 1, content: t('child') }),
    ];
    expect(shape(throughHtml(blocks))).toEqual(shape(start(blocks)));
  });
});

describe('audit 24', () => {
  const shape = (blocks: Block[]) =>
    blocks.map(({ type, depth, content }) => ({ type, depth, content }));

  // The reader closes an autolink only within its window, so one longer than
  // that was never read back and gained a pair of brackets on every save.
  test('a URL too long for the reader to close keeps the escaped spelling', () => {
    const url = `https://a.test/?q=${'x'.repeat(2100)}`;
    const blocks = [b({ content: t(`see ${url} end`) })];
    expect(toMarkdown({ blocks })).toBe(`see ${url} end`);
    expect(throughMarkdown(throughMarkdown(blocks))[0]?.content).toEqual(t(`see ${url} end`));
  });

  test('one that fits is still an autolink', () => {
    const url = `https://a.test/?q=${'x'.repeat(1900)}`;
    const blocks = [b({ content: t(`see ${url} end`) })];
    expect(toMarkdown({ blocks })).toBe(`see <${url}> end`);
    expect(throughMarkdown(blocks)[0]?.content).toEqual(t(`see ${url} end`));
  });

  // A `<br>` in a backtick span is code, in a heading or a table cell as
  // anywhere: GFM shows it, and so did this reader before it read `<br>` there.
  test.each([
    [
      '# The `<br>` element',
      [{ text: 'The ' }, { text: '<br>', marks: ['code'] }, { text: ' element' }],
    ],
    ['# a ``x <br> y`` b', [{ text: 'a ' }, { text: 'x <br> y', marks: ['code'] }, { text: ' b' }]],
    ['# a<br>b', [{ text: 'a\nb' }]],
  ])('%j is read as %j', (markdown, content) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(content);
  });

  test('and in a table cell', () => {
    expect(
      blocksFromMarkdown('| Tag | Use |\n| --- | --- |\n| `<br>` | a<br>b |')[0]?.rows?.[1],
    ).toEqual([[{ text: '<br>', marks: ['code'] }], t('a\nb')]);
  });

  // A code span takes precedence over an autolink, as in CommonMark: showing
  // autolink syntax in code is what documentation does.
  test.each([
    [
      'Autolinks look like `<https://example.com>`.',
      [
        { text: 'Autolinks look like ' },
        { text: '<https://example.com>', marks: ['code'] },
        { text: '.' },
      ],
    ],
    [
      'Prefix `<https://a.test/x` here',
      [{ text: 'Prefix ' }, { text: '<https://a.test/x', marks: ['code'] }, { text: ' here' }],
    ],
  ])('%j is read as %j', (markdown, content) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(content);
  });

  // Markdown from `main` wrote a nested block's leading space raw, so a child
  // one level below it sat one column short of two more.
  test('nested depths written by main still read', () => {
    expect(blocksFromMarkdown('- a\n\n   b\n\n    - c').map((block) => block.depth)).toEqual([
      0, 1, 2,
    ]);
  });

  // `main` also wrote a leading tab raw after the indentation: it is not
  // indentation, though the text loses it as it always did.
  test('a tab after the indentation is not more indentation', () => {
    expect(blocksFromMarkdown('- a\n\n  \tb\n\n    - c').map((block) => block.depth)).toEqual([
      0, 1, 2,
    ]);
  });

  // An unbalanced destination is no link: the pattern took the first `](`
  // after the `[`, while the parentheses were balanced against the last.
  test('[x](https://w.test/a](b) is no link', () => {
    expect(blocksFromMarkdown('[x](https://w.test/a](b)')[0]?.content).toEqual(
      t('[x](https://w.test/a](b)'),
    );
  });

  // Balanced, it is one link to the whole destination, as in CommonMark; it
  // used to end at the inner `)` and italicise the `y` after it.
  test('[x](https://x.test/a](b)/_y_) is one link', () => {
    expect(blocksFromMarkdown('[x](https://x.test/a](b)/_y_)')[0]?.content).toEqual([
      { text: 'x', link: 'https://x.test/a](b)/_y_' },
    ]);
  });

  // Fixes that nothing pinned.
  test('nothing closes in a destination while a paren in it is open', () => {
    expect(blocksFromMarkdown('[x](/wiki/F_(b)_c_)')[0]?.content).toEqual([
      { text: 'x', link: '/wiki/F_(b)_c_' },
    ]);
  });

  // Not one image whose destination runs to the last `)`. Read inline, it is
  // the image, then the `(c)` written after it, as CommonMark reads it.
  test('an image line whose parens do not balance is no image', () => {
    expect(
      blocksFromMarkdown('![a](https://a.test/x.png)(c)').map((block) => [
        block.type,
        block.src ?? richToPlainText(block.content),
      ]),
    ).toEqual([
      ['image', 'https://a.test/x.png'],
      ['paragraph', '(c)'],
    ]);
  });

  test('a URL holding ~~ keeps the escaped spelling', () => {
    const blocks = [
      b({ content: [{ text: 'https://a.test/x~~a' }, { text: 'c', marks: ['strikethrough'] }] }),
    ];
    expect(throughMarkdown(blocks)[0]?.content).toEqual(start(blocks)[0]?.content);
  });

  // A nested fence the document ends inside is unindented too.
  test('an unclosed nested fence', () => {
    const back = blocksFromMarkdown('1. a\n\n   ```\n   x\n   y');
    expect(shape(back)).toEqual(
      shape([
        b({ type: 'numbered_list', content: t('a') }),
        b({ type: 'code', depth: 1, content: t('x\ny') }),
      ]),
    );
  });

  // The writer indents a nested code block with spaces, so only spaces come
  // off: a tab at the start of a line of older output is the code's own.
  test.each([
    ['- p\n\n  ```\n\t (x\n  ```', '\t (x'],
    ['- p\n\n  ```\n\t\n  a\n  ```', '\t\n  a'],
    ['- p\n\n  ```\n \n  a\n  ```', ' \n  a'],
  ])('%j reads its code as %j', (markdown, code) => {
    expect(blocksFromMarkdown(markdown)[1]?.content).toEqual(t(code));
  });
});

describe('audit 25', () => {
  // A code span that opened inside an autolink closes nothing: the autolink
  // started first, and CommonMark links the whole of it.
  test.each([
    ['<https://a.test/`x`>', [{ text: 'https://a.test/`x`' }]],
    // A backtick inside the autolink opens nothing either.
    ['<https://a.test/`x>', [{ text: 'https://a.test/`x' }]],
    ['`a` <https://a.test/x>', [{ text: 'a', marks: ['code'] }, { text: ' https://a.test/x' }]],
  ])('%j is read as %j', (markdown, content) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(content);
  });

  // The window edge exactly: a URL of the limit less two is the longest the
  // reader can close as an autolink.
  test.each([1997, 1998, 1999, 2000])('a %i-character URL survives three saves', (length) => {
    const url = `https://a.test/?q=${'x'.repeat(length - 'https://a.test/?q='.length)}`;
    const blocks = [b({ content: t(`see ${url} end`) })];
    expect(throughMarkdown(throughMarkdown(throughMarkdown(blocks)))[0]?.content).toEqual(
      t(`see ${url} end`),
    );
  });

  // An escaped backtick opens no code span, so a `<br>` after one is a break.
  test.each([['# a \\`<br>\\` b', [{ text: 'a `\n` b' }]]])(
    '%j is read as %j',
    (markdown, content) => {
      expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(content);
    },
  );

  test('and in a table cell', () => {
    expect(blocksFromMarkdown('| a \\`<br>\\` b |\n| --- |')[0]?.rows?.[0]).toEqual([
      t('a `\n` b'),
    ]);
  });

  // A list item's child sits at its content column, so one a column short of
  // that is the item's sibling, as in CommonMark.
  test('an off-by-one item under a list item is its sibling', () => {
    expect(blocksFromMarkdown('1. Step\n   - a\n    - b').map((block) => block.depth)).toEqual([
      0, 1, 1,
    ]);
  });

  // A fence indented with a tab, as editors that indent lists with tabs write
  // it: its body loses that tab.
  test('a tab-indented fence in a list', () => {
    const back = blocksFromMarkdown('- item\n\t```js\n\tconst a = 1;\n\t\treturn a;\n\t```');
    expect(back[1]?.content).toEqual(t('const a = 1;\n\treturn a;'));
  });
});

describe('audit 26', () => {
  // The backticks of a code span refused inside an autolink stay text, and
  // pair with nothing later: `with` is not swallowed into a span they open.
  test.each([
    [
      'Compare <http://host/`path` with `other`.',
      [
        { text: 'Compare <http://host/`path` with ' },
        { text: 'other', marks: ['code'] },
        { text: '.' },
      ],
    ],
    [
      'Call <https://api.test/`v`/items> with `GET`.',
      [
        { text: 'Call https://api.test/`v`/items with ' },
        { text: 'GET', marks: ['code'] },
        { text: '.' },
      ],
    ],
    // An autolink inside a double-backtick code span is code, brackets and all.
    [
      'x ``<https://a.test/>`` y',
      [{ text: 'x ' }, { text: '<https://a.test/>', marks: ['code'] }, { text: ' y' }],
    ],
    // An autolink's `<` right after another `<` opens none: the second `>`
    // would close the URL a second time and take both outer brackets with it.
    ['see <<https://a.test/>> now', [{ text: 'see <<https://a.test/>> now' }]],
  ])('%j is read as %j', (markdown, content) => {
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual(content);
  });

  // Runs pair by length, so a single backtick inside a double-backtick span
  // leaves it open, and the autolink in it keeps its brackets. (Where the
  // backticks go is the per-character pairing `main` already had.)
  test('an autolink after a lone backtick in a double-backtick span', () => {
    const content = blocksFromMarkdown('x ``a` <https://a.test/>`` y')[0]?.content ?? [];
    expect(content.map((run) => run.text).join('')).toContain('<https://a.test/>');
  });

  // A tab-indented line's column is an estimate (a tab counts two), so the
  // two-columns-a-level rule still applies to it under a list item.
  test('a tab-indented item under a list item nests', () => {
    expect(blocksFromMarkdown('1. a\n   - b\n\t\t- c').map((block) => block.depth)).toEqual([
      0, 1, 2,
    ]);
  });

  // What counts as a list item for that rule: both ordinal spellings, and not
  // emphasis that happens to start with a bullet character.
  test.each([
    ['1. Step\n   1. a\n    - b', [0, 1, 1]],
    ['1. Step\n   1) a\n    - b', [0, 1, 1]],
    ['1. Step\n   *emph*\n    - b', [0, 1, 2]],
  ])('%j nests as %j', (markdown, depths) => {
    expect(blocksFromMarkdown(markdown).map((block) => block.depth)).toEqual(depths);
  });
});

describe('audit 27', () => {
  // The opener's own run is walked back over whole, however long: a triple
  // run opens on its last backtick, not on a run left open behind it.
  test('an inline triple-backtick span is code', () => {
    expect(blocksFromMarkdown('x ```a``` y')[0]?.content).toEqual([
      { text: 'x ' },
      { text: 'a', marks: ['code'] },
      { text: ' y' },
    ]);
  });

  // Every bullet, and a bare marker with nothing after it, is a list item.
  test.each(['*', '+', '-\n', '1.\n'])('%j under a list item takes its child column', (marker) => {
    const line = marker.endsWith('\n') ? `   ${marker.trimEnd()}` : `   ${marker} a`;
    expect(blocksFromMarkdown(`1. Step\n${line}\n    - b`).map((block) => block.depth)).toEqual([
      0, 1, 1,
    ]);
  });
});

describe('audit 28', () => {
  // An HTML tag shown in code is code: the tag rules do not close inside an
  // open code span, as the autolink does not.
  test.each(['<em>hi</em>', '<strong>a</strong>', '<code>x</code>', '<u>x</u>', '<s>x</s>'])(
    'Write `%s` for it.',
    (tag) => {
      expect(blocksFromMarkdown(`Write \`${tag}\` for it.`)[0]?.content).toEqual([
        { text: 'Write ' },
        { text: tag, marks: ['code'] },
        { text: ' for it.' },
      ]);
    },
  );

  // A label is inline content to every other reader, so emphasis and entity
  // characters in an alt text or an icon are escaped.
  test.each(['*a*', '_a_', '~~a~~', 'Tom &amp; Jerry &copy;'])('alt %j', (alt) => {
    const image = b({ type: 'image', src: 'https://a.test/i.png', alt });
    const markdown = toMarkdown({ blocks: [image] });
    expect(markdown).not.toContain(`[${alt}]`);
    expect(blocksFromMarkdown(markdown)[0]?.alt).toBe(alt);
  });

  // A list item's blocks are read in place: copying them copied every level
  // nested below, once per level.
  test('text after nested lists, many levels deep, reads in linear time', () => {
    const level = `<ul><li>a<ul><li>b</li></ul>${'<p>c</p>'.repeat(20)}`;
    expect(
      growth((size) => {
        blocksFromHtml(document, `${level.repeat(size)}${'</li></ul>'.repeat(size)}`);
      }, 12),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // A wrapper between list levels is never distributed from inside an item:
  // doing so cloned everything below it once per level, and shells piled up.
  test.each([
    [
      'a <b> between levels',
      (n: number) => `${'<ul><li>a<b>'.repeat(n)}${'</b></li></ul>'.repeat(n)}`,
    ],
    [
      'a <b> holding a block',
      (n: number) => `${'<ul><li><b>a<pre>x</pre>'.repeat(n)}${'</b></li></ul>'.repeat(n)}`,
    ],
    [
      'a styled span between levels',
      (n: number) =>
        `${'<ul><li>a<span style="font-weight:700"><ul><li>'.repeat(n)}x${'</li></ul></span></li></ul>'.repeat(n)}`,
    ],
    [
      'a block and a wrapper per level',
      (n: number) => `${'<ul><li>a<pre>x</pre><b>'.repeat(n)}${'</b></li></ul>'.repeat(n)}`,
    ],
  ])(
    '%s reads in linear time',
    (_name, html) => {
      expect(growth((size) => void blocksFromHtml(document, html(size)), 8)).toBeLessThan(LINEAR);
    },
    60_000,
  );

  // An item's quote and table are visited now, so a quote's lists and a
  // table's cells must not each be read through everything nested below them.
  //
  // Measured against the same items laid out flat rather than against a
  // smaller nesting: the property is that each level is read once, which a
  // flat list of the same items reads by construction, so the ratio sits near
  // one whatever the machine is doing. A ratio between two depths was used
  // before and was flaky: the list bound caps the depth, the fixed costs do
  // not scale, and honest linear work measured 18 to 50 against a bound of 30.
  // Reading each level through the rest is about n/2 times the flat cost:
  // made to (a `parseRichText` of each quote's whole subtree, a read of each
  // anchor's whole item), the quote and the anchor cases both fail.
  // The table case cannot regress that way today -- a table nested in a cell
  // is dropped, so only the outer one is read -- and stands guard over the
  // cell reader, which once copied the cell's subtree per table.
  const nestedOverFlat = (nested: string, flat: string): number =>
    ratioOf(
      () => () => blocksFromHtml(document, nested),
      () => () => blocksFromHtml(document, flat),
      NESTED_OVER_FLAT,
    );

  test.each([
    ['a quote', '<blockquote>', '</blockquote>'],
    ['a table', '<table><tr><td>', '</td></tr></table>'],
  ])('%s per level costs what the same items cost flat', (_name, open, close) => {
    const pad = '<i>q</i>'.repeat(20);
    const levels = 192;
    const nested = `${`<ul><li>a${open}${pad}`.repeat(levels)}${`${close}</li></ul>`.repeat(levels)}`;
    const flat = `<ul>${`<li>a${open}${pad}${close}</li>`.repeat(levels)}</ul>`;

    expect(nestedOverFlat(nested, flat)).toBeLessThan(NESTED_OVER_FLAT);
  });

  // The same reading, counted rather than timed: each level's lists were once
  // found by querying the whole subtree below it, and a timing ratio cannot
  // tell that apart from honest work under load (it read 53-71 against 20-47).
  // Counted is what three of the DOM's search tools hand the reader -- every
  // element `querySelectorAll` returns, every node a tree walker visits, every
  // `closest` call -- a count no load moves: about 16x for 16x the levels when
  // each level is read once, about 256x when every level searches the levels
  // below with one of them (both spellings the defect has had are caught).
  // Not counted: a search spelled another way (`querySelector`,
  // `getElementsByTagName`, `textContent`, a walk by hand, `closest`'s own
  // climb), which is the timing test's to catch; and the count must be above
  // zero, or the test passes for a reader that uses none of the three.
  test('a quote per level is searched once per level', () => {
    const pad = '<i>q</i>'.repeat(20);
    const html = (n: number) =>
      `${`<ul><li>a<blockquote>${pad}`.repeat(n)}${'</blockquote></li></ul>'.repeat(n)}`;
    const owner = (start: object, name: string): Record<string, unknown> => {
      let at: object | null = start;

      while (at && !Object.prototype.hasOwnProperty.call(at, name)) {
        at = Object.getPrototypeOf(at);
      }

      return at as Record<string, unknown>;
    };
    const element = document.createElement('div');
    const elements = owner(element, 'querySelectorAll');
    const closests = owner(element, 'closest');
    const documents = owner(document.implementation.createHTMLDocument(''), 'createTreeWalker');
    const query = elements.querySelectorAll as (this: Element, selector: string) => NodeList;
    const closest = closests.closest as (this: Element, selector: string) => Element | null;
    const walker = documents.createTreeWalker as (
      this: Document,
      root: Node,
      show?: number,
      filter?: NodeFilter | null,
    ) => TreeWalker;
    let searched = 0;

    elements.querySelectorAll = function counted(this: Element, selector: string) {
      const result = query.call(this, selector);
      searched += result.length;
      return result;
    };
    closests.closest = function counted(this: Element, selector: string) {
      searched += 1;
      return closest.call(this, selector);
    };
    documents.createTreeWalker = function counted(
      this: Document,
      root: Node,
      show?: number,
      filter?: NodeFilter | null,
    ) {
      const accept =
        typeof filter === 'function' ? filter : filter ? filter.acceptNode.bind(filter) : null;
      const made = walker.call(
        this,
        root,
        show,
        accept
          ? (node: Node) => {
              searched += 1;
              return accept(node);
            }
          : filter,
      );
      const next = made.nextNode.bind(made);
      made.nextNode = () => {
        if (!accept) {
          searched += 1;
        }

        return next();
      };
      return made;
    };

    try {
      const count = (n: number): number => {
        searched = 0;
        blocksFromHtml(document, html(n));
        return searched;
      };
      const few = count(12);

      expect(few).toBeGreaterThan(0);
      expect(count(192) / few).toBeLessThan(40);
    } finally {
      elements.querySelectorAll = query;
      closests.closest = closest;
      documents.createTreeWalker = walker;
    }
  });

  // The parser rebuilds an anchor around every level, so one item's text
  // reaches every skipped list below it: a look-ahead from each for text after
  // it went through the rest. Only one item is read, so this is not capped by
  // the list bound.
  test('anchors between list levels cost what the same anchors cost flat', () => {
    const levels = 1600;
    const nested = `${'<ul><li>a<a href="https://x.test/">'.repeat(levels)}${'</a></li></ul>'.repeat(levels)}`;
    const flat = `<ul>${'<li>a<a href="https://x.test/"></a></li>'.repeat(levels)}</ul>`;

    expect(nestedOverFlat(nested, flat)).toBeLessThan(NESTED_OVER_FLAT);
  });

  // Breaks deferred past skipped blocks are dropped in one pass, not one
  // splice each. Splicing is a fast copy, so it only shows at this size.
  test('many skipped blocks with only whitespace after them read in linear time', () => {
    expect(
      growth((size) => {
        blocksFromHtml(document, `<h1>a${'<ul></ul><b> </b>'.repeat(size)}</h1>`);
      }, 12000),
    ).toBeLessThan(LINEAR);
    // The largest growth test (a 3 GB heap at the large size): 37 s in the
    // full suite on a twelve-core machine, so 60 s was not enough on CI's four.
  }, 120_000);

  // Text beside images in a deep chain of formatting carries the chain's
  // formatting in one shell per piece, worked out a level at a time: a copy
  // of the whole chain per piece of text was cubic.
  test('text beside images in a deep formatting chain reads in linear time', () => {
    expect(
      growth((size) => {
        blocksFromHtml(
          document,
          `${'<b>x<img src="https://x.test/i.png">'.repeat(size)}${'</b>'.repeat(size)}`,
        );
      }, 120),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // The last run holding text is remembered as the output grows, so a long
  // stretch of space-only runs is not looked back over at every break.
  test('many space-only runs between empty blocks read in linear time', () => {
    expect(
      growth((size) => {
        blocksFromHtml(document, `<p>s</p><div>${'<i> </i><center></center>'.repeat(size)}x</div>`);
      }, 1000),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // Whether a wrapper holds a display block is remembered per element, so a
  // deep chain is asked once, not once per level.
  test('a deep chain holding an image and a display block reads in linear time', () => {
    expect(
      growth((size) => {
        blocksFromHtml(
          document,
          `${'<b><i>t'.repeat(size)}<img src="https://x.test/i.png">${'<span>w</span>'.repeat(10 * size)}<center>c</center>${'</i></b>'.repeat(size)}`,
        );
      }, 25),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // A srcset is read in one pass, however many candidates or separators.
  test('a long srcset reads in linear time', () => {
    expect(
      growth((size) => {
        blocksFromHtml(
          document,
          `<img srcset="${'https://x.test/i.png 1x, '.repeat(size)}${', '.repeat(size)}${'a,'.repeat(size)}">`,
        );
      }, 4000),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // Whether an element lays out items is read from its style once, not once
  // per item asking about its container.
  test('many flex items under a long style read in linear time', () => {
    expect(
      growth((size) => {
        blocksFromHtml(
          document,
          `<div style="${'color: red; '.repeat(size)}display: flex">${'<a>w</a> '.repeat(size)}</div>`,
        );
      }, 400),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // Whether a block sits in an inline box is found by climbing, and the
  // climb is remembered: a deep chain of them is climbed once.
  test('deep blocks declared inside inline spans read in linear time', () => {
    expect(
      growth((size) => {
        blocksFromHtml(
          document,
          `<pre>${'<span><span style="display:block">x</span><span>'.repeat(size)}${'</span></span>'.repeat(size)}</pre>`,
        );
      }, 150),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  // Each text in a code grid finds its line by climbing, and the climb is
  // remembered: deep markup inside one line is climbed once, not per text.
  test('deep markup in a code grid reads in linear time', () => {
    expect(
      growth((size) => {
        blocksFromHtml(
          document,
          `<pre><code style="display: grid">${'<span><i>c</i>c<i>c</i>'.repeat(size)}${'</span>'.repeat(size)}</code></pre>`,
        );
      }, 300),
    ).toBeLessThan(LINEAR);
  }, 60_000);

  test.each(['*a*', '&amp;'])('icon %j', (icon) => {
    const callout = b({ type: 'callout', icon, content: t('x') });
    const markdown = toMarkdown({ blocks: [callout] });
    expect(markdown).not.toContain(`[!${icon}]`);
    // Read back whole and then held to one character, as the model holds it.
    expect(blocksFromMarkdown(markdown).map((block) => [block.type, block.icon])).toEqual([
      ['callout', icon[0]],
    ]);
  });
});

describe('a stored carriage return is a line break', () => {
  /**
   * `normalizeDocument` is the boundary every loaded document crosses. A
   * `\r\n` kept from a Windows tool, or a lone `\r`, stayed in the model: the
   * caret stepped over it as a character of its own, and the Markdown writer
   * wrote a lone one as a hard break.
   */
  test('in a block, a code block and a table cell', () => {
    const doc = normalizeDocument({
      blocks: [
        b({ type: 'code', content: [{ text: 'if (x) {\r\n  y();\rZ\n}' }] }),
        b({ content: [{ text: 'mac\rclassic' }, { text: ' and\r\n', marks: ['bold'] }] }),
        b({ type: 'table', content: [], rows: [[[{ text: 'a\r\nb' }], [{ text: 'c' }]]] }),
      ],
    });

    expect(doc.blocks[0]!.content).toEqual([{ text: 'if (x) {\n  y();\nZ\n}' }]);
    expect(doc.blocks[1]!.content).toEqual([
      { text: 'mac\nclassic' },
      { text: ' and\n', marks: ['bold'] },
    ]);
    expect(doc.blocks[2]!.rows![0]![0]).toEqual([{ text: 'a\nb' }]);
  });

  test('so it reads back from Markdown as it was', () => {
    const doc = normalizeDocument({ blocks: [b({ content: [{ text: 'mac\rclassic' }] })] });

    expect(
      normalizeDocument({ blocks: blocksFromMarkdown(toMarkdown(doc)) }).blocks[0]!.content,
    ).toEqual(doc.blocks[0]!.content);
  });
});

describe('a text range copied out of the editor reads back as it was', () => {
  /**
   * R2-PARSE-4 / R2-EDIT-3: the HTML a text-range copy writes is what every
   * other application reads, and what this reader reads when a browser drops
   * `application/x-neditor` between origins. Its spaces were left unmarked, so
   * an indented line from a code block lost its indent and its double space.
   */
  const copy = (block: Block, start: number, end: number): DataTransfer => {
    const host = document.createElement('div');
    document.body.append(host);
    const editor = createEditor({ element: host, doc: { blocks: [block] } });
    const data = new DataTransfer();

    editor.focusRange(block.id, start, end);
    editor.element
      .querySelector('.neditor-block__content')!
      .dispatchEvent(
        new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    editor.destroy();
    host.remove();

    return data;
  };

  test('from a code block, as a code block', () => {
    const text = 'x = 0\ndef f():\n    return  1';
    const data = copy(b({ id: 'c', type: 'code', content: t(text) }), 6, text.length);

    expect(blocksFromHtml(document, data.getData('text/html'))).toEqual([
      expect.objectContaining({ type: 'code', content: t('def f():\n    return  1') }),
    ]);
  });

  test('from a paragraph, with its spaces and tabs', () => {
    const text = 'say  \tthis   ';
    const data = copy(b({ id: 'p', content: t(`(${text})`) }), 1, text.length + 1);

    expect(
      blocksFromHtml(document, data.getData('text/html')).map((block) => block.content),
    ).toEqual([t(text)]);
  });
});

describe('formula atom in a link destination', () => {
  // The reader refuses a destination holding U+FFFC, and `sanitizeUrl` keeps
  // a relative href as written, so `[x](/a\uFFFC)` came back as that text.
  test.each([
    ['/a\uFFFC', '/a%EF%BF%BC'],
    ['#s\uFFFC', '#s%EF%BF%BC'],
    ['/a \uFFFC', '/a%20%EF%BF%BC'],
  ])('a link to %j is still a link', (link, read) => {
    const markdown = toMarkdown({ blocks: [b({ content: t('x', { link }) })] });

    expect(markdown).not.toContain('\uFFFC');
    expect(blocksFromMarkdown(markdown)[0]?.content).toEqual([{ text: 'x', link: read }]);
  });

  // An image line is read whole, never by the link rule, so its source keeps
  // the atom as written: encoding it there too changed a string that already
  // came back.
  test('an image source keeps it', () => {
    const image = b({ type: 'image', src: '/i\uFFFC.png', alt: 'p' });

    expect(start([image])[0]?.src).toBe('/i\uFFFC.png');
    expect(blocksFromMarkdown(toMarkdown({ blocks: [image] }))[0]?.src).toBe('/i\uFFFC.png');
  });
});

describe('foreign Markdown read once, then round-tripped (CB1-CB3)', () => {
  const view = (blocks: readonly Block[]): unknown[] =>
    blocks.map((block) => [
      block.type,
      block.depth,
      block.src ?? '',
      block.alt ?? '',
      block.content.map((run) => [run.text, run.link ?? '']),
    ]);

  test.each([
    // A README's badge row, its relative links and a numbered step list.
    '[![ci](https://ci.test/b.png)](https://ci.test/) Build ![cov](https://c.test/c.svg) ok',
    // A badge whose link is a file in the repository is its picture too (VR1).
    '[![License](https://img.shields.io/badge/l-MIT-blue.svg)](LICENSE) [![ci](https://ci.test/b.png)](CONTRIBUTING.md) ok',
    'See [the guide](README.md) and ![logo](logo.png)',
    '5. five\n6. six\n\nnote\n\n1. one\n2. two',
    '- item ![x](https://i.test/x.png) after',
  ])('%j', (markdown) => {
    const blocks = blocksFromMarkdown(markdown);

    expect(view(blocksFromMarkdown(toMarkdown({ blocks })))).toEqual(view(blocks));
    expect(view(blocksFromHtml(document, blocksToHtml(document, blocks)))).toEqual(view(blocks));
  });
});

describe("an image's `!` is the source's, generated (VX-1)", () => {
  /**
   * A seeded fuzz over the characters an inline image is spelled with, beside
   * every span that can end in one of them: bold, italic, strikethrough and
   * code runs, links whose label ends in `!` (relative destinations among
   * them), formulas whose TeX holds `!`, `[` and `]` -- which puts a raw `![`
   * on the line and turns the reader's image mode on -- and image blocks
   * between the text blocks. The generator stays inside the round trip's
   * bounds, the classes `KNOWN_MARKDOWN_FAILURES` names: no empty text
   * block, no `$`, no trailing backslash and no `](` in TeX, nothing near
   * `INLINE_SPAN_LIMIT`, no U+FFFC in a destination. So every case is held
   * to the property itself, as `survives` asks it. Seeded, so a failure
   * names its case.
   */
  let seed = 20261128;
  const random = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;

    return seed / 0x7fffffff;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const WORDS = [
    'a',
    'Hi',
    'x y',
    '!',
    '[',
    ']',
    '(',
    ')',
    '[x]',
    '(y)',
    '*',
    '_',
    '$',
    '\\',
    '<',
    '>',
    '![',
    '](',
    '![a](b)',
    '[c](d)',
    'x!',
    '!x',
  ];
  const LINKS = [
    'https://a.test/p',
    'https://a.test/x.png',
    'p',
    'docs/x.png',
    '../q',
    'https://a.test/?q=!',
  ];
  const TEX = ['a![b]', '!', '[x]', 'a!', '![b] (c)', 'x_1', '[0,1)'];
  const MARKS = [['bold'], ['italic'], ['strikethrough'], ['code']] as const;
  const word = (): string => pick(WORDS) + (random() < 0.4 ? '!' : '');

  const runs = (): TextRun[] => {
    const out: TextRun[] = [{ text: word() }];

    for (let at = Math.floor(random() * 5); at > 0; at -= 1) {
      if (random() < 0.5) {
        out.push({ text: ' ' });
      }

      const kind = random();

      if (kind < 0.15) {
        out.push(m(pick(TEX)) as TextRun);
      } else if (kind < 0.4) {
        out.push({ text: word(), link: pick(LINKS) });
      } else if (kind < 0.7) {
        out.push({ text: word(), marks: [...pick(MARKS)] });
      } else {
        out.push({ text: word() });
      }
    }

    return out;
  };
  const TYPES = ['paragraph', 'bulleted_list', 'heading1'] as const;
  const cases = Array.from({ length: 3000 }, (_, at) => {
    const blocks: Block[] = [];

    for (let count = 1 + Math.floor(random() * 3); count > 0; count -= 1) {
      blocks.push(b({ type: pick(TYPES), content: runs() }));

      if (count > 1 && random() < 0.3) {
        blocks.push(
          b({
            type: 'image',
            src: pick(['https://a.test/i.png', 'i.png']),
            alt: pick(['', 'a!', 'x[y]']),
          }),
        );
      }
    }

    return [at, blocks] as const;
  });

  test('every generated document round-trips through Markdown', () => {
    const failed = cases
      .filter(([, blocks]) => !survives(blocks, throughMarkdown))
      .map(([at, blocks]) => `${at}: ${toMarkdown({ blocks: start(blocks) })}`);

    expect(failed.slice(0, 10)).toEqual([]);
  });

  // The finding's literal inputs, and the same spans with and without a raw
  // `![` on the line (a formula's TeX), which is what turns image mode on.
  test.each([
    [
      [
        { text: 'Hi!', link: 'https://a.test/p' },
        { text: 'next', link: 'https://a.test/q' },
        { text: ' and ' },
        m('a![b]'),
      ],
    ],
    [
      [
        { text: 'Done!', marks: ['bold'] },
        { text: 'docs', link: 'https://docs.test/x.png' },
      ],
    ],
    [
      [
        { text: 'Done!', marks: ['bold'] },
        { text: 'docs', link: 'https://docs.test/x.png' },
        { text: ' ' },
        m('a![b]'),
      ],
    ],
    [
      [
        { text: 'Done!', marks: ['italic'] },
        { text: 'docs', link: 'https://docs.test/' },
      ],
    ],
    [
      [
        { text: 'Done! ', marks: ['bold'] },
        { text: 'docs', link: 'https://docs.test/' },
      ],
    ],
    [
      [
        { text: 'Hi!', link: 'p' },
        { text: 'next', link: 'q' },
      ],
    ],
    [[{ text: 'Hi!', marks: ['strikethrough'] }, { text: 'next', link: 'q' }, m('[x]!')]],
  ] as const)('%j round-trips', (content) => {
    expect(survives([b({ content: content as unknown as TextRun[] })], throughMarkdown)).toBe(true);
  });

  test("foreign Markdown: a `!` that ends a span is no image's", () => {
    const [block] = blocksFromMarkdown(
      '**Done!**[docs](https://docs.test/x.png) ![a](https://a.test/a.png)',
    );

    expect(block!.content.slice(0, 2)).toEqual([
      { text: 'Done!', marks: ['bold'] },
      { text: 'docs', link: 'https://docs.test/x.png' },
    ]);
    // A `!` the source puts before the `[` is still an image's, after a span.
    expect(
      blocksFromMarkdown('**Done**![a](https://a.test/a.png) ok').map((block) => [
        block.type,
        block.src ?? '',
        richToPlainText(block.content),
      ]),
    ).toEqual([
      ['paragraph', '', 'Done'],
      ['image', 'https://a.test/a.png', ''],
      ['paragraph', '', 'ok'],
    ]);
  });
});
