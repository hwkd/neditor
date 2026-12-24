# Changelog

## Unreleased

### Fixed

- `setEditable` with a value that is no boolean does nothing. `undefined`
  threw part-way through the switch and left the blocks editable while the
  editor dropped what was typed in them.
- `selectBlocks` with no list, `setDocument(doc, null)` and
  `insertBlocks(blocks, null)` no longer throw, and `on` with no function
  registers nothing, as the README promises for a bad argument.
- A Word numbered list copied from its middle keeps its first number: items
  drawn 3 and 4 pasted as 1 and 2.
- Typing in a long code block with `highlightCode` set no longer slows down
  with the square of its length in Chromium (8,000 lines: 270 ms a key).
- **iPhone and iPad.** The first tap on a block places the caret. It drew the
  gutter's controls and nothing else, and the keyboard came up on the second.
- `---` typed on a phone makes a divider, where smart punctuation has turned
  the first two hyphens into a dash.
- YAML front matter pastes as one block and exports as it was. It became a
  divider and a heading.
- Relative links and pictures (`./post.md`, `img/a.png`) are links and pictures,
  and a title (`[a](url "title")`) no longer turns either into text.
- A linked image keeps its link, in the new `href` of an image block, which
  `setImage` sets.
- GitHub's alerts and Obsidian's callouts keep their type and their text.
- `\(…\)`, `\[…\]` and `$$…$$` inside a line paste as formulas.
- Subscript, superscript and highlighted text survive a paste, as marks.
- `Tab` in a code block indents the code. It nested the block, or moved focus
  to a button and lost what was typed next.
- A picture that cannot be loaded says so, where one with no alt text was blank.
- A mark turned off at the caret stays off for text composed with an input
  method or an accent key. One turned on inside a link, or a line break typed
  there, no longer cuts the link in two.

### Changed

- A callout whose icon is one GitHub or Obsidian has a type for is written as
  that type (`> [!TIP]`, its text on the next line), and blocks nested in a
  callout are written inside its quote. What earlier versions wrote still reads.
- A formula that holds a `$` (`\text{if $x$}`) is written `\(…\)`.
- In Markdown from an earlier version, a paragraph that is one short equation in
  brackets (`[x=1]`, `[ a = b ]`) now reads as a display equation. `[key=value]`
  stays text.
- A relative path is kept as a link or an image source by the readers,
  `normalizeDocument`, `richSetLink` and the validator, `example.com` included:
  pass `sanitizeUrl` anything a person typed. They dropped it.
- `Mark` has `subscript`, `superscript` and `highlight`, and `labels` a name for
  each and `imageBroken`. `--neditor-highlight-bg` colours a highlight.
- `⌘`/`Ctrl` + `\` takes every mark off the selection, or off what is typed next.
- `setImage` returns `false`, changing nothing, for a width on an image with
  no source, unless an upload on its way to it holds the width. It returned
  `true` and stored nothing.

## 0.4.0 (2026-12-18)

### Added

- **Code highlighting.** `highlightCode` is handed a code block's text and
  language and answers its tokens, which the editor paints with the CSS Custom
  Highlight API: the text is never rewritten. `setHighlightCode` takes one that
  loads later. Six theme tokens, `--neditor-code-comment` and the like, colour
  them in both themes.
- **A language picker** in each code block's corner. `codeLanguages` sets what
  it offers; `[]` brings the plain label back.
- **Heading ids.** `headingOutline` lists a document's headings with a unique
  slug for each, and `blocksToHtml(…, { headingIds: true })` writes them as ids,
  with `headingIdPrefix` for documents you do not trust. A link to `#a-heading`
  of the same document goes there in the editor instead of opening a tab.
- **Image upload.** `uploadImage` adds a file button to the image popover, and
  uploads image files pasted or dropped in.
- **Image width**, a percentage of the column: `width` on an image block, a
  list in its popover, and `setImage`. Markdown writes it as an `<img>` tag.

### Changed

- An `<img>` tag alone on a line of pasted Markdown is read as an image. It was
  text.
- A `validateDocument` error can have the code `width`. A server that stores
  documents needs this version before editors that can set one do.

## 0.3.1 (2026-12-11)

### Security

- `toMarkdown` no longer writes formula or display-equation TeX that a
  Markdown renderer without math support reads as HTML (`<img onerror>`,
  `<script>`): a `<` that could open a tag gets a space after it. It also
  checks link and image sources again on the way out, as `blocksToHtml` does.
- `toMarkdown` wrote link syntax in TeX as it stood, so a formula holding
  `[text](javascript:…)` was a link, `![](…)` a picture that loaded, and a
  display equation's line `[r]: …` a link definition, to a CommonMark reader
  without math support. A `]` followed by `(` or `:` gets a space after it.
- Control characters are cleaned from an inline formula's TeX like any other
  text. Kept, `<\u0001script>` in TeX passed the rule above.
- What a math renderer draws stays in its formula. With KaTeX's defaults a
  stored formula could paint an opaque box over the page around the editor
  (`\rule` inside `\rlap` and `\smash`); inline formulas, display equations
  and the popover's preview now clip what is drawn in them.
- The live picture's source and `blocksToHtml`'s image source are checked
  again where they are written, as a link's `href` is.
- A block id holding white space no longer splits an `aria-labelledby` or
  `aria-describedby` into several ids, one of which could name an element of
  the page.
- A paste is cancelled even when it carries no clipboard data, and the
  browser's own `insertLink` command is refused: both wrote markup the parser
  never saw.
- A pasted or dropped `<form>` holding a control named `parentElement` or
  `parentNode` froze the tab: a form answers a property read with its control
  of that name, and the reader's climbs to an ancestor never ended. Every
  engine; `blocksFromHtml` too. HTML that holds a form is now read with the
  `name`, `id` and `form` attributes taken off.
- Reading was quadratic in a long run of one character in six places, one to
  four seconds for 80 KB and four times that for each doubling: in HTML, a
  paragraph of spaces before its text, an `Apple-converted-space` after such
  a run, and two of Word's list styles followed by spaces; in Markdown, a
  paragraph holding a picture and a run of spaces, and a line opening with a
  run of backticks or tildes. Each is linear now.
- A paste into a code block of HTML stating an enormous `data-neditor-depth`
  froze the tab and then threw. `toMarkdown` clamps the depths it is handed.
- The character U+FDD6 in Markdown text no longer hides a picture in its
  block.
- `release.yml` is read-only by default, its actions are pinned to commit
  SHAs, and the main-ancestry check runs first. `pages.yml` and `e2e.yml` are
  pinned as well, no checkout keeps its token, and the tarball is built in a
  job with no credential: the publishing job runs none of the repository's
  code. A tag that is not `v<MAJOR>.<MINOR>.<PATCH>` is refused.
- `SECURITY.md` says how to report a vulnerability.

### Fixed

- Moving a numbered list's first item no longer renumbers the list from 1.
  Duplicating, deleting, retyping or outdenting next to a numbered list no
  longer leaves a number that a reload draws differently. A list numbered
  past 999,999,999 is no longer written where other readers merge it into the
  item above.
- A pasted picture's `width`/`height`, or a Word paragraph's `margin-left`,
  holding a long run of digits took time quadratic in its length (16,000
  digits: half a second; at 64,000 Firefox threw and lost the paste).
- Under a page `style-src` without `'unsafe-inline'`, Chromium lost pasted
  bold, italic, strikethrough and table alignment.
- `createEditor` threw under Trusted Types, and so did every paste. Pasted HTML
  is parsed through a policy named `neditor`.
- Copying (and `blocksToHtml(document, …)`) fetched every image it wrote, a
  collapsed toggle's hidden ones too.

### Performance

- Large documents: an edit, undo or redo, Tab, a block move or a host's
  `setDocument` redraws only the blocks it changed, where before it revisited
  every block (Enter at 10,000 blocks went from 28 to 16 ms of CPU in
  Chromium). A drag across blocks measures a logarithmic number of blocks per
  pointer move. Redrawing a block no longer sends its unchanged formulas back
  through `renderMath`.

### Changed

- What a renderer draws for an inline formula is put in a span of the
  editor's own inside the formula's element (`.neditor-math__drawn`, an
  inline-block), so it is one box in its line: it moves to the next line
  whole and wraps inside itself, where before it broke in place. A part that
  cannot break and is wider than its block is cut at the block's edge, as is
  what a formula draws more than 0.1em outside its own box.
- `dist` is minified, with no source comments: the CDN path is 96 KB gzipped,
  down from 292 KB. The declarations and their JSDoc are unchanged.

## 0.3.0 (2026-12-03)

### Added

- **A numbered list can start from any number.** A `numbered_list` item that
  begins a list may carry `start` (a whole number from 0 to the new
  `MAX_LIST_START`, 999,999,999); the list counts on from it. Markdown
  `5. five` / `6. six` and HTML `<ol start="5">` are read as a list from 5,
  where before they became paragraphs with the numbers as text, and
  `toMarkdown` and `blocksToHtml` write the start back (`5.`,
  `<ol start="5">`). As in CommonMark, only `1.` starts a list under a line of
  prose. A host that validates stored documents itself must accept the new
  field.
- **`validateDocument(value)`**, in every entry: checks an untrusted
  document and answers `{ ok: true, doc }` with the document normalized, or
  `{ ok: false, error: { code, path, message } }` for the first problem. It
  refuses wrong types, unknown fields, types and marks, bad ids, links and
  image sources the editor would drop, and values past the limits, which are
  exported beside it: `MAX_DEPTH` (new), `MAX_LIST_START`, `MAX_TABLE_ROWS`,
  `MAX_TABLE_COLUMNS`. It is never stricter than the editor: every document
  `normalizeDocument` returns passes.
- **A code block can name its language.** `language` on a `code` block (1 to
  `MAX_CODE_LANGUAGE_LENGTH`, 32, letters, digits and `_ + # . -`, tested by
  the new `isCodeLanguage`) is read from a Markdown fence's info string
  (` ```ts `) and from HTML (`<code class="language-ts">`, `lang-ts`,
  `data-language`, GitHub's `highlight-source-ts`), written back the same
  way, and shown in the block's corner in place of "code". The new
  `editor.setCodeLanguage(id, language | null)` sets it. Nothing is
  highlighted. A pasted fence that names a language used to lose it; now the
  block keeps it, so a host that validates stored documents itself must accept
  the new field, and `validateDocument` refuses a bad one with the new code
  `language`.
- **Table columns can be aligned.** A table may carry `align`, one entry per
  column (`'left'`, `'center'`, `'right'` or `null`), physical as in Markdown
  and HTML. The table toolbar has three buttons for the caret's column, and
  `editor.setTableAlign(id, column, align)` does it from code. Markdown reads
  and writes GFM's delimiter colons (`:---:`), where before they were dropped;
  HTML reads and writes each cell's `text-align` (and reads the `align`
  attribute). Column inserts and deletes move the alignment with the columns.
  New exports: `isTableAlign`, `tableAlignAfter` (for hosts that drive the
  grid operations themselves), and the types `TableAlign` and `TableAlignment`;
  four new announcements (`columnAlignedLeft`, `columnAlignedCenter`,
  `columnAlignedRight`, `columnAlignmentCleared`) and three button labels. A
  host that validates stored documents itself must accept the new field.
- **Headings of the fourth to sixth level**: block types `heading4`,
  `heading5` and `heading6`, drawn as `<h4>` to `<h6>`, typed as `#### `,
  `##### ` and `###### `, and read and written at their own level in Markdown
  and HTML, where they used to be read as `heading3`. They are not in the
  command menu. `BlockType` has three more members, so an exhaustive `switch`
  over it in a host's code no longer compiles until it handles them, and a
  host that validates stored documents itself must accept them.
- **`insertBlocks(blocks, { at })`** inserts blocks of the host's own as one
  undo step, landing as a paste of them would, through `normalizeDocument`
  and with fresh ids. It never deletes: without `at` it goes at the caret, at
  the end of a selected range, after a block selection, or at the end of the
  document. New types: `InsertPoint`, `InsertBlocksOptions`.
- **The `onFiles` option** is offered the files of a paste or a drop before the
  editor reads it, with the place it would have landed (`FilesContext`).
  Returning `true` takes them; with a hook set, a file drag is accepted
  anywhere over the editor.
- **The `onKeyDown` option** is offered every key pressed in the editor before
  the editor acts on it, with the block it was pressed in (`KeyContext`).
  Returning `true` takes the key. It runs inside the editor's own listener, so
  a host binding no longer depends on listener order.
- **`setRenderMath(renderer)`** replaces the `renderMath` the editor was
  created with and draws every formula on screen again: inline formulas,
  display equations (flagging TeX the new renderer refuses) and an open
  equation popover's preview. For a typesetter fetched after the editor
  mounts. The document, selection, history and `change` are untouched.
- **`@neditor/core/unstyled`**: the main entry's API without the stylesheet
  string, for a host that loads `@neditor/core/styles.css` itself. Its editor
  never injects, and `injectStyles: true` throws. `injectStyles: false` on the
  main entry stops the injection but still bundles the string; this entry
  leaves it out (about 4.5 KB gzipped).

### Changed output

- **Markdown lists are written tight.** `toMarkdown` puts list items that
  follow one another on consecutive lines (`- a` / `- b`), as most editors
  write them, where it used to put a blank line between every block. A blank
  line stays wherever another reader would otherwise run the item into the
  block before it: after a paragraph, quote or picture nested under an item,
  before an empty item, and before a numbered list that opens at a number
  other than 1. Stored lists change on their next save. This reader takes both
  forms the same; checked against CommonMark's and markdown-it's on 60,000
  random documents, the tight form never nests anything differently, and it
  now keeps an item nested in an empty one, which the blank line moved out.

### Changed

- **Smaller bundles.** The stylesheet string no longer carries its source
  comments: 45 KB became 25 KB (11.9 KB gzipped became 4.5 KB), in every
  bundle and in `dist/styles.css`. The rules are unchanged: compared parsed in
  Chromium, Firefox and WebKit, they are identical.

## 0.2.0 (2026-12-02)

Found by the end-to-end suite (`apps/e2e`, `docs/e2e-progress.md`) and its audits. Behaviour
that changes what you store or what other applications receive is listed first.

### Added

- **Math.** Inline formulas (a run carrying `math: '<TeX>'`, one atom of offset)
  and display equations (the `math` block type), typed as `$…$` and `$$`,
  picked from the slash menu, or opened with `Mod+Shift+E` /
  `openMathEditor()`. The document stores TeX only; drawing it is the host's,
  through the new `renderMath` option (KaTeX in the demo), and without one the
  TeX is shown as source. See the README's Math section for the serialization
  and its limits.

  New exports: `MATH_ATOM`, `isMathRun`, `richMath`, `richToSourceText`,
  `isLiteralType`, and the types `MathRenderer`, `MathRenderOptions` and
  `RenderOptions`; a new method, `openMathEditor()`; a **∑** button on the
  selection toolbar.

### Changed output

- **Stored Markdown: `$…$` now reads as a formula.** Earlier versions wrote
  `$` bare, so text saved by them that fits the inline rule -- `$x$`, or
  `a $b c$ d` -- loads as a formula and is saved that way. A price range
  (`$5-$10`) does not: a closing `$` followed by a digit closes nothing.
- **Markdown: a `$` in text is written `\$`**, because `$…$` is now a
  formula -- in `toMarkdown` and so in the `text/plain` of every block copy,
  which other applications receive. `\$` is read as a literal `$` (before,
  the backslash was kept). Inside a backtick code span `$` is still written
  bare. A digit right after a formula is written as a numeric reference
  (`$x$&#50;`).
- **HTML (`blocksToHtml`, and the `text/html` of a copy):** a formula is
  `<span data-neditor-math="TeX">$TeX$</span>`, an equation
  `<div data-neditor-math-block="TeX">$$TeX$$</div>`. Copying a text range
  that holds a formula now writes this too, instead of the browser's copy of
  what the renderer drew.
- **`--neditor-danger`** is `rgb(174 44 39)` in the light theme, darkened from
  `rgb(212 76 71)`, and `rgb(255 165 158)` in the dark one, lightened from
  `rgb(255 115 105)`, so error text clears 4.5:1 on white, on the code tint
  behind an equation, and on that tint inside a selected block.

- **Markdown (`toMarkdown`, and the `text/plain` of a block copy).**
  - Whitespace and newlines at the edge of a block's text are written as
    numeric character references (`&#32;`, `&#10;`); before, they were
    dropped. Stored Markdown and plain-text pastes now contain these wherever a
    block starts or ends with whitespace.
  - A formatted run whose text starts or ends with whitespace is written as
    HTML (`a<strong>bold </strong>b`, `<em>`, `<s>`, `<code>`, `<u>`), because
    `**`, `*` and `~~` cannot hold edge whitespace; before, the whitespace was
    moved outside and lost its formatting.
  - A code run that needs escaping or holds a line break is written as
    `<code>…</code>`: other readers showed the backslashes of `` `snake\_case` ``.
  - A formatted run or link containing a line break is written as one span,
    not one per line.
  - A line break in a heading or a table cell is written `<br>`, which every
    reader renders as a break; neither may span lines, and as `\` + newline
    it ended the heading (or split the table row) in every other reader. It is
    read back as a line break; the old spelling still reads.
  - A block nested under a numbered item is indented to the item's content
    column (three spaces under `1. `, four under `10. `), and a nested code
    block's body is indented as far as its fence. Other readers ended the list
    at the first line that fell short. Markdown from earlier versions reads at
    the same depths -- or at the one it was written at, where the old reader
    took a tab at the start of a nested block's text for more indentation. A
    nested code block from them is unindented only when every line that is
    not empty starts with the fence's own indentation, which is also how
    CommonMark reads it.
  - A formatted run is also written as HTML where CommonMark's flanking rule
    would leave `**` or `*` literal: against punctuation with a letter on the
    far side (`word<strong>(x)</strong>`), around a code span next to a letter,
    `~~` around `**` next to a letter, and where two runs' delimiters would
    touch between punctuation (or as `***a****b*`, which micromark misreads,
    or `*a****b*****c**`, which CommonMark's rule of three leaves literal).
  - A bare `http://` or `https://` URL is written as an autolink,
    `<https://a.test/x_y>`. GFM links a bare URL up to the next space and took
    in whatever this writer put against it: an escape's backslash
    (`https://a.test/\~x`), a line break's, the `&#32;` of a trailing space.
    GFM's trailing punctuation stays outside the autolink. A URL holding `*`, a
    backtick, a bracket or `~~` (or `~` in struck text, or a `$` when a
    formula or a code span holding `$` follows it in the block) keeps the escaped
    spelling, as does a `www.` URL, where a `_` between two letters or digits
    is written bare; GFM readers still link those with the backslashes in.
    CommonMark readers render the autolink as a link where they showed text.
  - A formatted run written as HTML that ends a block with a line break keeps
    the break (and anything after it) inside the tag as `&#10;`; the closing tag alone on a line ended
    a list item early in micromark.
  - In a heading, a trailing run of `#` is escaped (`# a \#`): other readers
    drop it as a closing sequence. In a list item or a quote, text that opens
    with a block marker is escaped (`- 1\. x`, `> \# x`, `- \---`): other
    readers started a nested list, a heading or a rule there.
  - Named entities in the text (`&amp;`, `&copy;`) are escaped, and so is a
    `!` straight before a link, which other readers took for an image.
  - Leading spaces after a soft break are written as `&#32;`, and a line after
    one that opens with `=` is escaped, so it is not a setext heading
    underline.
  - In a link or image destination, a backslash is doubled, a `|` is written
    `\|`, a backtick `` \` ``, a `](` as `\](`, and an `&` that begins a
    reference `\&`: the first was read back as an escape, the second ended a
    table cell, two of the third closed a code span and were dropped from the
    URL, the fourth made a link (or emphasis) out of part of the URL, and other
    readers decoded the fifth.
  - A block marker at the start of a line after a soft break is escaped
    (`\# not a heading`). So are `=` and `:-` there: under a line, `===` is a
    heading underline and `:---` a GFM table's delimiter row.
- **Markdown.** An image's caption is written after the image, following a hard
  break, instead of being dropped. A caption that opens with `=` or `:-` is
  escaped (under the image line, `===` made the image a heading elsewhere and
  `:---` a table header in GFM readers). A backtick
  or `<` in its alt text (or in a callout's icon) is escaped, so other readers cannot pair it with one in the
  caption, and so are `*`, `_`, `~` and `&`, which other readers took for
  emphasis or an entity (GFM read alt `*a*` as `a`); a line break there is written as a space: written raw it split
  the image line and the image came back as two paragraphs. An image with no source yet is written
  `![alt]()` instead of being lost.
- **Markdown reader.** Numeric character references are decoded at the edges
  of a block's text, where this writer puts them, and nowhere else. `<strong>`,
  `<em>`, `<s>` and `<code>` are read as marks, as `<u>` already was -- when
  typed, too. Inline formatting may span a soft line break, typed or pasted,
  as in CommonMark. Numeric references are also decoded at the start of a line
  after a soft break, where the writer now puts them.
- **Clipboard HTML.** An image with no source is written as
  `<figure data-neditor-image>` instead of a broken `<img src="">`.
- **Touch.** A finger dragged across blocks no longer selects them (the browser
  scrolls); long press is the touch way into block selection.
- **Stored depths (`normalizeDocument`).** A depth past the 32-level limit is
  no longer cut to 32 before the tree is read, so `[0, 35, 40]` loads as
  `[0, 1, 2]` -- a collapsed toggle stored that deep keeps what it hides --
  where it loaded as `[0, 1, 1]`, and showed its child. Documents the editor
  wrote load unchanged.
- **`normalizeDepths`**, called directly, reads a depth that is not a positive
  number as the root, as `normalizeDocument` already did: a `NaN` depth made
  every block after it nest one level further, `-2` then `-1` came back a
  parent and its child, and numeric strings were compared as text.
- **Clipboard: a block copy keeps its nesting** when a later block is shallower
  than the first (`sliceDocument`, so the `text/html` and `text/plain` of a
  block copy): copying `A(2) B(3) C(1) D(2)` wrote D beside C instead of
  under it.
- **A callout's icon is one grapheme, on every way in.** `normalizeDocument`
  (so `setDocument` and `createEditor({ doc })`), pasted HTML and pasted
  Markdown keep the first grapheme of the icon's first line, taken after any
  leading whitespace and invisible characters (a direction mark, a word joiner,
  a byte-order mark) and without control characters, as `setCalloutIcon` did; the default icon where nothing is left (a combining mark with no letter under it and half a surrogate pair are nothing).
  A stored or pasted multi-character icon is now its first character: GitHub's
  `> [!NOTE]` pastes as a callout with the icon `N`. Before, only
  `setCalloutIcon` cut it.
- **A long link label beside a long URL is written whole.** A link whose URL
  leaves under 500 characters of label per piece (a URL of roughly 1,450 to
  1,500 characters or more, depending on the label's formatting) and whose label is too long for one piece is written once and
  comes back as text; before, it was written once per word or per few
  characters, up to megabytes of Markdown and a `RangeError` on very long
  labels. A long spaced run dense with escapes is written in a few pieces, not
  one per word.
- **Tables are at most 1,000 rows by 64 columns** (`MAX_TABLE_ROWS`,
  `MAX_TABLE_COLUMNS`, exported from every entry). `normalizeDocument` cuts a
  stored table to them, drops a table's `content` (its text is in `rows`) and
  reads a cell stored as a string as its text. A pasted table of more than
  1,000 rows, Markdown or HTML, becomes consecutive table blocks of at most
  1,000 rows each, with no row lost and no header repeated; columns past 64 are
  dropped.
- **Markdown reader:** `####` to `######` are read as a third-level heading, as
  `<h4>` to `<h6>` are from HTML (typing still converts only `# `, `## ` and
  `### `), and an ATX closing sequence is dropped: `## Title ##` is the
  heading "Title"; `Title#` and `Title \#` keep their hashes.

### Changed types

- `BlockType` has a new member, `'math'`: an exhaustive `switch` over block
  types needs a case for it.
- `NEditorLabels` has new required keys (`inlineMath`, `mathTex`,
  `mathPlaceholder`, `mathError`, `mathBlockLabel`), and `slashCommands` and
  `placeholders` gain a `math` entry. A partial object passed as `labels` is
  filled in by `resolveLabels`, so only a complete `NEditorLabels` written out
  by hand needs them.
- `TextRun` has a new optional field, `math`. `renderRichText` and
  `richToMarkdown` take a new, optional, last argument.

### Changed behaviour

- **A second editor on one element throws.** `new NEditor(element)` on an element another live editor is mounted on now throws `An editor is already mounted on this element: destroy it first.`; before, both drew into the same root.
- **Exported operations hold to what their types allow.** `richSetLink` with an `href` that the rule for a destination read out of content refuses (`example.com`, `javascript:…`, `''`) changes nothing, where it cleared the link already on the range; pass `sanitizeUrl`'s answer for typed input, as `editor.setLink` does. `tableDeleteRow` and `tableDeleteColumn` with an index that names nothing change nothing, where one emptied a one-row table. `tableInsertRow` and `tableInsertColumn` at the cap, and `createTableRows` past it, stay within it. An offset that is `NaN` or missing is read as 0 in every `rich*` operation, a fractional one is truncated, and `richSetMark`, `richToggleMark` and `richSetLink` over an empty or reversed range change nothing. `createBlock(type, content)` builds the block as its type holds it: no content for a divider or a table, plain text for `code` and `math`, `\r\n` as `\n`, control characters dropped.
- **The first character typed after a line break is written by the editor**, not the browser (`Shift`+`Enter`, or `Enter` in a table cell or a code block). It has the formatting the caret had before the break in every browser. A page listening on the editor's root sees that character's `beforeinput` cancelled and no `input` event for it; `change` fires as before, and a composition is never taken over.
- **Code blocks are literal, like equations.** The selection toolbar is not
  offered in one, `toggleMark` and `openLinkEditor` do nothing there and
  `setLink` returns `false`: marks and links in a code block were dropped
  when the document was saved.
- **A pasted code block or equation stands as a block of its own.** Pasted
  into a paragraph, its text was merged into the paragraph's.
- **Pasted at the very start of a block with text, several blocks -- or one
  that cannot merge, a table, an image, a divider, a code block or an
  equation -- go in front of it** and leave it itself: its type, id, check,
  icon and children. A last pasted block of prose at the paste's top level
  joins its text to the start of the block. The block was split at the caret
  instead and its text rebuilt as a new block: a heading lost its level, a
  checked to-do its check, both their ids, and a toggle or callout its
  children, which passed to another block. The same holds for an empty block
  with blocks nested under it, a list item or a to-do with sub-items, and for
  a table or another block that cannot merge pasted into an empty toggle or
  callout at the deepest level. Otherwise an empty toggle or callout takes
  the paste, as typed there: its first line of prose becomes the block's text
  and the rest, a table too, nests under it -- or, at the deepest level,
  follows it, as Enter there does.
- **Pasted blocks keep their own shape, from the depth of the block they land
  in** -- at the caret, at the start of a block, into an empty one or over
  selected blocks -- and lines pasted into a toggle's or a callout's own text
  become its children, as Enter makes them, opening a collapsed one. A paste
  that started nested (`<ul><ul><li>`, a drag begun in a sub-item) went in as
  a child of the block before it, inside a collapsed toggle there where
  nobody saw it, and one pasted mid-text into a collapsed toggle hid the
  reader's own text after the caret. A collapsed toggle a paste brings (a
  closed `<details>`) opens when the reader's own blocks, or the text after
  the caret, would otherwise end up hidden under it.
- **A block a paste replaces keeps none of its old type's fields**, and
  neither a block with children under it nor a toggle or callout is ever
  replaced, even with no text: pasted into an empty to-do that has sub-items,
  a table goes in front of it, and into an empty toggle, under it. A table
  that replaced an empty to-do kept `checked`, and one that replaced an empty
  toggle kept `collapsed` and took its children. A replaced block keeps its id
  and depth.

- **`Cmd`/`Ctrl`+`Shift`+arrow steps over a block together with what is nested
  under it** (`moveVisibleBlocks`), when that block is at the selection's depth
  or deeper: the moved block landed between it and its children, which then
  belonged to the moved block. A selection spanning depths is measured from its
  shallowest block, and going up it goes back to the first block at that depth
  or above. Moving past a shallower block is still one step, which is how a
  block leaves a list. A block whose parent sat in a gap of the selection stays
  with that parent, and the end of the selection that moves is brought into
  view.
- **A duplicate goes after the original's children** (`duplicateBlocks`, and
  `Cmd`/`Ctrl`+`D`), which stay the original's: it went between the block and
  its children, which went to the copy. Copies keep their own nesting from the
  selection's shallowest depth, so a list item duplicated with the heading or
  toggle after it is no longer given to that block.
- **`Tab` over a block selection indents every selected block that can**: when
  the first could not move, nothing did; now the rest go under it.
  `indentBlocks` clamps each block against the one above it as already moved,
  hands back a block it cannot move as the same object, with its children where
  they were (the first item of a nested list came back level with its child),
  and leaves a selected block put when it, or a block nested under it through
  selected blocks, would pass the 32-level limit. A collapsed toggle's hidden
  children count as selected with it, so a selected parent no longer indents
  away from such a toggle just under the limit.
- **The gutter's `+` and handle are centred on the first line of the block's
  text.** Pinned to the top of the block, they sat 8.5px above the middle of a
  heading 1's line, 13px above a callout's and 9px above a table's first row.
  The two icons are drawn at one size (16px); the handle looked a size smaller
  than the `+`.

### Fixed

Places where the README stated a contract and the code did something else:

- **Undo after typing over a selection.** Typing a word, selecting it (or
  everything, with `⌘`/`Ctrl`+`A`) and typing over it within the 600 ms pause
  folded the replacement into the typing run before it: one undo emptied the
  block, and the replaced text was in neither stack. Typing over a range now
  starts a new step; the letters typed after it still fold into it.
- **A typed formula may end in `\$`.** `$5\$$` stayed text when typed, though
  it was a formula pasted and is what `toMarkdown` writes. The closing and
  opening `$` no longer take an escaped dollar beside them for half of a `$$`.
- **Selected text turned into a formula keeps a line break as a space.** The
  equation popover's field dropped the break, so `\alpha`, a break and `b`
  became `\alphab`.
- **The equation popover closes when focus moves outside it**, as the link,
  image and icon popovers do. `Tab` out of it left it open, holding the range
  it was opened for.
- **A Shift press beside the text of another block starts no drag.** Dragged on,
  it selected blocks from the pressed block and dropped the reader's range. A
  Shift press beside the reader's own block is now followed by a text drag, as
  a Shift+click on a link is: out to the next block and back selected the
  block whole.
- **A script's `click()` no longer spends a Shift press**, so the pointer's own
  click after it does not open the link editor over the range the press
  extended.
- **`⌘`/`Ctrl`+click on a handle: the block taken out is no longer the
  anchor.** `Shift`+`↓` after taking `b` out of a, b, c selected `b` alone.
- **A read-only selection drawn backward anchors on a block it holds.** After
  an unlock, `Shift`+arrow grew the selection from the block the release had
  left out.
- **`setBlockType(id, 'divider')` on a block with no text selects the
  divider.** It left the block selection it was called over standing, or, with
  the caret in the block, no caret and no selection.
- **`richSetLink` with an `href` that is not a string changes nothing.**
  `undefined` (the argument left out) cleared the link; only `null` does.
- **A label override for the paragraph command that sets no `label`** keeps
  the name "Paragraph" in announcements. A new `description` alone made a
  selected paragraph announce as "Text selected".
- **A selection announcement is cut between characters.** Its 60-character
  limit could leave half an emoji in the live region.

- Pasted or loaded Markdown no longer reads a `!` that ends bold, italic, strikethrough or a link label as an image's `!`: `**Done!**[docs](…)` and the editor's own `[Hi!](https://a.test/p)[next](https://a.test/q)` beside a formula holding `![` kept their `!` and their link.
- `Delete` in an empty paragraph removes it, so the next block keeps its type (a code block or heading was turned into a paragraph).
- `getSelectionState().marks` at a run's edge is the same in every engine.
- `clearHistory()` on an empty history and a repeated `selectBlocks()` no longer emit events.
- Popovers are re-placed when the visual viewport changes (a phone's on-screen keyboard).
- A drop on an image's picture or on a divider inserts the payload after that block; before, the browser never delivered it.
- Image apply and remove ask the same read-only question as every other edit.
- Pasted relative links and images (`README.md`, `logo.png`) no longer link to a host of that name, and a stored document's relative link is no longer promoted to one either; inline Markdown images and badges paste as images; an ordered list whose first item the model would not draw with the number it was written with (`5. five` in Markdown, `<ol start="5">` or `1986. A great year` in HTML or Markdown) pastes as paragraphs that keep their numbers as text, since the model numbers a list from 1, rather than as a list renumbered from 1; setext headings and `~~~` fences are read.
- Host theme-token overrides (`.neditor { --neditor-* }`) now apply in dark mode too (`theme: 'auto'` on a dark OS, or `theme: 'dark'`).
- A `labels.slashCommands` entry that gives only some fields keeps the defaults for the rest; one giving only `label` crashed the slash menu's filter.
- Scrolling or resizing no longer closes the equation popover while you type in it, and clicking a formula, Escape and Apply no longer scroll the page.
- Shift+click on a formula extends the selection instead of opening the equation popover.
- A word deletion (Alt/Ctrl+Backspace or Delete) beside a formula takes the formula alone in Firefox too.
- `Mod+K` with the caret inside a link edits that link.
- Typing over a block selection with an IME, a dead key, or an Option/AltGr character now replaces the selection.
- `/` in a display equation is text; it no longer opens the slash menu. `↓` at the end of a document ending in an equation opens a paragraph.
- Moving blocks, by drag or by `Mod+Shift+↑/↓`, no longer changes the parent of a block that was not moved and whose parent was not moved either: dropped among a parent's children, the moved blocks join them at their depth (before, the children after the drop were taken from their parent, and a selection with gaps could do the same to a later sibling).
- Shift+Enter and Shift+Tab with the slash menu open no longer apply the highlighted command.
- Read-only tables wider than the view are keyboard-reachable named regions (new label `tableScrollRegion`); read-only to-do checkboxes carry `aria-readonly`.
- Touch targets are at least 24×24 CSS pixels under a coarse pointer.
- The icon picker's field comes first in the tab order, and the arrow keys move in its grid.
- The table toolbar wraps on narrow screens.
- The slash menu no longer covers the line its `/` was typed on in a short window (200% zoom, a phone with the keyboard up): it goes on the roomier side of the caret, cut to the room there with its list scrolling, and never leaves the viewport; with under 72px on both sides it goes over the line, cut to the viewport.
- Popover field placeholders (link, image URL, alt text, icon, equation) use `--neditor-placeholder` instead of the browser's default grey, which was 2.35:1 in WebKit and 3.11:1 in Firefox on the light popover and 3.33:1 in Chromium on the dark one.
- A read-only to-do's checkbox is a tab stop (`tabindex="0"`), as the README said; in an editable view it stays `-1`.
- Format-toolbar tooltips write shortcuts in the platform's convention: `Strikethrough (⇧⌘X)` and `Inline equation (⇧⌘E)` on Apple platforms (they read `⌘ShiftX`), `Ctrl+Shift+X` elsewhere.
- A marked run of any length with no space or line break round-trips through Markdown: past about 2,000 characters it is written as adjacent pieces, each one that ends at a cut in HTML tags (`<strong>…</strong><strong>…</strong>**…**`), where its mark was lost.
- A character typed straight after an input rule fired -- the `***` of typed `***bold italic***`, a code or formula span typed inside emphasis, `Mod+B` then `/` -- now runs the input rules, so it matches the same text pasted.
- `Backspace` over a reader's block selection in a read-only view, aimed at the editor, is cancelled, so WebKit does not go back in history.
- Letters typed straight after `Shift`+`Enter` (or `Enter` in a table cell) directly before an inline formula land after the break, except in Chromium inside a shadow root (a caret brought back there later still types in front of it in Chromium and Safari: see the README's Math limit).
- With a math renderer, deleting the only text between a line start and an inline formula no longer leaves a line break in the document (Chromium, Safari).
- Typing over a selection, with formatting armed, or an inline rule such as `**bold**`, in a block taller than the window no longer scrolls the page.
- `Delete` at the end of a line before an inline formula deletes the line break alone; it took the formula too.
- `Backspace` after text typed behind a formula that ends a block deletes that text on the first press.
- A line break typed over a selected line break is no edit: no `change`, no undo step.
- Formatting armed at the caret (`Cmd`/`Ctrl`+`B` with nothing selected, or carried over a line break) is not written into a block that has since become a code block or an equation, and ends when the editor is made read-only (after an unlock the next letter was bold in Chromium and Firefox and plain in Safari).
- Formatting continues across `Shift`+`Enter` in every browser (the letter after the break has the marks the caret had before it), and marks that were only armed never leave a formatted line break behind.
- Firefox: `Delete` at a line start in front of formatted text deletes the character (it did nothing); and no `change` event fires for an input that changed nothing.
- Redo after a formula is taken back by a digit (`x $a$5`) restores the caret after the digit.
- `setCalloutIcon` no longer stores a control character, and leaves the icon alone (recording nothing) when nothing is left of its argument.
- `destroy()` removes an empty `style` attribute the mount did not come with (Firefox leaves one after find-as-you-type on the focused root).
- `←`/`→` and `Shift`+arrows step over an inline formula one offset at a time; `Delete` before a formula that starts a block deletes only it (Firefox); a click just left of a leading formula types in the text (Firefox, and Chromium with KaTeX); `→`, `Shift`+`↓` and `↓` leave a block or cell that holds a formula.
- An empty code block or toggle at the edge of a cut or copy is no longer lost on paste; the writer marks a `<pre>` and a `<details>` `white-space: pre-wrap` as it does every other block.
- Pasted tables with merged cells keep values in their columns: a span wider than the table adds no columns, and a `rowspan` ends with its row group. One of more than 1,000 rows keeps every row, as further tables.
- Google Docs checklists (`<li role="checkbox">`) paste as to-dos, their checkbox picture is never loaded, and a strike-through over a checked item's whole text is dropped.
- A browser's own copy of the rendered editor (a page range across it, select-all in a read-only view) pastes as the blocks it drew, a display equation once and a callout with its icon.
- A page range copied in WebKit on Linux, which ends its copy with two line-break markers, no longer pastes the emptied block it ended at.
- A pasted block, list item, cell, title, caption or container holding only a no-break space (Word's blank line, its empty cell, webmail's `<div>&nbsp;</div>`) is empty.

- **Security** -- HTML paste and drop (also on earlier versions): an event
  handler on pasted or dropped markup could run, in every engine, and so could
  one in HTML a host passed to `blocksFromHtml` -- an image's, picture's or
  media element's `onload`, `onerror` or `onloadstart`, a `<details open>`'s
  `ontoggle`, and others. The markup is parsed in an inert template, but the
  reader copies what it reads into wrappers of its own -- a run cut at its
  pictures, an inline wrapper's or a container's formatting pushed into the
  blocks it holds (`<b><p>x</p><img src=… onerror></b>`) -- and it made those
  wrappers in the live document, which adopted the copies: their images and
  media were fetched at paste time, and their handlers ran whether the load
  succeeded or failed. Past that template, everything the reader builds is
  now made in a document with no browsing context, where nothing loads.
  Nothing pasted reached the document model either way.
- A link longer than the inline rules reach (about 2,000 characters, as a
  signed or tracking URL can be) came back from `toMarkdown` as its Markdown
  text, and with characters missing from its URL: `_x_` in it read as
  italic. The writer now escapes `*`, `_`, `~` and `$` in such a destination,
  so the text survives; the link itself still cannot (HTML keeps it). A link
  whose URL leaves (about) no room for any label is also no longer split at
  its label's spaces, which wrote its URL once a word and came back as all of
  those spellings; with a little room, a long label still can be (see the
  README's Inline Markdown limits).
- Applying TeX the renderer refused, from the equation popover, said
  nothing to a screen reader: the popover closed with the error only ever
  named as the field's description. A live region now announces it.
- A formula whose TeX held a `](` or an autolink opener (`$[0,1](x$)`, an
  interval in parentheses; `$a<http://b$`) closed nothing, typed or pasted,
  so the writer's own Markdown came back as text. Only a link whose `[`, or
  an autolink whose `<`, came before the formula's `$` holds it now.
- Pasted Markdown with a link whose label is a formula alone
  (`[$x$](https://a.test/)`) lost its brackets and URL, keeping only the
  formula. It is now left as written, the formula inside it.
- A paste that changed nothing -- `## `, `- ` or `> ` as plain text, each an
  empty block, pasted mid-paragraph -- still recorded an undo step and fired
  `change`.
- A `Tab` that cannot indent, pressed with blocks selected, left the block
  selected behind a visible caret, so the next key replaced the block.
- Dragging, by its handle, the block holding the caret left that caret live, so
  the next key replaced the moved block.
- A mouse click on a slash-menu command did nothing in Chromium and WebKit.
- Copy, cut and paste over a block selection did nothing in Firefox.
- In a shadow root, WebKit could not read or place the caret: Enter split at the
  start, formatting did nothing, the toolbar never showed.
- F10 from a table cell could not reach the table toolbar in WebKit.
- A link whose URL contains `_x_` or `*x*` lost those characters through
  Markdown and while typing it.
- A paragraph whose text started with `1.` and a line break came back from
  Markdown as a numbered list.
- Cmd/Ctrl+Shift+↑ put the caret at the start of the block; on a table, either
  direction sent it to the first cell.
- Keyboard or screen-reader focus moved into a block while blocks were selected
  left the blocks selected behind a visible caret, so the next key replaced
  them.
- The slash menu stayed open after arrowing back over the `/`, and its combobox
  had no accessible name. With the popovers in another tree (`portalContainer`
  outside the editor's shadow root), its `aria-controls` and
  `aria-activedescendant` pointed at nothing; they use element references
  there. Element references only cross into an ancestor tree -- an editor in a
  shadow root with its menu on the page -- so a light-DOM editor whose
  `portalContainer` is a shadow root, or one in another document, still has no
  programmatic relation to its menu.
- A text selection could be left inside a block while blocks were selected
  (WebKit drags), and a touch swipe that became a scroll could leave blocks
  selected.
- Typing a delimiter pair around text that already carried that mark
  (`**__a__**`) took the mark off again, where pasting the same characters
  kept it: inline rules set a mark rather than toggling it.
- A long formatted run of lines with no spaces (a list of paths) was written as
  one span too long for the reader to close, and came back as raw markup; it is
  split at a line break.
- Parsing a long soft-broken paragraph took time quadratic in its length, and
  so did writing a long run of spaces inside a block.
- Typing or pasting a bare URL with `_x_` in it (`https://a.test/_y_`)
  italicised the `y` and deleted the underscores. A `_` span that opens inside
  a bare URL (`http://` or `https://` anywhere in a word, or `www.` at its
  start or after `*`, `_`, `~`, `(`, `[`, `]` or, in pasted Markdown, any
  backslash-escaped character; up to the next whitespace) is no
  longer one, wherever it closes; a span that
  opens before the URL (`_see https://a.test_`) still is. The test is broader
  than GFM's autolink rule on purpose, so `http://_a_` and a link label that
  is a URL (`[https://a.test/__init__](…)`) keep their underscores where other
  readers emphasise.
- A pasted link whose destination held a backslash escape
  (`[wiki](https://en.wikipedia.org/wiki/Foo_\(bar\))`) linked to a URL with a
  NUL where the escaped character was, and an image's destination kept the
  backslash. The escape is now resolved in both, and a destination with an
  escape in its host (`[x](https://exa\_mple.test/)`), which was not read as
  a link at all, now is.
- A link in a table cell whose URL holds a `|` split the cell in two and lost
  the link.
- An image whose `data:` source was line-wrapped base64 came back from Markdown
  as a paragraph of text. `sanitizeImageUrl` now returns such a source
  unwrapped.
- A link written in the `<…>` form whose URL holds a `)` and no `https:`
  (`mailto:team@example.com?subject=Feedback%20(v2)`) was read back, and typed,
  as a link to `https://%3Cmailto:…`. A link or image destination that opens
  with `<` is only ever the angle form, and a closed one whose URL is refused
  is not a link; a `[…](` inside it that runs past its `>` is no link either
  (within the inline rules' reach of about 2,000 characters). A link written
  whole inside its URL is still read as one (see the README's nested-link
  limit).
- A carriage return in a block's text, a table cell or a caption (pasted HTML
  can carry one as `&#13;`) was written raw. Every reader takes it for a line
  break, so the block came back split, and a table came back as paragraphs. It
  is written as the line break it is read as -- in a code block too, where one
  ending the text used to take the last line break with it.
- Markdown reader: `<https://…>` (an autolink) is read, and typed, as the
  plain URL it holds, where it stayed text with its brackets. No span closes
  inside one but a code span that opened before it, and neither it nor an HTML
  tag (`<em>`, `<strong>`, `<s>`, `<code>`, `<u>`) closes inside a code span
  (of any number of backticks) left open before it, so `` `<em>hi</em>` `` is
  code again; `<<https://…>>` is left as it is written. A plain link or image destination may hold balanced
  parentheses, so a pasted `[wiki](https://en.wikipedia.org/wiki/Foo_(bar))`
  links to the whole URL instead of ending at the first `)`.
- A quote whose text opens with a link labelled `!…` was read back as a
  callout.
- A long line with no finished span (160 KB of `a) `: 1.3 s) was quadratic to
  parse.
- HTML clipboard: a to-do whose text started with whitespace, or was only a
  line break, lost it; an empty list item with a list nested under it was
  dropped; and a list item holding only whitespace came back empty.
- HTML clipboard, from other applications (also on earlier versions): an
  image, table, code block, quote, heading or rule inside a list item was
  dropped or flattened into the item's text, and a paragraph after a nested
  list moved above it. An image counts as a block on its own, inside a link
  (GitHub's markup) or inside a paragraph (a loose list); one anywhere in the
  item's text -- beside words, in a wrapper, beside a task's checkbox -- is
  handed on as a child image rather than dropped with the text it sat in,
  among the item's blocks where the browser draws it (the text itself is
  read ahead of them; on `main`, one after a nested list went above it). An
  item whose blocks come before any text of its own takes its first paragraph
  that holds text as its text, so it keeps its place and number. They are now the item's children, in order; the item
  itself, its to-do box and its number stay, and bare text after one of them
  stays the item's text, on a line of its own rather than joined to the word
  before it. A list nested directly inside a list (Google Docs, and a browser's
  own indent command) was dropped with everything under it; it is a level
  deeper. A table's `<caption>`, which was dropped, is a paragraph above the
  table, and a checkbox to-do (GitHub's task lists) no longer keeps the space
  after the box. A space between two inline elements outside a paragraph
  (`<b>bold</b> <i>it</i>`, links side by side in a `<div>`) was dropped and
  joined the words. Whitespace there is now collapsed as a browser lays it
  out (`white-space: normal`): one space for each run of spaces and line
  breaks, none at the start or end of a line, across element edges; a
  no-break space is kept, and so is whitespace an inline style preserves
  (`white-space: pre`, `pre-wrap`, `break-spaces`, or `pre-line`'s line
  breaks), which is how Google Docs, VS Code and a browser's copy of a
  `pre-wrap` region mark theirs. The edges of an inline paste are the middle
  of a line, so a space there stays -- Firefox copies a selected trailing
  space as a bare one -- while layout around the fragment does not. Inside a
  paragraph whitespace is kept as it stands, which is how this editor's own
  clipboard writes a line break between two runs. Each `<br>` alone on a line
  after a block is a blank line, including after a line break a style
  preserved. A lone `<br>` between two top-level blocks is a blank paragraph,
  as a browser draws it -- VS Code writes empty lines that way, and Google
  Docs puts one between a paragraph and a following list or table, so a
  Google Docs paste now shows those blank lines; a `<br>` that ends an inline
  line -- after a wrapper holding blocks -- is not one. A paste's edges are its
  first and last text, loose or inside its first or last block, so Firefox's
  selected edge space there is kept too -- unless a block (a divider, an empty
  paragraph) comes before that first text or after that last, or the text is
  inside a wrapper whose formatting is pushed into the blocks it holds.
- HTML clipboard (also on earlier versions): list items a wrapper holds inside
  a list (`<ul><a href><li>…</li></a></ul>`, as framework-built pages render)
  were dropped, the whole list with them when every item was wrapped; they are
  items now, carrying the wrapper's link, and loose text or paragraphs directly
  in a list are read as blocks. An inline image followed by a `<br>`, as in an
  email's image line, no longer adds a blank paragraph after the image. Text in
  an element a browser lays out as a block but this reader had no name for --
  `<center>` (HTML email centres its lines with it), `<address>`, `<aside>`,
  `<form>` -- no longer runs into the text beside it. Text in a link or a
  bold, italic or similar wrapper that also holds an image (an icon in a
  link) keeps its link and formatting; it was read bare. So
  does one that also holds a block this reader has no name for, such as
  `<center>` in an email signature, and that block still keeps its lines. An image in a
  heading, a quote or a table cell -- a README's logo, a quoted screenshot, an
  email's banner -- is handed on as an image block after it rather than
  dropped -- in a quote, among its lists where it stands --
  and an image the reader cannot use (Outlook's
  `cid:`, Word's `file:`) no longer splits the sentence around it in two. A
  heading or table holding nothing but an image is that image. A `<figure>`
  is read as an image only when, its own caption aside, it holds one image and
  no text; any other -- a WordPress table block, a gallery, a bookmark card --
  is read block by block, where everything but its first image was lost (also
  on earlier versions). An image in a figure's or a table's caption -- a Wikipedia
  thumbnail's flag icon -- is handed on after it rather than dropped. A
  caption written before the picture no longer lends the figure its own
  image, which lost the picture and doubled the caption's; a second
  `<figcaption>` is content rather than dropped.
  An `<img>` with no usable `src` is read from its own `srcset` or its
  `<picture>`'s `<source>`s, largest candidate first, so a Medium article's
  pictures -- every one written without a `src` -- are no longer dropped on
  paste. A relative `srcset` candidate is passed over: a
  browser resolves `src` when it copies but not `srcset`, and the reader
  has no base URL to resolve one against.
- HTML clipboard (also on earlier versions): an inline `display` is read.
  Chromium writes it when it copies and drops the whitespace it does not
  draw, so a Shiki code block (nextjs.org, shadcn) read as one line, a flex
  row's links ran together (`HomeBrowse`), and Tailwind's code lines and
  Mintlify's paragraphs (`display: block` spans) joined. Each element item
  of a flex or grid container is now a line of its own, as both browsers'
  `innerText` read it -- including in an `inline-flex` container, whose
  items break the sentence it stays in (a component that splits one word
  across items, as GitLab's file-name truncation does, reads split) -- and
  a span declared a block is one, except inside an inline-block or
  inline-table, where it stays in the line (MathJax 2 draws every glyph as
  one, KaTeX every superscript) and only two stacked one on the other,
  each drawing text, are words apart (a fraction's parts); two table cells
  side by side are too (MediaWiki's contents: `10 Algebraic Proof`, joined
  on earlier versions); a link or other formatting around a
  container reaches each item. Inside a code block a `<div>` per line and a
  `<br>` now start lines too (a trailing `<br>` is the line's filler), an
  element declared inline stays in its line (Stripe's linked parameters), a
  newline beside a block is the blank line Chromium draws, and the newline
  that ends the last line draws none.
- HTML clipboard (also on earlier versions): a table nested in a table cell
  is read as that cell's text instead of being dropped with it, so an HTML
  email laid out in nested tables keeps its content; a list inside a wrapper
  in a list item is read as the item's text instead of being dropped; a line
  break followed only by a no-break space is kept.
- HTML clipboard (also on earlier versions): text split around a picture is
  read as it is without the picture -- in one pass, the picture marked where
  it stands -- so a styled element the reader takes as formatting
  (`<aside>`, `<center>`, `<address>`, a `<figcaption>`) keeps its bold,
  italic or link, a block inside it keeps its lines (`before<center>q<img>z
  </center>after` reads `before`/`q`, the picture, `z`/`after`, as the same
  text reads without it), and cells, rows, flex items, parts stacked in an
  inline box and comments between them stay as they are. It was read bare
  as soon as a picture was there, losing the marks, and on `main` its cells
  and flex items ran together.
- HTML clipboard (also on earlier versions): the bold, italic, underline or
  strikethrough a styled `<header>`, `<footer>`, `<nav>`, `<main>` or `<dl>`
  states now applies to what it holds. It was read plain unless the
  container also held both an image and a block. It applies weakly: an
  element inside that turns it off -- a paragraph, item, cell or
  span with `font-weight: 400`, as Chromium writes a Tailwind header's
  tagline -- wins, and so does a tag inside; a `text-decoration: none` below
  takes a decoration off, as it does everywhere in this reader. A chain of
  these nested a thousand deep reads in linear time; it was quadratic, and
  ran the heap out.
- HTML clipboard (also on earlier versions): a style the reader cannot
  resolve -- `inherit`, `unset`, `revert`, a `var()` with no fallback -- inside
  a mark keeps the mark (`<b><span style="font-weight: inherit">` is bold, as
  the browser draws it), `revert` on a mark's own tag keeps the tag's mark
  (the user agent's value: `<b style="font-weight: revert">` is bold), and
  `font-style: oblique <angle>` is italic. A weight or style written as a
  custom property is read as its fallback, which is what a browser draws for
  one the paste does not define: GitHub's `<strong>`
  (`font-weight: var(--base-text-weight-semibold, 600)`) reads bold. A
  decoration is read from its line keywords alone: a custom property named
  after one (`line-through var(--underline-color)`) no longer reads as an
  underline, and a keyword written in capitals counts in a DOM that keeps
  them.
