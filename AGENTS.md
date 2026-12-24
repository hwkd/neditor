<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->

# neditor

A monorepo for a block-based rich-text editor, packaged as a reusable, framework-free library.

- `packages/neditor` — `@neditor/core`. Vanilla TypeScript, compiled to vanilla JS. **Never add a framework dependency here**, and keep `dependencies` empty: the package must stay drop-in for any web app.
- `apps/web` — Astro 7 site that consumes the package and serves as the dev harness.
- `apps/e2e` — the Playwright suite (Chromium, Firefox, WebKit) and its fixture pages. `docs/e2e-test-plan.md` describes it.

## How to read this file

Rules are grouped by area. Each bullet states a rule, then the detail it needs, then _Why_: the defect that established it, with its audit id (`R14-RV4B-1`) where it has one. _Tried_ records an approach that was built and taken out; do not retry it without new evidence.

**Scope.** The supported page setups are the README's (Browser support → Page setups). A defect outside them that cannot lose or change the reader's content is a known limit: record it, don't build for it. Every rule below holds inside that bound.

## Validation

Run `vp run ready` (check, test, build). `vp -C apps/web run check` additionally type-checks `.astro` files via `astro check`.

- **Unit tests** are vitest on happy-dom (`packages/neditor/src/*.test.ts`); `vp run e2e` builds the package and runs the Playwright suite. CI (`ci.yml`) runs check, the unit tests (once, no retry), the package build (which runs `emit-css` and `check-dts`), `publint` and `astro check`, and a weekly or by-hand `timing` job repeats the suite to measure how often timing tests flake; `e2e.yml` runs Playwright per browser and does not yet gate a release.
- **Releasing.** Bump `packages/neditor/package.json` and the README's CDN pin (`@neditor/core@x.y.z`) together, land on main, then push the tag `v<version>`. The release workflow refuses a tag that disagrees with either, or a commit that is not on main, and publishes with provenance. Its `pack` job builds the tarball with no credential, and `publish` runs none of the repository's code: keep it that way (no checkout, install or build in the job that holds `id-token: write`), and pin every action in every workflow to a commit SHA. Never `npm publish` from the package: its devDependencies use `catalog:`, which only pnpm resolves (`scripts/check-publisher.mjs`).
- **The README is read by tests.** `styles.test.ts` and `public-surface.test.ts` pin strings in it: the TypeScript floor, the Markdown markers in the "How blocks are written" table, the delete-row and delete-column glyphs, and every runtime export by name.

## Dependency constraints

- **TypeScript stays on 6.x.** `@astrojs/check` peer-depends on `^5 || ^6`.
- **Do not alias `vite` to `@voidzero-dev/vite-plus-core`.** Astro 7 drives its own Vite 8; the alias resolves `vite` to a 0.x version Astro cannot use. `vitest` is pinned to the exact version Vite+ bundles and should stay pinned.
- `vp pack` emits `index.mjs` / `index.cjs` / `index.d.mts` / `index.d.cts`, the same four for `model` and `unstyled`, and shared chunks. The `exports` map in `packages/neditor/package.json` matches those names (`.`, `./model`, `./unstyled`, `./styles.css`) — update both together. `index.ts` and `unstyled.ts` both re-export `surface.ts` and differ only in the stylesheet: a new export goes in `surface.ts`.

## Document model

- **The document is a flat, ordered block list** (`src/model/document.ts`). Nesting is the numeric `depth` field, not a tree. Structural edits are pure functions returning new arrays; keep them that way, it is what makes undo/redo cheap.
- **Text is a list of runs** (`model/rich-text.ts`), not a string: formatting is interval arithmetic over character offsets, never DOM surgery. Every operation there is pure, offset-based, and ends in `normalizeRuns`, so structurally equal content is deeply equal. Nothing in that module may touch the DOM; that translation lives in `view/rich-dom.ts`.
- **A block's payload is more than its `content`.** A table keeps its text in `rows`, an image its picture in `src`/`alt`, a divider holds no text at all; `icon` and `checked` travel with a block too. An edit that moves a block by moving its text keeps a fraction of it, and text moved into a block that cannot display it is gone as soon as `normalizeDocument` runs.
  - `canMergeText` is the test: a block that fails it is spliced in whole, selected rather than retyped, and never handed text it has nowhere to draw.
  - A conversion that _can_ hold the text rehouses it instead of hiding it: `setBlockType(..., 'table')` moves `content` into the first cell, and `/divider` opens a paragraph for the text it cannot keep. The public `setBlockType` does both in the other direction too: to `divider` it opens that paragraph, and from a table it flattens the cells into the block's text.
  - With no text to carry, the public `setBlockType` to `divider` opens no paragraph (pinned: an empty table becomes a divider with no stray paragraph) and selects the divider as a block, since a focus that cannot land would leave the old block selection, or no mode at all. `/divider` and `---` always open the paragraph.
  - _Why:_ merging a pasted table into a paragraph dropped every row, which made pasting one into a non-empty block a silent no-op; one `Backspace` in an image caption reached `setBlockType(..., 'paragraph')`, which deletes `src`.
- **A numbered list's start is a field of its first item** (`start`), because a list is not a node of its own. An item that continues a list ignores it, and every structural edit drops it there, as `normalizeDocument` does: `normalizeDepths` (`withoutIdleStarts`), `removeBlock` and `setBlockType`. Then the document equals its reload, and a reload never renumbers what was drawn. A path that puts a new first item in front of a list's first item hands the number over: Enter at its start does, and so does a move (`handOverListStarts`, in `moveBlocks` and `moveBlock`), unless the item in front began a list of its own, which is a join, and there the earlier list's number stands. _Why:_ moved, the "5." list was drawn from 1 (DATA-1), and a duplicated first item kept a `start` nothing drew until a later edit drew it live and not after a reload (DATA-2).
- **A code block's `language` passes `isCodeLanguage` at every way in**: `normalizeDocument`, the fence's info string, the HTML reader (a page's classes and attributes, and the view's `data-code-language`), `setCodeLanguage` and the validator. Its character set (letters, digits, `_ + # . -`, at most 32) is what lets the writers put it unescaped in a fence, a class and an attribute; widen it and each writer needs an escape its reader undoes.
- **An image's `href` is a link's address and passes a link's rule** (`sanitizeReadUrl`) at every way in and again where it is written: both writers and the view. It goes with the picture (`setImage` with an empty `src`, `normalizeDocument`) and stays through every other image change, since the popover does not show it.
- **An image's `width` is a whole percentage of the column, 1 to 100 (`isImageWidth`), and only on an image with a source.** Every way in asks that one test. Markdown writes it as a lone `<img … width="50%" />` line and reads that line back (`imageFromTag`); HTML carries it in `data-neditor-width`, the only width the HTML reader takes. A pixel width, or a page's own `style` or `width`, is dropped: it says what that page's column was, not this one's.
- **A read address may be a relative path; a typed one is completed to a host.** `sanitizeReadUrl` keeps `docs/a.md` as it is, `sanitizeUrl` makes `https://` of a bare host, and `relativePath` refuses anything a browser could find a scheme in (a `:` before the first `/`, `?` or `#`, or a control character). Whatever draws or follows an address the model holds asks the read rule; where an address stands already, the same path given again is not typed (`sanitizeRetyped`: both popovers, `setLink`, `setImage`). _Why:_ `renderRun` asked the typed one, which would have drawn `docs/a.md` as a stranger's site.
- **A heading's slug is computed, never stored** (`headingOutline`). `blocksToHtml` writes ids only when asked (`headingIds`), so a copy carries none, and the prefix it is given goes on the links that name a heading too.
- **A table's `align` is one entry per column, kept in step with `rows`.** Every column change goes through `tableAlignAfter` (the toolbar's insert and delete), every reader fits it to the grid it made (`normalizeTableAlign`, per grid a long table splits into), and a table aligning nothing holds no field, so equal tables stay deeply equal. It is physical (`left` is left in RTL), so the alignment buttons, unlike insert left and right, are not swapped in a right-to-left table.
- **A heading's level is its type** (`heading1` to `heading6`). Only the first three are in the command menu (`COMMAND_ORDER`); every reader, writer and the typed rules know all six, and `DEFAULT_SLASH_COMMANDS` still labels the last three, for announcements.
- **Any block can be a parent.** `acceptsChildren` (toggle, callout) only decides what Enter and a paste do: Tab nests a block under whatever is above it, a divider or an image included.
- **A block can have more than one editable host, so a block id does not name one.** A table cell is a `.neditor-block__content` like any other, tagged `data-cell="row:column"`. `#resolve` returns the host the event actually came from, so every caret, selection and input path works against it unchanged, and it returns `null` rather than substituting `getView(id).content` (for a table, always cell 0:0). Read and write a host's text through `#contentOf` / `#commitResolved` / `#focusResolved`, never `block.content` directly: that is what silently breaks tables. Anything that resolves "where does this id point" needs the cell too: `focusRange` takes one and `#pending` carries one.

### Hidden blocks

A collapsed toggle's children are still in `#blocks` but absent from the rendered view. `#blocks` and `#visible()` are different orders.

- **Navigation and geometry run over `#visible()`; ranges and edits run over the full `#blocks`.** Navigation and geometry are `focus`, caret stepping, drop gaps and `#blockIdAtY`.
- **A lookup that finds nothing must fail, never fall back to 0.** `findBlockIndex` returns `-1` for a block the other list does not hold, which silently reads as `visible[0]`, the top of the document.
- **Selection anchors live in visible space; hidden descendants are expanded only at the edit.** `#selected` holds only ids the reader can see. `#selectionForEdit()` grows the set through `withHiddenDescendants` at the moment of a delete, move, copy or indent: by what the document hides, and by what a read-only reader's chevron hides (`#readerExpanded`: expanded by the document alone, a toggle the reader closed was copied without its children, R14-RV7-3). Any new operation on a block set takes its ids from `#selectionForEdit()` (never `#selected` or `getSelectedBlocks()` directly) or applies that expansion itself; otherwise a move or delete silently orphans blocks the user cannot see. Single-block paths are no exception: Backspace-outdent and the gutter's `+` both account for a block's hidden children.
- **Every structural commit goes through `keepVisible`.** A removal, a move, an indent or a paste changes what precedes a block; if that is now the end of a collapsed toggle's subtree, the block vanishes into it, and so does a block indented after one. `keepVisible` opens such a toggle. Delete, merge, move, indent, paste, type-over and duplicate commits all go through it; a new structural commit belongs on that list, and the focus that follows it depends on it, since a caret cannot land in a hidden block. It is one pass: a block the reader saw opens every collapsed toggle in its ancestor chain.
- **Pass ids the reader was looking at as `alsoShow`.** What the reader was looking at can travel in a block with a fresh id: a paste moves the text after the caret into its last block, the caret's destination. Paste passes its last block, and duplicate the copies of what the reader selected. Paste asks only when that block holds something the reader already had (the text after the caret) or sits in a fold that was already in the document: a closed `<details>` pastes as a collapsed toggle and stays one, and the caret goes to the end of the nearest pasted block still on screen.
- **An indent that cannot happen moves nothing hidden.** `indentBlocks` clamps each block on its own (at depth 0, and one level below its predecessor as already moved), so a collapsed toggle that cannot move must not hand its hidden children over to move alone. `indentTargets` asks the clamp itself which anchors move and, at the depth ceiling, whether their hidden children can move with them, and drops the rest together with what they hide. That keeps a Tab or Shift+Tab that changes nothing visible a true no-op, never a swallowed key.

### Paste landing

Paste follows Enter:

- Lines pasted into a toggle's or a callout's own text after its start become its children. At the very start of one with text they go in front, as Enter there puts its new block.
- A block that cannot merge, pasted at the very start of a block with text, goes in front of it and leaves it exactly as it was.
- A toggle or callout is never replaced or removed as an empty husk, because it is still its children's parent. Pasted into while empty, it takes the paste as its own text and children instead (at `MAX_DEPTH`, its text and siblings, as Enter there; a first block that cannot merge goes in front of it).
- A block a paste does replace keeps none of its old type's fields.
- Plain lines (`text/plain` with no HTML, read as nothing but depth-0 paragraphs) pasted into a list item or a to-do become further items of its type at its depth, as Enter makes them. The item keeps its own type, check and id, and is not replaced even when empty.

### Depth

- **Depth is re-clamped, not trusted.** `normalizeDepths` runs after every multi-block edit, so no block is ever more than one level below its predecessor. New structural operations should end with it. `MAX_DEPTH` is 32.
- **Tab moves the one block; Shift+Tab takes its subtree.** Each block clamps on its own, so an open parent indented alone lands at its children's level and they become its siblings, while outdenting a block takes what is nested under it and adopts the siblings that followed it.
- **The re-clamp repairs depths without changing the tree.** A block's parent is the nearest shallower block above it, before and after. Up to `MAX_DEPTH`: a chain deeper than that is flattened onto it; a depth that is not a positive number is the root. _Why:_ clamping each block against its predecessor alone moved a collapsed toggle up a level and left its sibling behind, deeper than the toggle and so hidden inside it.
- **The re-clamp believes the depths it is handed.** An op that shifts a block must clamp the shift itself, as `indentBlock` and `indentBlocks` do, or a parent shifted past its own child reads as that child's sibling. For the same reason `normalizeDocument` does not cap a stored depth before the re-clamp reads the tree.
- **"Directly after" a block means after everything nested under it.**
  - A move steps over the block it passes together with that block's children (going up, back to the first block at the selection's shallowest depth or above).
  - A block shallower than the selection is one slot, because that is how a block leaves a list, and its children cannot be adopted.
  - Going down, a move also passes a block whose parent sat in a gap of the selection, which stays with that parent.
  - A duplicate goes after the original's children.

## Rendering

- **The renderer reconciles; it does not re-render.** Writing `textContent` on every keystroke destroys the caret, so `#updateView` only touches the DOM when it has genuinely drifted from the model. Text-only edits update the model and deliberately skip a render.
- **A view drawn from the very block object it is handed, at the same list number, is passed over** (`BlockView.drawn`). Everything else `#updateView` reads is kept current on every view by its own sweep: `setSelected` (which writes only the ids whose membership changed), `setEditable`, `setRenderMath`. `syncFromDom` and `syncCellFromDom` forget the object, since an undo hands that same object back over text the reader typed. A new input to `#updateView` needs a sweep of its own or a place in the key. `setDocument` keeps the old object for a block equal to it (`keepUnchanged`), so a peer's update draws only what it changed. _Why:_ a one-block edit revisited all 10,000 views, 27.8 ms per Enter in Chromium (PERFED-1).
- **A redrawn host keeps its formulas' pictures** (`#drawRuns`): they are moved into the new runs by TeX, and only new TeX is typeset. `setRenderMath` redrawing every formula is what makes the moved pictures current.
- **A reorder never moves the block the reader is in.** Moving a node takes it out and puts it back, which blurs the element focus is in, ends a composition in it and collapses every range inside it.
  - `#readersBlock` is the block holding focus in the mount's own root node (a shadow root's `activeElement`, not the document's), climbed from a cell or a control to its block; else the block the selection is in, for a page's own toolbar button holding focus.
  - `#positionAround` places the blocks before it from the root's start, and each one after it right after the one before. Where the top-down loop would not have moved that block anyway, both make the same moves.
  - _Why:_ positioned from the top, a peer's reorder that moved the reader's block up, or a block from above it to below, left focus on `<body>` and the next keys typed nothing (R13-KEY-2).
- **`#render` is the only place views are built, so it is the only place that has to refuse.** See [Read-only and destroyed](#read-only-and-destroyed).
- **A value of the document's that the renderer writes into an attribute is checked where it is written**, whatever checked it on the way in: a link's `href` (`sanitizeUrl`), a picture's `src` (`imageSource`), and a block id in an element id or an ARIA id list (`idToken`, which escapes white space, so an id cannot split `aria-labelledby` into several, one of them naming an element of the page).
- **Code is coloured with ranges, never with elements** (`CodePainter`, the CSS Custom Highlight API). Typing is DOM-first, so a `<span>` per token would be rewritten under the caret, and the parse would have to undo it. The ranges name text nodes, so every path that writes or reads a code host's text asks for its tokens again (`#colourCode`: a render, `syncFromDom`), and a view that goes away gives its ranges back (`#letGoOf`): `CSS.highlights` is one registry for the whole page. They are `StaticRange`s, over a host drawn one text node per line, each line's break starting its node (`cutAtLines`). _Why:_ a reorder empties every live range in the node it moves, and nothing asked again, so a moved block stayed in one colour; the browser updates each live range on every change to the page, which made a mount cost blocks times tokens; and Chromium matches every line of a text node against every range on it, so a block in one node painted in lines times tokens, with tasks of 720 ms a key at 8,000 lines (RT-1). A highlighter answers offsets, checked one token at a time, so nothing of a host's is ever assigned as markup.
- **The language picker is a native `<select>` inside the block.** Its list is the browser's own window, so the release that ends the press on it may never reach the page: a press on a `<select>` is taken for none (`#pickerPress`), or `#pointerDown` would stand from then on and Escape twice would never leave. `#disarmExit` asks the composed path for any list on the page, and in a closed shadow root, which hides it, the root's own handler and the image popover (`onListPress`) say so. A control inside a block is matched with `'button, select'`; a new kind of one belongs in that match. The reader takes the list out of a copy before anything else reads it (`dropLanguagePickers`), since `user-select: none` does not keep it out of Chromium's.
- **A newline at the end of a block has no line box of its own.** Under `white-space: pre-wrap` the last break ends the last line and there is nothing after it to fill another, so Shift+Enter (and Enter in a table cell) left the block exactly the same height and the next character landed _in front of_ the break.
  - `renderRichText` appends a trailing `<br>` as filler. It is safe because the parse side already treats a trailing `<br>` as the browser's own filler and reads it back as nothing.
  - Each block's runs must therefore keep being parsed with that block's own element as the root, or a following paragraph would turn the filler into a second newline.
  - Only a render adds the filler, and typing is DOM-first, so the browser can take it out again: Firefox's word and line deletions did, and the next character landed in front of the break. `#handleInput` puts it back (`restoreTrailingFiller`) after any deletion that leaves the block ending in a newline, appended after every boundary a caret can name so the caret stays where the browser left it.
- **Drop indicators and the gutter position themselves vertically with `offsetTop` against the root**, never a window position read from `getBoundingClientRect`, so they survive page scrolling.
  - The gutter's top is the middle of the block's first line of text less half its own height (`#gutterTop`, `#firstLineCentre`). Where the host starts is the distance between its box and the block's, two rects that scroll together, carried back to layout pixels by the block's drawn-over-layout height. The line is taken at the host's own line height, so a first line a tall inline formula makes taller has its text a few pixels lower: a known limit. An image (its caption is under the picture) and a display equation (its TeX comes and goes with focus by CSS alone, and nothing re-places the gutter then) keep the block's own top; a divider, shorter than the controls, has them centred on it. _Why:_ at the block's own top the controls stood 8.5px above the middle of a heading 1's line and 13px above a callout's. _Tried:_ summing `offsetTop` up the offset parents put a table cell a border too low, by a different amount in each engine.
  - The gutter's inline position is not measured at all: it is the sum of the computed `padding-inline-start` of the root and of the block and the block's `margin-inline-start` (its depth), read as logical properties so it holds in both writing directions.
  - The gutter's space is reserved by padding on `.neditor-block`, not on the root: a host stylesheet with higher specificity (Astro's scoped styles, for one) would win against the root.
  - The gutter names a block by id, so whatever moves the layout points it again afterwards (`#refreshGutter`, after the render in `#applyBlocks` and in `setDocument`). A gutter that is not showing names none, and nothing is drawn. _Why:_ after a peer's `setDocument` put a block in above, the handle stood beside the block that had moved into its place while still naming the old one, and a click on it and Backspace deleted a block it was not beside (R14-RV2-B3).

## Typing

- **Typing is DOM-first.** The browser edits the contenteditable and `#handleInput` reads it back with `parseRichText`. That keeps IME, autocorrect and spellcheck working, and it is why the renderer must be told (`syncFromDom`) that the DOM is already ahead of the last render.
- **Formatting commands are model-first:** change the model, re-render, restore the selection by offset.
- **Typing over a range is model-first too** (`#typeOver`: a character typed over a non-collapsed range in one host), because each engine has its own rule for whose formatting the replacement inherits. Over exactly a link's text Chromium kept the link for one letter and Firefox for none.
  - The replacement takes the first replaced character's marks and link.
  - After a link, the next character typed from that same caret into that same text joins it (every engine types _outside_ an anchor at its end; Google Docs keeps the link the same way).
  - Only that: `#typingOver` ends on everything else. A selection moved off the offset, a click or a caret key even back onto it, Escape, a blur, a mark toggle (Mod+B lit bold and typed into the link plain), any other edit, undo/redo, `setDocument`, read-only, `destroy`.
  - It never takes over a composition, and a collapsed caret otherwise only where two anchors of one link meet (below). A composition gets the same formatting when it ends instead (`#formatComposed`, inside the composition's one undo step).
  - It runs the input rules itself, since no `input` event follows a cancelled `beforeinput`. So does the armed-marks path (`#pending`) after its insert.
- **The letter typed after a line break has the marks the caret had before it**, armed or from the text it stood in (`#marksAtBreak`, `#armAfterBreak`). The break itself takes the text's marks less any the armed set turned off, never marks that were only armed. _Why:_ left to the engines, the letter was plain in Chromium and WebKit and bold in Firefox.
- **What is written where the same link stands on both sides of the caret (`linkAround`) is the link's:** a letter with armed marks, typed or composed, a line break, and any letter where two anchors of the link meet (`#replacementFormatting`, `atAnchorEdge`), which the editor writes itself, in the marks of the character before the caret. Each run is an anchor of its own, and every engine types outside one at its end, so a word at the edge of a bold one cut the link in two. _Tried:_ carrying the link from one letter to the next (`#continueTypingOver`); a peer's update, an undo or a caret moved away and back ended it in the middle of the word. The rule asks the text and the page at each letter, so there is no state to end. _Tried:_ asking the runs for the edge; a bold word deleted leaves one run, still drawn as two anchors. Pinned in a browser (`writing.spec.ts` W7, `ime.spec.ts` IM8), since happy-dom types nothing itself.
- **Armed marks are never written into a literal block.** `#armedMarks` is asked by both write sites (the armed branch of `#handleBeforeInput`, and `#formatComposed`), and `getSelectionState` reports none armed there either, however the block became literal: a host's `setBlockType`, a peer's `setDocument`, mid-composition.
- **A real `setEditable` switch ends `#pending` as it ends `#typingOver`.** _Why:_ kept, the letter after an unlock was bold in Chromium and Firefox and plain in WebKit.
- **Formatting armed at the caret survives a `setDocument` while its block keeps its id and its content** (its cell's, in a table): its text and that text's formatting, compared with `richEquals`. A caret that moved ends it through `selectionchange`.
- **Input the editor does not take is the browser's, read back from the DOM.** `#handleBeforeInput` handles only `insertText` (type-over, armed marks), the deletion types beside a formula or a line break, `historyUndo` / `historyRedo`, and the refused `UNPARSED_INPUT_TYPES` (`insertLink` among them: links are model-first, so the browser's own link command is never wanted). `formatBold` and its kind, `insertParagraph`, `insertLineBreak` and `insertReplacementText` are not taken: a browser format command is its own undo step (`inputRunKey` answers `null`), and a spellcheck replacement folds into a typing run.

### Input rules

- **Input rules fire on insertion, not on deletion.** `#tryBlockRule`, `#tryInlineRule` and `#tryOpenSlashMenu` read the text before the caret and treat it as text just typed. A deletion leaves the identical text there without anyone having typed it. `#handleInput` gates them on `isInsertion(event)` (`event.inputType`), through `#applyInputRules`, which the type-over and armed-marks paths call without the gate. An `input` event that does not say what it did (a synthesized one) counts as an insertion: refusing it would switch the shortcuts off for hosts that dispatch their own. _Why:_ backspacing the word after a `# ` converted the block and ate the prefix.
- **A rule arms an empty set of marks**, so the character typed after a converted span is plain, and a span typed around marked text sets the mark (`richSetMark(…, true)`), never toggles it.
- **`#updateSlashQuery` is deliberately ahead of that gate.** An open menu reads the text rather than acting on it, and must still narrow on Backspace and close when the `/` goes. It is also asked on `compositionend`, because `#handleInput` stands down while composing and a query composed through an IME was otherwise never read.
- **A character typed _into_ an inline code run closes no span.** `#tryInlineRule` asks only the character that completes the match. Typing a line from scratch never puts that character in code, so this cannot split typing from pasting. _Tried:_ hiding a code run's whole text from the rules would split them, and was reverted for exactly that.

## History

- **History is snapshot-based** (`model/history.ts`), which only works because every edit returns a new block array while reusing untouched blocks. Anything that mutates `#blocks` in place would silently corrupt the undo stack. Don't.
- **`#commit` is the only recorder.** Entries are recorded _before_ an edit, and `#commit` does it for you: pass it a run key and a pre-edit selection rather than calling `#recordHistory` yourself and committing afterwards. That pushes the same document twice, and the extra Ctrl+Z restores what the user is already looking at. `#applyBlocks` is the deliberate escape hatch that skips history, and exists for undo/redo itself.
- **A no-op is not an edit.** `#commit` refuses to record when nothing moved. It can only tell because the pure ops reuse untouched blocks: `sameBlocks` compares the blocks, never the array, since every op hands back a fresh one even for a no-op. _Why:_ Cmd+Shift+Arrow at the edge of the document banked an undo step and fired `change` per repeat, so a held key emptied the real history and an autosave listener wrote the same revision over and over.
  - Two paths record on their own: `#syncFromDom`, because typing must not re-render (it carries its own `richEquals` version of the same test), and `#handleCompositionEnd`, once per composed word.
  - `#handleInput` emits `change` only when no input rule acted and the content parsed from the DOM differs from the model's (`richEquals`). _Why:_ it used to emit after every `input`, so a key the browser turned into nothing (Firefox's Delete at a line start in front of bold text) fired `change` for a document that had not changed.
  - `#commitContent` and `#commitResolved` refuse content equal to what the host holds: a block rebuilt with equal content is not the same block. _Why:_ a line break typed over a selected line break was recorded and reported.
- **A typing run ends at a caret key (`CARET_KEYS`: the arrows, Home, End, the page keys), a mousedown in the root, a pause, a change of host or of direction (insert / delete), and a type-over of a range** (`#typeOver` calls `breakRun` before its commit; a link's continuation at a caret does not). A host's `focus()` and select-all do not end one. _Why:_ select-all moves no caret key, so "hello", select all, "x" folded into the typing run, and one undo emptied the block with "hello" in neither stack.
- **An entry also learns where its edit _left_ the reader** (`after`, filled by `History.settle` from a microtask `#recordHistory` queues, or by the next record in the same task). Redo restores that, not the caret at the moment undo was pressed: after several undos that was the caret the following edit started from.
- **`History.withdraw` hands the next `settle` to the entry left on top**, so the edit that replaces a withdrawn one (the `$` rule's formula taken back by a digit) is where redo returns.
- **A commit made with no caret in the text passes a selection snapshot of the block, or the range, it acts on.** That is a pointer path (the gutter `+`, a chevron) or a commit with focus in a popover (the link dialog's Apply). An entry with nothing to restore lands the caret where the document changed (`#focusNearChange`), never on block 0.

## Selection

### Two modes, never both

A selection is a text range inside one block, or a set of whole blocks (`#selected`). Entering one leaves the other.

- **Entering block selection drops the DOM selection and focuses the root.** That is why the root carries `tabindex="-1"` and why block keystrokes are routed before the text handlers.
- **An empty set is never a mode.** `#setBlockSelection([])` leaves block selection and hands the caret back: an empty id list means "no block selection", not "block-selection mode with nothing in it".
- **Placing a caret ends block selection.** `focus` / `focusRange` clear `#selected` as their host takes focus. `#placingFocus` makes `#handleFocusIn` end it before the `focus` event even inside a pointer's grace period, since a host's own button calling `focus()` from its click is in that period.
- **`#handleFocusIn` ends it when focus reaches a block by any other route** (Tab back in, a host's `.focus()`), except while a pointer is down or within `POINTER_FOCUS_GRACE_MS` (300 ms) of its release or cancel. There a gesture (a drag, a long press) is still setting it, and `#takeStrayCaretOut` takes any caret the browser put back out again.
- **`focus` / `focusRange` return `false` when the caret cannot land.** A silent failure leaves the editor in _neither_ mode, where every key falls on the floor.
  - "Cannot" is measured, not assumed: the host must hold focus afterwards. `focusHost` asks twice: Firefox's first `focus()` into a frame that does not hold focus (Escape from a table toolbar portalled into the page around an iframe mount) focuses only the frame, and the old code was rescued by the caret it set next.
  - A read-only host is not focusable, and everything outside a modal `<dialog>` is inert; both used to answer `true` with focus on `<body>`.
  - A focus that did not land changes nothing else (block selection, caret, scroll), so a caller can try the next block.
  - happy-dom focuses anything, so this half is pinned in `read-only.spec.ts` and `api.spec.ts`.
- **"The end of" a table is its last cell** (`#focusAt`, which `#focusFirst` goes through). `focus(table, end)` is the end of the first.
- **Anything that changes the document leaves the invariant intact.** `#pruneBlockSelection` drops ids the new document no longer has, and a host's `setDocument` keeps the ids it still shows the same way (`#keepBlockSelection`). _Why:_ cleared outright, it left the root focused in neither mode.

### Every block is its own `contenteditable`

That keeps the reconciling renderer and caret restoration simple, but a browser will never extend a selection across two blocks: `Selection` stays inside one editing host.

- Any cross-block gesture must be synthesized: pointer drags via `#updateTextDrag`, `Shift`+arrow via `#extendFromTextToBlocks`.
- Never write a feature that waits for a cross-block DOM range from user input.
- Never verify one by building that range with the Selection API: it proves nothing a mouse can reproduce.

### Identity decides; the editor never guesses where the reader was

- **The anchor is part of the selection.** Every path that sets one passes a block that is selected: `⌘`/`Ctrl`+click on a handle makes the block it adds the anchor, and when it takes one out the anchor stays, or passes to the block nearest the one taken out; a read-only release that leaves the range's first block out anchors on the last block kept. _Why:_ left on a block that was not selected, the next Shift+arrow grew the selection from it (a, b, c less b, Shift+↓: b alone).
- **A lost anchor passes to the survivor nearest it in the order the selection was made in** (`nearestSurvivor`: counted over every block of the old document, a tie going to the earlier one), never to the first id kept. _Why:_ that was the far end, and Shift+Arrow ran the other way.
- **Focus reaching a block's own control sets the text selection aside** (`#asideSelection`: the chevron, the callout icon, the image trigger). The range left in the host is removed, since WebKit types into it, and written back, node and offset, when focus returns from that control to that host by keyboard.
- **When none of the selected ids is still shown and the root held focus, the selection ends and the root lets go of focus** (`#letGo`, the rule a panel that held focus already followed: typing that lands nowhere loses nothing). When focus was elsewhere nothing is announced: the reader is elsewhere.
  - That holds whether every id is new (a Markdown reload, a document made with ids of its own) or a peer deleted just the selected blocks. The blocks beside them are still there by id. _Why:_ handing the caret to the next one (rounds 8-11) let the key pressed for the selection edit a block the reader never chose ("AlphaGamma", "xGamma").
- **Edits made in block mode land by id too**, when a `change` listener renames the document under them:
  - a delete's or cut's caret is looked up by id in the committed array (`splitAt`; a miss is in neither list, never position 0, which sent the caret forty blocks down);
  - a duplicate selects its copies by id or none;
  - Tab and Mod+Shift+↑/↓ keep the selection by id or let go (in `setDocument`);
  - announcements count what the commit did, never what survived the echo.
- **Nothing is searched by content**, not even the paragraph a key typed over a block selection just made (`#replaceSelectionWithText`): renamed under the edit, it is in the document, and the root lets go like every other path. _Tried:_ the last content search, bounded to a window of blocks at the same position in both documents, mapped the new "q" onto an old twin 49 blocks down once Markdown dropped more blank lines above than the window held.
- **A host must not give a different document the ids of the one it replaces** (two notes cloned from one template): to the editor they are the same blocks, and the README says so.
- **Never fall back to index 0.**
- _Tried:_ every guess selected, typed into or deleted a block the reader never chose, two rounds running. By position, the old index named the block after the blank paragraphs Markdown dropped (seventy above: sixty-nine blocks down). By content, a switch to another note from the same template selected its own "Notes" heading for Backspace to delete. Selecting a surviving divider handed Backspace a block nobody chose.

### Carrying a caret through a peer's rewrite

A peer's update that rewrites the very host the reader is typing in carries the caret by the text around it (`#carryTextSelection`). It is the identity rule applied inside a block.

**Which hosts.**

- "Typing in" is focus (`#typingIn`: the host holds focus in its tree), never `document.hasFocus()`, which is false for a background tab and dropped the caret of a reader who had only looked away. An iframe mount's own document lets go of the block whenever focus goes anywhere around the frame, measured in every engine.
- A host the render _replaced_ (same id, still a text block: a paragraph a peer made a heading) takes the caret in its new element the same way.
- A table a peer reshapes is not followed into: its cells have no ids, and nothing is matched by coordinates or content.
- A host that became or stopped being an image's caption is not followed into either: an image that gains or loses its picture is rebuilt (`viewKey`), and a caret in its caption is let go of. A changed picture keeps it.
- A range kept in a host the reader is _not_ typing in (a page button WebKit did not focus) is dropped when its host is redrawn. _Why:_ WebKit's reading of it disagreed with its live range afterwards and typed into the middle of the block, and in a shadow mount the composed range was clamped onto the new children.
- A host the update did not touch keeps its range, which a host's own toolbar button acts on.
- Where text was put in across an end, the host lets go (`#letGo(host)`). _Why:_ left alone, the redraw dropped the caret to offset 0 and the next letters were typed at the block's start.
- A composition live in the host is never let go of and its range never dropped. Its text is in the model and in no peer's document (it is uncommitted, no `change`), so it is carried from the offset it began at against the text it began from, to the start of the changed text where nothing else says (`carryOffset`'s `always`), and the browser commits it there.

**A caret** (`carryOffset`) keeps its offset while the text before it is unchanged, else its distance from the end while the text after it is.

**A range** (`carryRange`) is carried by what every reading of the edit agrees on.

- A pure deletion or insertion in repeated text has an interval of valid readings, from the longest common suffix's start to the longest common prefix's end. Only the two extreme readings matter, since the ends' images move one way as the reading does.
- Readings that cut a code point are left out (`wholeReadings`). _Why:_ matched code unit by code unit, "ok 👍😀!" less its 👍 was also read as losing the 👍's second half and the 😀's first, which share a code unit, and the range lost its 😀; "🈀😀" less its 😀 emptied a selected 🈀.
  - In well-formed text no editor's edit cuts a pair, so the true reading is kept.
  - Where either text holds a lone surrogate every reading counts, since an edit can complete one into a pair and the true reading then cuts the new pair ("\ud83d" made "😀\ud83d").
  - None passing proves nothing ("🈀𐀀x" made "🀀x" is a replacement that only looks pure) and keeps them all.
- Characters (graphemes) are deliberately not asked. A peer's own Backspace takes one code point of a conjunct, a syllable's jamo or a letter's mark. _Tried:_ filtering by grapheme excluded the true reading and took unselected text into the range (231 of 334,000 fuzzed edits). The decided price: a selected character can be left partly behind (NFD "é" with the "á" after it deleted is "Q\u0301b" once typed over).
- The range's start goes as far right and its end as far left as any reading puts them, so it never covers text the reader did not select nor a peer's text at its edge, whichever reading was true. _Tried:_ any single reading was wrong about half the time. Carried one end at a time, "ha ha ha!" less a "ha " grew the range to "ha ha"; read from the common prefix, a "w" typed before a selected "world" went inside it; slid before the range, a removed duplicate "the " took the reader's "the".
- The accepted cost: an ambiguous edit leaves selected text out. All of it, sometimes, as a caret: where the selection began for a deletion, or before every place an insertion could have gone ("a👍👍👍b" less a 👍 leaves "a👍👍|b").
- A tie between two readings of an insertion is nothing too where a kept reading puts the meeting point strictly inside the inserted text, asked over the inserted text's length ("ha" selected and made "haha" put both images at 2, inside the peer's "ah" in the reading "h|ah|a"). Elsewhere it stays where the readings meet (one "0" of "1000000" selected and a "0" typed: moved to the front for nothing, "1Q0000000").
- That caret is never settled forward past that place, where the peer's text joins the character before it, and never left inside a character: it goes to the start of the character that place falls in (`graphemeStart`, before every reading). This holds whether the settle moved it forward or left it at a place inside a character the reader's own keys made (`settled >= first`). This places a caret; it filters no reading. _Why:_ put back by code point, Firefox typed into the reader's "á" and WebKit at its end, in the peer's text; with `>` the second case was unpinned and Q split the reader's "क्".
- Settled inside a character, a range's ends only move inward, except over a mark the peer put on its last character in every reading.
- A replacement is read once (prefix and suffix), an end strictly inside replaced text letting go. An end at its edge keeps its side, so a range that was exactly the replaced text becomes exactly the peer's new text. The rules above, which keep a peer's text out of the range, are a pure insertion's or deletion's. (Open question, not decided: letting go here would be closer to "never guesses".)
- A range's start goes after text inserted exactly at it, its end before.
- Inside text deleted with nothing put in its place, an end goes where the text was: the common prefix's length.

**An answer inside a character a reader sees as one** never moves over the reader's own text. (Counted in UTF-16 code units, a deletion's common prefix cut "😂" in half and Firefox typed a lone surrogate into the model.)

- A whole character of the reader's that the counting cut goes back to its edge on the side it stood on.
- A peer's own new text extending the reader's character is crossed alone, to the character's end (a matra: "नQमाY" was the next letter split off).
- A character that joins the reader's text on both sides of the answer (a deletion between "🇺" and "🇸", a virama or ZWJ inserted) leaves the answer where it is. _Why:_ snapped, a range start grew back over "🇺" and the "Q" typed over the range deleted it.
- An offset already inside a character before the edit, where the reader's own keys left it (Firefox after a virama typed before a consonant, "क्|मल"), is carried unsnapped. The exception is where an insertion leaves nothing of a range that starts there: the caret it becomes is snapped to the character's start, like every caret before all of an insertion ("क्" typed before "म", "म" selected, "क्म" made "क्म्म": "Qक्म्म", not "कQ्म्म").
- Every answer is kept off the middle of a surrogate pair (`codePointStart`), and an unlock over unchanged text puts the offsets back as they were.
- `graphemeStart` and `graphemeEnd` both ask `Intl.Segmenter`'s `containing()` for the one cluster, since walking the segments cost 41 ms a call on a 100,000-character block. They walk only the span it answers, because WebKit's answer at a cluster that starts with a surrogate pair reaches back over the cluster before it ("X😀".containing(1) is "X😀"), and the caret went back over the "X".

### Locking and unlocking (`setEditable`)

- **A `setEditable` that switches nothing is no lock.** It returns before any statement of the switch, so it changes no selection, drag, panel, focus or event. _Why:_ `setEditable(false)` on every render of a read-only view let go of the blocks a reader had selected to copy (R14-RV2-B2).
- **`setEditable(false)` takes focus out of the editor.** It blurs a focused panel control, a block that can no longer be typed in, and a control it disables (the image trigger, the callout icon), and ends a block selection by `#letGo`. _Why:_ WebKit moves focus off a disabled button only lazily, and the Backspace guard found it still there (R13-KEY-3).
- **`setEditable(true)` gives back the caret `setEditable(false)` took off a block** (`#lockedCaret`), by id and carried as above.
  - Only while the guard the lock armed is unspent (placing themselves forgets it) and focus is on the page in every document. Around an iframe mount that is the page or the editor's own frame (`#focusOnPageAround`: the frame's own document answers `<body>` with focus in another frame). Where the frames end at a page of another origin (`#crossOriginAbove`) the window's own focus is asked too, so there alone a background tab's unlock gives nothing back.
  - Without revealing it: the reader may have scrolled away during the lock.
  - It draws again only the toolbar showing at the lock, the format toolbar only while its range is on screen (`#redrawToolbars`).
  - An image's caption is given back to a block that is still an image (R13-KEY-4), never to one that became or stopped being one.
  - A lock taken while one of the editor's panels held focus gives nothing back (`panelFocus`): the reader was in the panel.

### The Backspace guard

WebKit goes back in history on a Backspace with focus on `<body>`.

- **What arms `#backAfterLetGo`:**
  - `#letGo`.
  - A `setDocument` whose render drops focus that was in the editor onto the page. A host reloading after a debounce takes the focused block away with no `#letGo`, and a panel that held focus is closed (its control blurred first: WebKit kept focus on the hidden F10 toolbar's zero-size button, where Backspace went back).
  - A `setDocument` that drops a range WebKit was typing into from `<body>` (a page button WebKit gave no focus), or takes that range's host away (deleted, renamed, a table rebuilt: R13-KEY-1).
  - `setEditable(false)`, for everything it blurs above; and, when it takes editing away, for a range WebKit kept in a block with focus on the page. (One selected in a read-only view, to copy, was never typed into, and is not guarded.)
- **Escape twice does not arm it:** there the reader left on purpose.
- **An unlock that finds a selection still in one of the editor's hosts hands Backspace back to it** (`#resumeKeptSelection`), since WebKit types into it again. Not only at the offsets the lock found: Safari's Shift+arrow moves a read-only selection from `<body>`, and an unlock after it cancelled every Backspace while "Q" replaced the range (R14-KEY-1). A selection gone or outside the editor keeps the guard. It is asked without the window's focus, since an unlock landing in a background tab otherwise left Backspace cancelled over a range letters still reached.
- **"On the page" is asked of the document the focus was in** (`#focusOnPage(doc)`). A `portalContainer` in the page around an iframe mount puts the panels there, and closed, they leave focus on _that_ page's `<body>`.
- **`#guardBackspace` cancels every Backspace aimed at the page** (`isPageTarget`: `<body>`, the document element or any `<dialog>` element, modal or not), with any modifier, until the reader places themselves. It listens in the capture phase, on the editor's document and every `#outerDocuments` document.
- **What spends it** (`#spendBackGuard`, on the same documents): a pointerdown; a focusin onto anything but the page, a `<dialog>` or the mount's own frame; `destroy`. Nothing else does: not the Backspace's keyup, not another key, not the Tab key itself. (WebKit's Tab with nothing focused in a modal dialog focuses the `<dialog>`, where Backspace goes back too; it is the focus a Tab moves that spends it.) _Why:_ spent by those, a held key's first repeat, a second press, "x" then Backspace, or a word typed over a block selection under an echo went back.

### A press outside every host

A press outside every host is not a mode either. `#handleRootMouseDown`:

- puts the caret in the text nearest the press (the start of a list item for its marker, the nearest cell for a table's border);
- selects a divider;
- leaves the mode exactly as it was for the to-do checkbox;
- for a press below the last block, puts the caret in that block when it is an empty text block, and appends a paragraph otherwise; either way through `focus()`, with no drag armed. _Why:_ treating every press on the root as one appended a block at the end of the document from a click in the margin above a heading.

The gutter's own background is such a press too; only its controls are exempt. In a read-only view such a press ends a block selection and does nothing else.

- **Placing that caret cancels the mousedown, and with it the browser's drag selection**, so `#armPlacedTextDrag` hands the press a text drag anchored at the caret it placed (`placed: true`, drawn by `#returnTextDrag` from the first move past `DRAG_THRESHOLD_PX`). Until then it is a click (`TextDrag.still`), so a press with a pixel of jitter near the window's edge neither scrolls nor selects. _Why:_ without one, a drag from a list marker selected nothing, and one that detoured through another block came back as a block selection.
- **Only a plain primary press places anything.**
  - A right or middle press beside the text keeps the caret and the range (on a host's text it ends a block selection, like any press there). WebKit selects the nearest word before `contextmenu` anyway, which `#handleContextMenu` puts back. Chromium picks its own range in the menu's default action, after every listener, so the held range is restored once more, at the button's release before it is read, or in a task (the gutter's buttons hold it the same way). Only while the event was not cancelled and the range's host still holds focus: a page with a menu of its own cancels it and moves focus into that menu, and the second restore pulled focus back and let the reader's typing replace their range.
  - `Shift` extends a range within its own host and otherwise leaves it (see [Shift presses](#shift-presses)).
  - A press on a scrollbar (`onScrollbar`) is the scroller's alone. The vertical bar's side is read from `direction` alone, since WebKit's `clientLeft` under `zoom` is not the border width.
- **A drag carried past either end of the document in one quick step is at that end:** `#blockIdAtY` answers the first block above it as it answers the last below it.
- **`#blockIdAtY` and `#dropGapFor` binary-search the blocks on screen by their boxes**, which are laid out in order, so a move takes a logarithmic number of measurements. _Why:_ a scan measured every block above the pointer, 5.7 ms per move at 10,000 blocks (PERFED-2).

## Keyboard

### Tab is never swallowed unconditionally

Tab may only `preventDefault()` when it actually changes something: an indent, a step to the next table cell, a row added under a last row that has text in it. A Tab that would change nothing moves focus onward, and that includes the last cell of a table whose last row is empty. Otherwise the editor is a keyboard trap (WCAG 2.1.2).

- **The guaranteed exits are Shift+Tab at depth 0 and Escape twice.** Keep both working. In a code block Tab indents the code (`#indentCode`), so there Shift+Tab takes the line's indentation off first, one level a press, and then leaves.
- **Both need every gesture to end at its release.** An Escape that finds a press still down ends only that gesture (see [How a gesture ends](#how-a-gesture-ends)), which is why the release is heard in the capture phase. _Why:_ a release a page stopped above the editor left the click that placed the caret down for good, and Escape twice then Tab never left (R14-RV4B-1).
- **The second Escape arms `#exitArmed`.** Escape twice only _blurs_, and blurring does not move the browser's sequential-focus starting point (nor does moving the selection after the root), so the Tab after it went straight back in. `#handleExitKeyDown` takes the next Tab / Shift+Tab to the next / previous tabbable element outside the editor and its portals, continuing past a shadow root's host when the root holds nothing else.
  - Only that Tab spends it. Keys that move no focus (scrolling with ↓, Space, Page Down) leave it armed; a pointerdown or a focusin disarms it. A Tab with another modifier, or one that finds focus back inside the editor, spends it without leaving.
  - The search reads each tree through the open shadow roots inside it (`composedTabOrder`). `querySelectorAll` stops at a shadow boundary, and a web component's own button beside the editor was passed over. A host that delegates focus is a stop itself, and a host with `tabindex=-1` takes its shadow tree out of the order with it, as the browser's own Tab does.
  - It climbs past a shadow host and, same-origin, past a frame element.
  - The key is taken only once `focus()` has really landed. Inside a modal `<dialog>` everything outside is inert and `focus()` on it fails silently, which left a swallowed Tab with focus on `<body>`.
- **With nowhere to land, the browser keeps the key, but from a starting point outside the editor.** `#placeExitStop` focuses a transient `tabindex=-1` stand-in beside the outermost element the search reached (not beside the root, or Chromium and WebKit wrap to the start of the shadow root or frame). It goes on its blur, on focus arriving anywhere else, on the next key pressed while it holds focus, and on `destroy`; never on blur alone. _Why:_ with nothing before the editor Firefox headless keeps focus on it through Shift+Tab, and it stayed in the page.
- **Tab order is read from markup (`inTabOrder`), not `tabIndex`:** Chromium reports -1 for a contenteditable host Tab stops on. The search runs in tree order; positive `tabindex` values are not sorted.
- **`Tab` acts with `Ctrl`, `Alt` or `⌘` held too**, where a browser delivers the key (an embedded webview does).

### Arrows cross blocks

The browser's arrows stop at the edge of every block, so the editor carries them across.

**`↑` / `↓`** leave a host from its first / last _visual_ line (`isOnEdgeLine` measures line boxes, so wraps count as well as `\n`), into the row above / below in a table, else the nearest visible caret-holding block, keeping the caret's x (`caretX`, then `#caretFromPoint` on the target's edge line).

- **The line at a soft wrap is never guessed from the offset.** The end of one line and the start of the next are one offset, and only the browser knows which the caret is drawn at. `softWrapLine` asks the browser: its `Selection.modify` to the line's start honours the affinity the DOM selection does not carry. `#leavesHost` passes the answer to `isOnEdgeLine`: the upper side of the first wrap is the first line, the lower side of the last wrap the last.
  - It is asked only from the arrow keys, F10 and the Escape back from its toolbar, since the move resets the browser's own column for ↑/↓. The floating UI measures both lines instead (`selectionBoxes`).
  - Where the browser cannot say, `isOnEdgeLine` measures one character past the caret, the wrap point is no edge line, and the browser moves (to the block's end from its last line, which costs a press).
  - The column is read the same way, and a caret the editor places at a wrap is drawn on the line it meant (`placeCaretOnLine`). Set through the Selection API it is drawn at the start of the lower line, and the next ↓ skipped one.
- **The column is the run's (`#goal`)**, kept while the caret is where the last press left it, so a short block on the way does not pull it over.
  - Anything else that puts the caret or changes the document ends it: any pointerdown in the root, `focus` / `focusRange` (the editor's own crossings note the run again after theirs), `#applyBlocks`, `setDocument`, `setEditable`, `destroy`. _Why:_ without that, a host's `focus()` back where a run ended went on with that run's column.
  - It is noted after the browser's move whenever the press was left to the browser (inside a block, off the end of the document), but it is aimed for only where the editor moves the caret, from one host into the next.
  - Inside a host the browser's own vertical move is authoritative, by the browser's own column, which is where the caret entered the host. So in any multi-line host entered on a short line it can sit away from the run's (documented, R5-KEY-1). _Tried:_ putting the caret back under the run's column after it (round 3) undid the browser's move to a block's end, and a run of ↓ through a wrapped paragraph or cell stuck at the start of its last line for good.
- **Modified ↑/↓ (⌘, ⌥, Ctrl) are the platform's and never cross.**

**`←` / `→`** are not cancelled: the browser moves first, and a press that left the caret exactly where it was crosses (`#checkArrowMove`, run after the default action by `#afterDefault`: a task, the keyup or the next keydown).

- It crosses forward from the logical end and backward from the start, wherever bidi drew them; for an empty host, by the key in the host's direction. _Why:_ asking the host's direction for the logical edge sent the key pointing into English-in-RTL text to the previous block.
- **Never from mid-text.** Firefox's ← from the start of a wrapped line moves the caret to the end of the line above without changing its offset. _Tried:_ treating a mid-text non-move as "held against the drawn end of a mixed-direction line" took the caret out of the block at every soft wrap. Mixed-direction text whose ends Firefox's visual arrows never reach is the documented price (↑/↓ still leave).
- **Beside an inline formula the editor moves first:** `#stepOverFormula` steps one offset in a host with no text of the opposite direction (`OPPOSITE_TEXT`). In a mixed host the key stays the browser's. It takes the key with Shift too, moving the range's focus end, and takes `←` from in front of a formula a line break directly precedes, over the break; modified arrows and a plain arrow over a range stay the browser's.
- **The keydown that flushes a crossing is judged from the host the caret is now in**, not the one the event was aimed at. A held key's repeats can all arrive before the deferred check's timer (Chromium puts input first). _Why:_ judged at the event's target it checked nothing, and every crossing cost a second press.

**With modifiers.** With `Shift` the _focus_ end decides whether a range extends into block selection, never collapsedness. With Mod+Shift the block moves, in a table cell too: `#handleTableKeys` does not take the arrows.

**Testing.** Where nothing is laid out (happy-dom) the line test answers `false` when a `\n` lies between the caret and the edge, `true` when nothing does, and `null` otherwise, where the caret has to be at the edge itself. There is no browser move, so unit tests state what the browser did. The visual behaviour is pinned in `typing.spec.ts`.

## Pointer gestures

### How a gesture ends

A pointer gesture can end without `pointerup`: `pointercancel` fires when the browser takes a gesture over (a touch that becomes a scroll, a lost window focus). Any state a drag opens has to be closed on both events, or the drag stays live forever and every later pointer event is misrouted.

- **The press, the release and the cancel are all heard in the document's capture phase** (`#disarmExit` for the press). A page that stops any of them above the editor (a container with drag handling of its own; in an iframe mount, the frame's own body) never lets the bubble phase hear it. _Why:_ from the first click on, the press stayed down: Escape in the block selected nothing, Escape twice then Tab never left the editor, a handle drag never dropped its block, and a text drag kept `data-selecting` and went on selecting under a pointer with no button down, in every engine and mount (R14-RV4B-1).
  - The release runs before the page's own listeners for it, which then see the gesture over. It still runs before the compatibility `click`, which is a later event.
  - A press in this editor is marked in the capture phase (`#pointerDown`) and cleared in the same phase by the release (`#handlePointerUp`, `#handlePointerCancel`). _Why:_ marked only in the bubble phase, a press a page stopped was no press of the editor's, and a lock in the middle of its drag released p1 to p3 selected, in every engine (round 14, review 4); marked in the capture phase and cleared in the bubble one, a page that stops both kept the press down from the first click on (R14-RV4B-1).
  - Out of reach: a page that stops the press mark or the release in its window's own capture phase.
  - The moves are not protected that way: `pointermove` is a bubble-phase listener on the document, and the root's own `pointerdown` handler, which arms a text drag, is bubble-phase on the root. A page that stops `pointermove` above the editor silences every drag: a known limit, outside the supported page setups. (A read-only drag released on a textless block it never heard reach selects the pressed block's text.)
- **A drag takes pointer capture**, so a finger leaving the window still delivers the end event.
- **A drag and the click it produces are one gesture.** Capture has a tail: the compatibility `click` after `pointerup` is dispatched at the capturing element, so the handle's own click hook runs after every drag. `#endDrag` arms `#clickEndedDrag` and `#selectFromHandle` consumes it, exactly once, so a press that never moved still selects. _Why:_ the click collapsed a dragged multi-block selection down to the block whose handle was grabbed.
- **Escape ends only the gesture.** `#handleDocumentKeyDown` runs in the capture phase and stops the key. It is taken whenever a text press is held, moved or not; a handle press takes it only once it is a drag. _Why:_ otherwise the root's own block-mode Escape ran too and threw away the selection the drag had made.
- **The editor tracks one gesture.** A second pointer's release or cancel ends the first one's text drag and long press; only the handle drag is matched by pointer id.
- **A cancelled gesture selects and moves nothing:** `pointercancel` promotes no range and commits no drop; only the stray-caret check runs.
- **A handle drag ends when the document changes under it** (`#applyBlocks` and `setDocument` end it): its gap is an index into the document it started over. _Why:_ an undo mid-drag made the release commit a move into a stale position.
- **A text drag ends there too** (`#endTextDrag`), unless it is given back (next section). _Why:_ left live, it kept `data-selecting` and re-selected against the new order.
- **The reader's own DOM-first edit ends a drag the editor is drawing** (`#handleInput`; the edit is in the drag's host, where the selection is, so no host is asked for), as a letter typed over its range does through `#applyBlocks`. Never the browser's own drag. _Why:_ the anchor and the caret found last are places in the text as it was, and a Backspace mid-drag left the next move drawing [18,32] from a caret at 26 (R14-RV1-4).

### A drag over a peer's `setDocument`

Three kinds of text drag meet an update differently: one that has crossed into other blocks (`promoted`), the browser's own drag still inside its block, and a drag the editor draws itself (`placed`, begun beside the text; `returned`, back in its own block after crossing).

**A promoted drag** is given back (`#resumePromotedDrag`) after an update that leaves the shown blocks in their order and its own block among them. That is a content edit anywhere, its own block's included, whose press is carried by the text around it. Its selection is kept by id and its range is between ids. _Why:_ ended, it stopped following the pointer, and a drag from p1 to p6 over a peer's edit to p15 released p1-p3 (R14-PTR-5).

- The pointer it follows at rest is given back with it (`#promotedDragState`'s `follow`, read before `#endTextDrag` stops the scroll). _Why:_ held at the window's edge, which is how a long run is selected, it sends no move, and the selection stood still after each update until the hand moved.
- Where nothing carries the press (its block's text replaced whole, its block become one with no text, a table's cells rebuilt, a drag begun on a divider), the drag goes on across blocks all the same and has no place in its own block to come back to as text. Back over that block, the selection is that block alone (`#returnTextDrag`), and one block and the next when it moves away again; no offset is guessed for a range. _Why:_ until round 14 the drag did nothing there, and the blocks it had last crossed stayed selected, "hr,p2" with the pointer back on the rule (R14-FX-3).
- A collapsed toggle is one block there like any other, and its hidden children go with it at the edit (`#selectionForEdit`).
- A reorder, an added or removed shown block, a collapse that hides one, or its own block gone still end it, at the blocks it held.

**A drag that has not left its own block** is watched again the same way (`#resumeTextDrag`), over an update that kept the blocks' order.

- Where the update left the press's own text alone, the browser's own drag is untouched; the editor only goes on watching it for the block edge. _Why:_ ended, it could no longer become a block selection once it crossed into the next block, and a drag from p1 to p6 with a peer typing in p15 released a range of p1's text 3 to 8 times in 30 (R14-RV1-1).
- In a read-only view too, whose blocks hold no focus: its drag across blocks is promoted as it goes, over such an update, as an editable view's is (R14-RV2-1). Whether the host holds focus is not asked at all. No input tried reached the question in an editable view with the answer no (the keyboard moves the selection with the focus, a script's `focus()` takes the selection off the block, and either ends the giving back before it), so the condition was removed rather than kept unpinned.
- Where the update redrew the press's own block, the drag is given back drawn by the editor: see [A drag the editor draws](#a-drag-the-editor-draws).

**Any drag given back over an update is unmarked as ended** (`#textDragEscaped`). _Why:_ left marked, WebKit's own caret under a held drag (below) was taken out as it appeared, and focus put on the root in the middle of the drag.

**Over an update that did not keep the order** the two kinds part:

- The browser's own drag ends, as it did before round 14. It stays the browser's: a text selection in its block, and in a read-only view the range across blocks the release promotes.
- A drag the editor draws (`placed`, `returned`) goes on, by the new order. Its anchor is in its own block's text, which the update left alone, and the blocks it crosses into are read from the document as it is at each move.

### A lock mid-gesture

A real lock (`setEditable(false)` that takes editing away) ends every drag for good.

- **It marks the gesture ended (`#lockEnded`).** The gesture is that of a press that began as a text press in this editor, its drag live or ended already by Escape or a peer's reorder (`#textDragEscaped`). _Why:_ asked only for a live drag, such a press went on over the read-only blocks to release "p1,p2,p3,p4".
- **What the browser goes on selecting across blocks with the button still down is let go of at the release, before the release reads it** (`#dropRangeAcrossBlocks`). A range inside one block is the browser's own and stays, and so does the range of a press in the page's own text, which no drag of the editor's began. _Why:_ promoted there, WebKit's own drag released "p3,p4,p5,p6" after a lock had let go of p1-p3; and only kept from that, the next `selectionchange`, a Shift+arrow's included, promoted its 81 characters over p1 to p5 all the same.
- **The ends compared are the composed range's** (`readSelectionEnds`, in `view/selection.ts`, beside the one reader of `getComposedRanges`' two call forms). _Why:_ out of a shadow mount the selection's own ends are retargeted to the shadow host, name no block, and the range stayed: 9 characters in Firefox and 22 in WebKit, which reports it collapsed (R14-RV3-3).
- **An end at the editor's root, in no block, is a place of its own.** _Why:_ taken for one outside the editor, it named the same place as an end in another editor's block, and a drag from a second editor into this one kept 74 characters (WebKit).
- **`#lockEnded` has one reset: the next press, in the document's capture phase (`#disarmExit`).** The release reads it, and a release can be lost.
  - Not a focus move, which `#disarmExit` also hears: it begins no gesture. _Why:_ reset by one, a host that locks and focuses a button of its own in the same call let the release promote the browser's range across the read-only blocks, p2..p6 in WebKit and p1..p6 in Firefox (R14-RV5-1).
  - Not in the bubble phase. _Why:_ a page that stops `pointerdown` above the editor never reached it, and the next gesture's release was read as one a lock had ended (R14-RV4-2).
- **The lock's flag is its own, not `#textDragEscaped`**, which every ended drag sets, a peer's `setDocument` in a read-only view too, where the browser's range across blocks is all there is to read at the release. _Why:_ gated by it, a read-only drag or Shift+click with any update in the middle of the press selected nothing, 10 to 23 times in 60 (R14-RV2-1).
- **The caret WebKit's own drag leaves after a lock, once an unlock makes the block editable again, is taken out at the release too** (`#lockEndedBlocks`, R14-RV1-7).

**Known limit, WebKit's caret under a held drag.** WebKit keeps a caret of its own (a range, after a peer rebuilt the anchor block) in the block under the pointer through any held drag across blocks. Nothing is drawn for it, keys act on the block selection, and the release takes it out (`#takeStrayCaretOut`). Writing the selection under a held drag to remove it is not done (R14-RV1-6).

### What a release selects in a read-only view

A read-only view's blocks are no hosts, so the browser's own selection runs across them, and the editor promotes it to a block selection.

- **At a release that finds blocks selected, in a read-only view, of a gesture pressed in this editor** (its text drag live, or ended with the button down), the browser's range across blocks is let go of (`#dropRangeAcrossBlocks`). _Why:_ a read-only drag across blocks that a peer's reorder ended keeps its blocks while WebKit's own drag goes on from the editor's root, and left a range of 1,073 characters beside them, both modes at once (R14-RV3-6).
  - Not a press in the page's own text: a range the reader drew from there into the blocks is theirs. _Why:_ dropped with blocks standing, nothing was selected and a read-only Mod+C copied nothing (R14-RV4-1).
  - Not an editable view's: a drag the editor promotes there leaves at most WebKit's caret in a block, which the stray-caret check takes out. (A reorder after promotion, and 40 drags under a peer reordering every 170 ms, left no range in any engine.)
- **With no blocks selected, the range is the release's to promote** (`#promoteCrossBlockSelection`).
- **The release passes `release` only for a press that landed in this editor** (`#pressInHere`, marked in `#disarmExit` from the composed path, `#pressedHere`). A range a page's own button builds through the Selection API from its press is the API's, and selects every block it reaches (R15-SEL-1). While such a press is held `#rangeBegunElsewhere` is not asked (R14-RV9-1).
- **Read as a pointer's, a block the range reaches only at the start of its text, no character of it selected, is not in it** (`#releaseLeavesOut`). The release says it is a pointer's: `#promoteCrossBlockSelection`'s `release`, which no other caller passes. It is passed explicitly, never inferred from `pressed`, which a release with no text drag lacks. _Why:_ Chromium and WebKit end a read-only triple-click's paragraph at offset 0 of the next block, which made "b,c" of a click on b (R14-RV4-B1).
- **The range's blocks are read over the blocks on screen**, as every selection anchor is. "On screen" counts a toggle a read-only reader closed with its chevron (`#readerExpanded`, through `#visible()`). _Why:_ a collapsed toggle's hidden children counted, the triple-click on its text was left with the toggle and a child once the next block was out, and selected the toggle as a block; Mod+C copied what it hides (R14-RV6-1).
- **A block selection that does take a toggle in carries what it hides at the edit** (`#selectionForEdit`), hidden by the document or by the reader (R14-RV7-3). The copy writes the document, so a toggle the reader closed is written open, as the document has it, with its children under it.
- **Left with one block, the range is that block's own** (`#releaseWithin`): from where it starts, the way the reader made it, and in its own host, as Firefox and an editable view give it.
  - For a table, the host is the cell the range starts in, when the range holds no text after that cell. _Why:_ read as the block's first cell, WebKit's triple-click in "b3" became a caret in "H1" (R14-RV5-4).
  - A start in no cell (below the grid, where a click in the table block's own band leaves Chromium's and WebKit's caret) is beside the last cell that ends before it, from that cell's end; else the first cell, from its start. _Why:_ read as the first cell, a Shift+click beside the next block from there wrote a range over "H1", and Mod+C copied "H1" (R14-RV7-2).
  - A range that runs on from its cell over cells with text is the table's, selected as a block. _Why:_ cut to its start cell, a click in "H2" and a Shift+click beside the next block selected "2", and Mod+C copied "2" (R14-RV6-2).
  - A table has text when any cell does (asked of its first cell alone, an empty one kept "b,c").
- **Where that would leave nothing of the block selected, the block is not left out, and both are selected**, as round 13 did: a click at the end of b's text and a Shift+click beside c, whose range holds no character of either, or the same from the end of a table's last cell. _Why:_ written into b, the range selected nothing (R14-RV7-1).
- **A block with no text at all** (an empty paragraph, a divider, a picture with no caption) **is in the range only when the press was on it.** The triple-click reaches it only at its start, and ends the paragraph exactly where a Shift+click beside that block does; only the gesture tells them apart, so the release passes the block it was pressed on (R14-RV5-3: the triple-click copied "Block B" with an empty line, "---" or `![grey]()`).
  - The press is the one block a gesture names. A drag that reaches another block is a block selection from that move on (`#updateTextDrag`) and leaves no range for the release to read (108 read-only drags onto, past and back from such a block, three engines).
- **Nothing but a pointer's release leaves a block out.** A range a key made (the browser's own read-only Shift+arrow, read at its `selectionchange`) or one built through the API selects every block it reaches, as round 13 did. A block with no text a key's range reaches stays in it too (Firefox's Shift+↓ runs onto a last divider). _Why:_ asked of a key's range, the rule held every read-only Shift+→ from a word double-clicked at the end of a block inside that block, since the range reaches the next block at the start of its text; and in Firefox Shift+← from a block's start dropped the block the range began in (R14-RV7-1).
- **A range with an end outside the editor is never promoted.** Not even WebKit's read-only triple-click on the last block, which runs on past the blocks (Chromium's too after an announcement): the copy takes the paragraph and the empty lines after it, a known limit. _Tried:_ telling that run-on from a drag into the page's text, for three rounds, and it stayed wrong (R15-SEL-4 to R17-2, reverted).
- **Its ends are read by `readSelectionEnds`:** the selection a shadow root gives of its own where it has one (Chromium's), else the document's, through that selection's composed range where one reaches into the tree, else by its own anchor and focus. _Why:_ at the release of a drag from the page's text into a shadow root Firefox moves the selection's own anchor into the tree, to the first block, and a..d were selected and copied (R14-RV5-B1).

### A range begun outside this editor

A range the reader began outside this editor (in the page's own text, in another editor's) ends a block selection, wherever its focus is (`#rangeBegunElsewhere`, from `#handleSelectionChange`). The range is left as it is, the reader's to copy (R14-RV4-1).

- _Why:_ both were shown, and the blocks were still `getSelectedBlocks()`'s answer (R14-RV4-B2). Asked only of a range wholly outside the editor, a drag from there straight into the blocks was first seen with its focus in them, and the blocks stayed beside it (R14-RV5-5).
- **Its anchor is read as the page's selection, never a shadow root's own** (`readSelectionAnchor`, in `view/selection.ts`). _Why:_ Chromium's `ShadowRoot.getSelection()` reports nothing for a range outside its tree, and a page range left a shadow mount's blocks selected (R14-RV5-2).
  - Through the composed range, by the selection's direction.
  - Where it has none (Chromium and WebKit, for a mouse's), by the end the selection's own retargeted anchor or focus names outside the tree: the same node at the same offset. _Why:_ WebKit retargets an end in the tree to the host's place in its parent, and a drag out to a blank corner of that parent ends there at another offset, which, named by node alone, read the drag's own anchor as the page's and ended its blocks.
  - Where nothing says, a range with both ends outside.
  - _Why:_ read retargeted, a read-only drag pressed in b and carried out of a WebKit shadow root lost its blocks as it went.
- **A second editor on the page is no exception where there is a range to read.** One drawn across the other editor's blocks, or from them into this one's, leaves this editor with none selected. So does the other editor's own drag across its blocks once it has selected text in the block it began in.
- **Known limit.** A drag in the other editor that leaves its block before selecting anything presents no range in Chromium and Firefox (WebKit makes one when that editor is editable), and this editor's blocks stay beside that one's, as they do for a click on a page button (round 14, reviews 5 and 9).
- **A press that makes no range ends nothing**, so a host toolbar's button can read the blocks from its own click.

### A drag the editor draws

A press still selecting text in its own block when a peer's `setDocument` redrew that block, and the carry wrote the reader's selection into it, is given back drawn by the editor (`#resumeTextDrag`), from the carried anchor, as a drag back in its own block (`returned`). A host the update did not touch keeps the browser's own drag, watched again where the shown order is unchanged.

_Why:_ no engine's own drag selection survives that write whole. Chromium's, written a caret mid-drag, put a caret under the pointer from then on and selected nothing (R13-RV2-PTR-3), and a double- or triple-click drag went on by character in Chromium and WebKit.

A press whose caret the engine did not answer in its host has no anchor (`anchorPoint` null): back in its block the range starts at the host's offset 0, and any update hands the drag back editor-drawn.

**Unit.** The drag goes by the press's own unit (`TextDrag.unit`), whenever the editor draws it, a drag back from another block too.

- The click count is the `mousedown`'s `detail`; a `pointerdown`'s is 0 in Chromium.
- The unit is the word or paragraph the browser itself selected for the press, read before the drag's first move (`#noteDragUnit`) and carried through each update by `carryRange`, never re-derived. _Why:_ re-derived from the carried range's end it lost the double-clicked word on a backward drag, and a segmenter's paragraph dropped the line break Chromium and WebKit take (R13-RV4-PTR-3, -4).
- Where the update left nothing of that word or paragraph, the drag goes on by character.
- Its far end is the word or paragraph at the caret nearest the pointer (`farUnit`), taken as the anchor was (its line break, a word's trailing spaces). That is Chromium's and WebKit's own rule in text of one direction, with `Intl.Segmenter`'s words (`wordAt`, read in a window around the offset: `containing()` costs time in proportion to it, 157 ms a move in 30,000 characters of Thai). The window is 256 code units either side, doubled while the word touches its edge, to 16,384, past which the cut word stands. With no `Intl.Segmenter` a word is the caret itself.
- A paragraph unit at offset 0 starts at 0 (`farUnit`). _Why:_ `lastIndexOf('\n', -1)` clamps and found the break opening "\nalpha", and the drag lost the blank first line (R14-PTR-4).
- Documented limits, measured: Firefox runs on over a run of spaces at the caret to the next word; Firefox's and WebKit's words differ from ICU's at some punctuation; WebKit's backward drag in right-to-left text treats spaces differently; in mixed-direction text the caret at a run's visual edge is ambiguous, so the word reached can be the visually opposite one (2-3 points in 50-66 in Chromium and WebKit, where their own drags lose the double-clicked word at far more).
- Where the editor draws by character, its caret-from-point rounding can differ from Chromium's drag by one character with the pointer exactly at a glyph's midpoint, as the base drawing does.
- It is drawn once more at the release, since WebKit's own move undoes the drawing before the frame that redraws it.

**Shift multi-clicks.** A Shift multi-click that left the reader's range exactly as it held it at the press (`heldRange`: both ends and the direction) takes no unit, and the editor goes by character.

- That is Chromium's and WebKit's Shift+double-click, which extend the range, as they do when that range was made by a click or a drag (R13-RV5-PTR-1). Documented limit: made by a double- or triple-click, they keep its unit and the editor does not.
- A press that re-anchored (every engine's Shift+triple-click, every Firefox Shift multi-click) changed the range or its direction, and takes its unit.
- _Why both ends and the direction:_ asked by the anchor end alone, a re-anchor starting where the old range did (Shift+triple-click from a caret at 0) passed for an extension (R13-RV6-PTR-1); by both ends without the direction, Firefox's forward "quick" over the reader's backward [4,9] did (R13-RV7-PTR-1).
- Documented limit: a Firefox re-anchor that leaves ends and direction both unchanged (Shift+double-click on the word the reader's forward range already was; Shift+triple-click in a one-word paragraph) cannot be told from an extension without asking which browser it is, and goes by character.
- Where the direction cannot be read (WebKit in a shadow root reports every range forward) the ends alone decide.

**Anchor.**

- A Shift press's drag is anchored where the browser anchored the selection for the press (`anchorPoint`), which is where its own drag is anchored. `#noteDragAnchor` reads it once the press's default action has run: at the first move, or in `setDocument` before a peer's update redraws the host.
  - That is not the reader's anchor. Firefox keeps it, but Chromium and Safari on macOS re-anchor a range at the end farther from the click.
  - It is read without the range's direction: the click is the focus, so the anchor is the end farther from the press. It is kept through a redraw as an end of the range (`anchorEnd`, read in `setDocument` before the render), since WebKit in a shadow root reports every range forward.
  - _Why:_ anchored at the press point, a Shift+click drag that went into the next block and came back was redrawn from the press, [4,37] for [9,37] (R13-RV7-PTR-2); at the reader's anchor, [4,20] Shift+clicked at 11 came back [4,37] for [20,37] (R13-RV8-PTR-1); at the range's reported anchor, in WebKit's shadow root, [4,37] and [11,37] (R13-RV9-PTR-1).
- Any other press's anchor is kept that way too (`#anchorEndOf`), but only where the selection reports no direction (`SelectionReading.undirected`: WebKit's `Selection.direction` is "none" for a selection a mouse made, and through a shadow root's composed range every such range reads forward). There a single press's anchor is the end nearer the press, and a multi-click's the side of its unit the range kept, whichever end the press is nearer. _Why:_ taken as the range's reported anchor, a drag from 50 back to 30 in WebKit's shadow root went on from 30 after a peer's update, [10,30] for [10,50] (R14-PTR-2).
- Everywhere else the reported anchor stands, as in round 13. _Why:_ asked of every engine, the nearer end was wrong where the caret read under the press and the browser's own anchor fall on two sides of a letter (Chromium, pressed seven tenths across one, one character dragged when the update landed: [31,55] for [30,55]).

**Over further updates.**

- A drag the editor draws (`placed` or `returned`) goes on across a peer's update to another block (`#resumeTextDrag`), one that reorders the blocks included, by the new order. _Why:_ ended, it stopped following the pointer, with no drag of the browser's behind it (R13-RV12-PTR-4).
- So does the scroll that follows its pointer at rest (`#followAgain`), for an update to another block or to its own. _Why:_ held at the window's edge through one tall block, it stood still after each update until the hand moved (R14-FX-2).

**Reading the caret under the pointer.**

- **Where its caret under the pointer misses the host, it is read once more past the editor's own portals** (`#throughPortals`; the two toolbars are the ones that can be over a drag, and the equation popover is not in its list). The portal on top at the point asked, by `elementFromPoint`, takes no pointer for that hit test, and gets its own inline `pointer-events` back, value and priority. _Why:_ the format toolbar its own range draws sits over the line above, and a drag up onto a blank line hit it and collapsed at the release (R14-PTR-3: Chromium 15 of 30, Firefox 10; carried there in one move, every engine).
  - Only after a miss, and only a portal on top there. A drag that is not under one writes no style, so a page observing the portals hears nothing of it; under a page's own header neither. _Why:_ taken out on any miss, the showing portals were written 73 to 75 times in two thirds of a second there.
  - What is on top is asked of the host's document and followed into each shadow root the portal is in (its own `getRootNode()` chain, outermost first, `isShadowRoot`), while that root's host is what is on top. _Why:_ asked of the portal's own tree alone, Firefox answers for a shadow root with the topmost element of that tree whatever the page draws over it, and under a page's header the toolbar in a shadow root was written 46 times (R14-RV2-3). Read off the answer instead (`top.shadowRoot`), a closed root names nothing to follow, the toolbar in one was never found, and the drag stopped a line short under it (R14-RV3-2).
- **The point asked is pulled into the host's box and into the part of it that can be seen** (`#aimInHost`): the host's own window, an iframe mount's frame, cut by the client box of each scroller that clips the editor, inside its border and as it is drawn (`drawnClientBox`). For the line past the block's own edge too. Not by the pages around an iframe mount, where the frame's hit test answers all the same.
  - _Why:_ a drag carried past the window's edge through a block taller than the window was asked for below the window, where nothing answers, and its range stood still while the page scrolled on, [23,698] for [23,1658] (R14-RV1-2). Pulled into the window only, the same drag past the edge of a pane or a dialog that scrolls the editor was asked for in text the pane had clipped away, and past the first or the last block's own edge for a line out of sight: the range stood still, and so, a miss not scrolling, did the pane, 24 to 93px in (R14-RV2-2).
- **A miss that is not the portals' leaves the range exactly as it was drawn** (something of the page's own drawn over the text, a sticky bar). It is drawn again to the caret found last (`TextDrag.lastFocus`), never collapsed to the anchor.
  - `lastFocus` is the caret under the pointer or, for a drag a peer's update has just given back, the far end of the range as it was carried, which for a word or a paragraph is a caret naming the unit at that end. It is forgotten when the drag leaves for other blocks.
  - It is drawn again because the browser's own drag, where the press began one, goes on moving it under the bar, from the anchor it reports; WebKit's in a shadow root released [14,23] for [23,38].
  - _Why:_ collapsing to the anchor let go of everything the drag had selected ([23,32] released [32,32], R14-FX-1).
  - The browsers' own drags differ there: Chromium's and Safari's read the text under the bar, and Firefox's in a shadow root, while in a plain page it leaves the range.
  - This rule does not stand in for `#throughPortals`: with nothing asked past the toolbar, a drag carried onto the blank line in one move stopped a line short in every engine.
- **While that hit test misses, the edge autoscroll stands still** (`TextDrag.missed`, `#runAutoScroll`); the next move that finds a caret starts it again. _Why:_ under a page's fixed header at the window's edge the page scrolled on, 900 to 1,800px in 700 ms, away from a range that could not follow (R14-RV1-3).

### Measuring what a pane shows

A scroller's client sizes are its own layout pixels and its bounding box the window's. One function carries the first into the second: `drawnClientBox`, by the ratio of the drawn box to the layout box (up and down, the drawn height to the layout height, so a pane drawn only taller or only wider is measured right).

- **Every reader that cuts a band goes through it:** `#aimInHost`, `#revealBox`, `#visibleBand` (which the toolbars' "on screen" and `#tallerThanBand` ask), and `#frameBand` (its part for the panes of the pages around an iframe mount). Not yet through it: `#centreInScroller` (F10 in a tall cell), `#revealPlacedCaret`'s sideways scroll, which carries its own ratio, and the autoscroll's step. Under a scaled pane those are unpinned.
- **A scroller that clips is one that scrolls** (`climbScrollers`): `overflow-y` of `auto`, `scroll` or `overlay` with something to scroll. A pane that clips without scrolling (`overflow: hidden`, `clip`), or a scroller whose content fits, is not in the chain.
- _Why, the border:_ cut by the border box, a word scrolled under a pane's border, out of sight, kept its format toolbar drawn beside nothing (round 14, review 4); the same word under the border of a pane holding an iframe mount's frame kept its toolbar too.
- _Why, the scale:_ added unscaled, a pane under `scale(1.5)` or a `zoom` counted its lower third as out of sight: a press beside the text there placed the caret one to four lines above the pointer and scrolled the pane for a caret that was on screen; drawn smaller, the edge was past the pane's own and the drag froze there again (R14-RV3-1, R14-RV3-5).
- `#revealBox` scrolls by the distance in the scroller's own pixels and carries the box outward by what that moved as drawn.

### Shift presses

A primary Shift press on a host, in an editable view and not by touch, follows one rule (`#handleRootMouseDown`).

**(a) The reader's caret or range is in a host that holds focus** (`#typingIn`). Shift extends a range within its own host and otherwise leaves it.

- A press in that host is the browser's extension.
- A press on another host (another table cell too) is cancelled, with no drag and no link click (`#shiftPress`). _Why:_ left to the browser, Chromium and WebKit grew the reader's range to the edge of its own block facing the press ("Alpha" to "Alpha one"), Firefox dropped it for a caret at the other block's start (R13-RV9-PTR-2), and a link there opened the link editor.
- Neither press is a link click. `#shiftPress` is spent by the first click after it, and only by a pointer's own (`detail` above 0), so a page's `click()` after a press with no click still acts (R13-RV11-PTR-2).
- A Shift+click on a link in the reader's own host is extended by the editor (`#extendSelectionNear`). _Why:_ every engine puts a caret there instead, and the click opened the link editor (R13-RV11-PTR-4).
- A Shift+click on a formula there extends the range over the whole formula, to its far edge (`#extendSelectionOver`), draws a drag from there as for a link, and opens no equation popover.
- A Shift press beside the text takes the `pointerdown`'s own drag away (it has no host to come back to). Where the press extended the range, the editor draws a drag from it, as for the link; beside another block there is none. _Why:_ left standing, the drag selected blocks from the pressed block and dropped the reader's range, and beside the reader's own block, out and back selected the block whole.
- The extension, there and beside the text, runs from the end of the reader's range farther from the press, without asking its direction, so the reader's text stays in it whichever side the press is on. That is Chromium's and Safari's own Shift+click on macOS. Firefox's own plain-text Shift+click keeps the anchor, so there the two differ ("te" [13,15]: plain at 3 gives [3,13], on the link at 8 [8,15]). Kept on purpose: the farther end never drops the reader's selected text and needs no asking which browser it is (R13-RV13-PTR-3). _Why:_ kept by its anchor, "te" Shift+clicked on a link before it gave [8,13] (R13-RV12-PTR-3).

**(b) No such caret or range** (focus left on a page button with a stale range, the selection in the link editor's field, a block selection, nothing). The press is a plain one: the caret at the press (`#placeCaretNear`) and an editor-drawn drag from it (`#armPlacedTextDrag`), in every engine, on a host or beside one.

- The off-host path takes `#extendSelectionNear` only under (a). _Why:_ with nothing to extend, a Shift press on a list marker, below the last block or on a table's border was swallowed with the next key (R13-RV11-PTR-3).
- _Why (b) at all:_ left to the browser, the stale range swallowed the press and the next key (R13-RV10-PTR-3), and from the link editor Firefox put the caret at the start of the block pressed, where Backspace merged it into the block above (R13-RV10-PTR-4).

**⌘/Ctrl+Shift+click on a link** follows it, as ⌘/Ctrl+click does, and takes neither Shift path (R13-RV12-PTR-2).

**A read-only view keeps the browser's own Shift.** Its blocks are no hosts, and the native extension across them is promoted to a block selection, from a range in a block's text or the caret a click on a divider, or beside a picture, leaves: a Shift+click's at the release, a Shift+arrow's at its `selectionchange`, every block it reaches.

- With no such range, the Shift press is a plain one there too (`#handleRootMouseDown`): a selection of the editor's own that is in no block (the caret WebKit keeps in the root after a block selection focused it) is taken out before the browser's default action. _Why:_ left, WebKit's Shift+click extended from it, and the release left 1,073 characters from the root to the block pressed, beside no block selection, which the next Shift+arrow grew on past the editor; Chromium and Firefox extend from nothing (round 14, review 3).
- A range of the page's own, outside the root, is the page's and is left to it.

### What a press reveals

- **A press never reveals the host.** `#placeCaretNear` and `#extendSelectionNear` place without `#reveal`. _Why:_ revealed, a host taller than the window moved under a Shift press and the drag from it took 1,491 characters for six, and a plain press in the gutter beside one jumped 400px (R13-RV11-PTR-1).
- **They reveal the caret's own box only where it is off screen, by the least scroll** (`#revealPlacedCaret`: sideways in each scroller around it, a table's own included, then as `#revealBox`). The text nearest a press can be out of sight: a caption below a picture taller than the window, a cell scrolled out of its table. _Why:_ left there, the first letter typed jumped the page (R13-RV12-PTR-1).
- **Nor does a press that selects blocks reveal them** (`#setBlockSelection`'s `reveal`): a click on the handle (`#selectFromHandle`, a pointer's own click, `detail` above 0, with Shift or Mod as without), a press on a block with no host, a divider (`#placeCaretNear`), a long press (`#startLongPress`), and the range across blocks a release promotes in a read-only view (`#handlePointerUp`), beside the drags, which never did. _Why:_ revealed, the handle of a block cut by the window's edge moved the page 89px under the pointer, a rule 3 to 13px, and a read-only Shift+click 567px back to where its range began (R14-RV1-5).
- **Known exception.** `⌘`/`Ctrl`+click on the handle of the only selected block empties the selection, and the caret handed back goes through `focus()`, which reveals the block.
- **Every other way in is a key or the API and reveals as before:** the arrows, Escape, Mod+A, Backspace and Delete onto a block, the handle operated by keyboard, undo and redo, paste and duplicate, `selectBlocks`, and a range across blocks a key or the Selection API made (`#handleSelectionChange`).
  - What they reveal is the block the selection grows from (`#selectionAnchor`).
  - Except that range, which reveals the block it takes in, its focus end (R15-SEL-P3-1, -2: a read-only Firefox Shift+↓ left that block cut by the window's edge).
  - Except Shift+arrow on a block selection (`#extendBlockSelection`), which reveals the end it moves (`#setBlockSelection`'s `show`), growing or shrinking. _Why:_ revealed by its anchor, which never moves, six Shift+↓ from the window's last block selected p31-p36 out of sight and the page stood still (R14-RV2-B1).
  - The first step out of the text is the same step (`#extendFromTextToBlocks`). _Why:_ revealing the block the caret was in, Shift+↑ from the window's first block took in p29 above the window with the page where it was, and Backspace deleted it unseen (R14-RV3-4).

### Link clicks

A click on a link opens the link editor in a task after the click (`#handleClick`, `#linkOpen`). _Why:_ WebKit collapses a range the press landed inside, and focuses the host, only after the click's listeners, which closed an editor opened in the click at once.

- **Anything newer than the click drops the open:** a press, a key, a new document, or a lock before the task (`#cancelLinkOpen`). An edit or a `focus()` through the API is not newer than a script's `click()`, and a press in the page around an iframe mount drops it only through the focus test below.
  - A lock is a real switch to read-only. A host re-asserting `setEditable(true)` on every render or `selection` event switches nothing; cancelled on every call, the link editor never opened (R13-RV15-PTR-1).
  - For a pointer's own click (`detail` above 0), whose press put focus in the link's host: focus no longer there when the task runs. A page's own click listener that moved focus to a control of its own, or placed the caret through `focus()`, has the last word. _Why:_ the task took focus back into the URL field over it (R13-RV14-PTR-1).
  - A script's `click()` put focus nowhere and still opens it.
- **The task resolves the link afresh**, so one gone from the document opens nothing; after `destroy` too, which cancels nothing.
- **It selects the link without revealing its host**, and brings only the link's own end into view where it is not wholly on screen (`#placeRangeInView`, as `#revealPlacedCaret`). So do the link editor's Escape and Apply when they put the range back, and the equation popover's click, Escape and Apply.
  - _Why:_ revealed, a block taller than the window scrolled 100-300px and the link left the pointer, one cut at the window's edge 41-158px (R14-PTR-1).
  - A link whose own line the window's edge cuts moves by what shows it, 2-10px measured, as a press the editor places there does.
  - A script's `click()` too, measured: on a link scrolled out of sight above the window, revealing a host that covers the window moved nothing and left the link out of sight; its own box comes on screen.
- _Tried:_ cancelling the press on a link instead of deferring the open (round 13's first version) cost every engine the native drag of a selection by a link in it (R13-RV13-PTR-1).

### Edge autoscroll

A drag held at a scroll edge scrolls (`#followPointer`, on animation frames, since a resting pointer sends no moves). Every way the gesture ends stops that too.

- A text drag back over its own block is included. _Why:_ stopping there stranded the page with the anchor's neighbours off-screen.
- What scrolls is `#autoScrollTarget`'s choice along `#scrollTargets`, nearest first, with each scroller's bands at the edges of the part of it on screen. An exhausted scroller hands on to the next one out, and one whose own edge is out of sight lets an outer one go first.
- `<body>` is in the chain only when it scrolls itself, i.e. when the root element's overflow is not `visible`.
- The chain ends at the outermost same-origin page: `#scrollTargets` walks out through frames, and `#runAutoScroll` corrects the pointer for the frame moving under it (`#outerMapping`).
- A text drag whose press landed inside an edge band does not scroll until the pointer moves past it towards that edge (`pressY`). A handle drag passes no press and scrolls from the moment it is a drag.
- The numbers: `DRAG_THRESHOLD_PX` is 4 (any direction for a press beside the text, up or down only for the handle); the band is `AUTOSCROLL_EDGE_PX`, 48, and the step ramps to `AUTOSCROLL_MAX_STEP_PX`, 24 a frame; a scroller showing 96px or less has no bands.

### Touch

Touch has no hover, so nothing hover-revealed is reachable by it. The gutter is offered on touch `pointerdown` instead, and a long press stands in for the click-to-select the mouse gets.

- **The tap's compatibility `click` is hit-tested after the gutter is drawn**, so it landed on the `+` the same tap had just revealed. `Gutter.markRevealedByPress` makes that click a no-op.
  - It is marked only by a press that really drew the controls, revealing them or moving them under the finger. `Gutter.showFor` answers which; never "the block they already point at", whose drawn offset a resize or the text typed above can have made stale.
  - It dies with its gesture: the next pointerdown anywhere and `pointercancel` clear it. _Why:_ outliving its tap, it swallowed a later tap just off the visible `+` that WebKit retargets onto it.
- **Anything new that reveals on hover needs its own touch path**, and its control needs `touch-action: none` or the browser claims the drag for scrolling.
- **The hidden gutter's opacity is 0.001, never 0.** _Why:_ iOS Safari takes a tap that makes something visible from exactly 0 for a hover and sends no mousedown, focus or click, so the first tap on a block placed no caret. Tried in the simulator: with the transition gone, or `pointer-events: auto`, the tap was still lost.
- **A long press is by id** (500 ms, 10px of drift, editable only): an update that lands inside it does not cancel it, and it selects nothing if its block is gone.
- **A hover handler that retracts something must ask `pointerType` first.** A touch pointer stops existing when the finger lifts, and the UA says so with `pointerout` / `pointerleave`, the very events a mouse uses for "gone". _Why:_ hiding the gutter on any `pointerleave` took it away in the frame it was offered, and touch could never reach the `+` or the handle at all.

## Foreign content and the clipboard

### Foreign content enters through the parser or not at all

Anything the DOM does that the editor did not author has to be intercepted. _Why:_ `paste` was handled and `drop` was not, so a native drag wrote attacker markup straight into a live contenteditable and `syncFromDom` then recorded it as correct.

- **`parseRichText` is a trust boundary:** it also consumes pasted HTML. Anything not in `SKIP_TAGS` contributes text, and only hrefs `sanitizeReadUrl` approves become links (`sanitizeReadImageUrl` for a `src`): the read rule, to which a bare host is a relative path and not the site the typed rule, `sanitizeUrl`, makes of it. Add new element handling there, not in the editor.
- **Pasting is not the only way in.** A drop carries the same flavours as a clipboard, and the browser's default for one is to write the dragged fragment straight into a live editing host. Because typing is DOM-first, `#syncFromDom` then reads that fragment back as the block's own content, the model agrees with the DOM, and nothing later renders it away. So an `<iframe>`, a password form or a fixed full-viewport overlay dragged in from another page _persists_.
  - `#handleDrop` cancels the drop unconditionally, before any check that might give up, and re-enters the payload through the parser. `#handlePaste` cancels before every return but the read-only one. `#parseClipboard` is the one parser entry; it has three callers: `#insertForeignContent` (paste, and a drop into text), `#pasteOverBlockSelection`, and `#dropAfterTextless` (a drop on a picture or a divider). A fourth belongs beside them.
  - `#handleBeforeInput` refuses `UNPARSED_INPUT_TYPES` as the backstop for anything that slips past either handler.
  - Any new way content can arrive belongs on that path, never on the browser's default.
- **The clipboard reader builds nothing in the live document.** The paste is parsed in a template, whose contents are inert, but every wrapper, fragment or copy the reader makes afterwards adopts what it is handed. An image or media element (`<img>`, `<video>`) adopted into the live document loads and runs its `onload` or `onerror` in the host page even though nothing is ever attached: in every engine, on paste, on drop and from `blocksFromHtml` called by a host.
  - `readBlocksFromHtml` makes a document with no browsing context per read (`inertDocument`, from `doc.implementation.createHTMLDocument('')`) and passes it down as `doc`. Past the template the markup is parsed in, anything that creates an element or fragment during a read takes that `doc`.
  - Never thread the caller's document into the readers.
  - Not a pasted node's `ownerDocument` either: that is inert in a browser but the live document in happy-dom, where the unit tests that pin this could no longer tell the two apart.
  - A `cloneNode` copy stays in its source's document (the template's, or the read's own), which is inert either way in a browser.
  - The e2e guards are `C7b` (paste, written from a page's own `copy` event, which no engine cleans) and `D1b` (drop), each in every engine.
  - The writers (`blocksToHtml`, `richTextToHtml`) build in `inertDocument(doc)` too: an `<img src>` made in the live document is fetched as it is written.
  - Foreign HTML is parsed only through `parseInert` (Trusted Types policy `neditor`), and an element's inline style is read through `styleOf`, never `.style`: Chromium under a strict `style-src` applies no parsed `style` attribute, in an inert document too.
  - `parseInert` takes `name`, `id` and `form` off every element of HTML that holds a `<form` (`disarmForms`), so no reader may depend on a pasted element's `id` or `name`. _Why:_ a form answers a property read with its listed control of that name before its own DOM property, and `<form><input name="parentElement">` sent every ancestor climb round for ever, in every engine (HTML-1). The walk is its own stack over the built-in `children` getter: a form's `children` can be clobbered too, and happy-dom's `querySelectorAll` recurses and overflows on deep markup.
- **`text/plain` is only the same characters when nothing richer exists.** This editor writes it as `toMarkdown` output, so preferring it on paste into a code block inserted fence lines and escape backslashes the user never typed.
- **The own clipboard type (`application/x-neditor`) is believed only for one paragraph.** A block copy writes a marker there; a text copy writes its runs as one paragraph. `#ownFragment` honours it only when it parses, through `normalizeDocument`, to exactly one non-empty paragraph; anything else is ignored and the HTML is read.
- **A clipboard event may not be aimed at the element holding focus.** Block selection deliberately leaves nothing selected on the page, and Firefox then dispatches copy, cut and paste to `<body>`. `#handleDocumentClipboard` answers for the root, but only while the root holds focus and its own listener has not already taken the event.

### Uploads

An upload ends while the reader is somewhere else, so it lands by id and asks everything again at that moment.

- **It never moves the caret, the selection, focus or the page, and never splits text** (`#placeImages`, unlike `insertBlocks`). Its block gone, pasted files go to the end of the document; a picture for an image block that is gone goes nowhere.
- **Pasted files never go into another document**: a `setDocument` that keeps no block id is one (`#documentsOpened`). _Why:_ a screenshot pasted into note A was saved in note B.
- **It waits for a composition and a drag to end** (`#atRest`), since the edit would end either.
- **`#uploads` names the upload a block is waiting for.** A newer one, another source (applied, or through `setImage`), Remove, or Escape in the popover takes the block's entry, and the older answer is dropped. An empty or unchanged URL applied meanwhile is no other source.
- **It lands in an open popover without closing it**, and what is typed there after it is kept when the reader leaves by anything but Escape (`#keepTyped`). _Why:_ closed under the reader, the rest of the alt text went into the caption.
- **Only a field the reader typed in is written** (`ImageEditor.typed`, against what the popover last showed); any other stays as the document has it. _Why:_ written whole, the popover put back the alt text a host's `setImage` or a peer had changed under it. A width chosen before there is a picture is held with the upload (`widthAhead`), since the model gives an image with no source none.
- **Pasted pictures go directly below the block they were aimed at**, save that those pasted at one place while any was still on its way (`#uploading`) keep the order they were pasted in, as long as that block is in the document. Once it is gone they go to the end of the document, in no promised order. _Tried:_ ordering those too stepped over pictures of a block still there.
- **Its answer is a URL from outside**, read as content is (`sanitizeReadImageUrl`), and no relative path either: a bare `x.png` is a file name, relative to nothing the editor knows. One that fails is an error, not a silent nothing.
- `onFiles` is asked first. A paste that also holds text, HTML that is more than pictures, or more pictures than files is read as that: Word and Excel put a picture of the text beside it.

### Writer and reader are one contract

`blocksToHtml` and `blocksFromHtml` are round-trip partners, as are `toMarkdown` and `blocksFromMarkdown`. An escape the writer emits and the reader does not understand is data loss.

- **Any change to one side needs the round-trip tests extended.** `src/round-trip.test.ts` holds both properties over a corpus; a case that cannot round-trip belongs in its known-failure registry with a reason, never silently dropped. The HTML tests in `rich-dom.test.ts` must assert depth, not just text.
- **Nesting is carried by real `<ul>`/`<ol>` nesting and, for non-list blocks, a `data-neditor-depth` attribute.** Never by `margin-left` alone, which looks right but does not parse back.
- **A line break in a block's text goes out as `<br>`, and every text-holding element is marked `white-space: pre-wrap`**, because every other application collapses a raw newline or a run of spaces. The mark is on the block element itself, a code block's `<pre>` and a toggle's `<details>` included.
- **The text-range writer (`richTextToHtml`) marks its phrase `pre-wrap` the same way**, and writes a range from a code block as a `<pre>`.
- **Output from before the mark is read raw only when it carries one of the marks that writer emitted** (`data-neditor-depth`, `-list`, `-checked`, `-callout`), which a document of plain paragraphs does not. Never the live renderer's formula, display-equation or code-label marks, which a page range copied across an editor carries. HTML stored from the old writer needs `blocksFromHtml(doc, html, { whitespace: 'preserve' })`.

### Reading whitespace

- **The reader keeps whitespace only where a style preserves it**, or a `<pre>` or `<textarea>` (not `<code>`, `<kbd>` or `<samp>`, whose default is `normal`), decided per text node by its own parent. Everywhere else it collapses it as a browser draws it.
- **For a block whose HTML declares no `white-space` on it or around it, the `plain` option decides** (`declaresWhiteSpace`; `plain` is the clipboard's `text/plain`, written as drawn). Chromium and WebKit always write one; Firefox copies a page's classes rather than its computed style.

The plain-text matcher:

- **Every block is matched at a cursor into the plain text by its non-whitespace characters, and moves it on.** That is a paragraph, a loose `<div>`'s text, a cell, a code block. Each whitespace gap is kept as written where the plain text holds exactly that gap.
- **The end of a text is read by a counted scan, never a regex that ends in `+$` or `*$`** (`endsInTypedSpace`, `edgeSpace`), and a pattern never puts `\s*` in front of a class that also matches white space. _Why:_ each is retried from every position of a long run of spaces, and five such patterns made a paste of spaces quadratic, one to four seconds for 80 KB (DOS-1, -2, -4, -5, -6). A fix of this kind gets a growth test.
- **Never search the plain text for a block.** A search costs the block's length per position tried, which periodic text made quadratic, and it finds an identical block elsewhere.
- **A block the cursor misses** is looked for at a bounded number of line starts past it, and then taken to stand on as many lines as it holds, so the look-ahead for the next block starts past them. One found back at the cursor gives those lines back. _Why:_ a window that never moved found nothing after 64 misses in a row (Firefox writes a `<q>` with its quote marks).
- **A claim moves only where the look-ahead starts, never what it can reach.** A block not found past the claimed lines is also looked for on the same bounded number of lines from the cursor's.
- **Firefox's indentation.** Firefox indents each line of a list item, a `<dd>` or a quote by four spaces per enclosing `<ul>`, `<ol>`, `<dd>` and `<blockquote>` (`plainIndent`). Exactly that indentation after a line start is Firefox's, never the block's own lead.
  - It is counted for the element the text stands in, not the block, for the lead (`blockWhitespace`'s `holder`: a quote in a quote, a list in a cell).
  - A `type="cite"` quote is counted like any other, though Firefox starts its lines with `>` and nothing is matched past that (a known limit: read collapsed).
  - A gap whose plain text shows it is decided by `holdsIndented` alone, since the spaces after a `<br>` in a `normal` item can be exactly as many.
  - An empty line carries none, and two paragraphs in one block stand a blank line apart there. So they do where there is no indentation at all: a table cell, or the bare `<li>`s of a drag begun inside a list.
  - A block with no indentation of its own is matched line by line past the indentation of the element each line starts in (`blockWhitespace`'s `solids`, the element each solid character stands in, used only when its count is the text read's). _Why:_ a list, quote or definition in a cell is indented by Firefox though the cell is not, and taking that indentation after the blank line for the cell's own drawn spaces pasted four undrawn ones.
- **Each gap is split at its first line feed.**
  - What ends the line above is the collapsed reading's where a block ends there (Firefox writes a `<dd>`'s trailing space drawn or not), unless the whole gap matched by the rule before the split (`asBefore`), so nothing read right then is lost.
  - Within one block (`lineBlock`) it stands where the plain text holds exactly it.
  - The line below is matched from the line feed on.
  - _Why:_ judged whole, the one rode along with the other.
- **Table rows.** Firefox writes a whole row on one line.
  - A row whose first cell is empty or missed is placed at the start of the first line after the last match (`placeRow`).
  - A row's tabs are found by binary search over positions taken once per payload. _Why:_ a walk from a point that rows share crossed a long line once per row.
  - A cell after its row's first claims no lines. _Why:_ a flag's alt text in every first cell claimed rows × columns lines, and every block after the table missed.
  - Such a cell that misses is tried once more right after the next tab on its row's line (`nextCellStart`), which moves the row past that tab whatever its cells match, so one cell spelled differently costs the cells after it in the row nothing.
- **Lone spaces.**
  - Every block is asked about a lone space at its start, and about one that starts a line after a `<br>` or at a block inside it (`lineStart`), since Firefox writes no leading space it did not draw.
  - Known limit, the very start of a copy: a drag begun on the first letter of a block whose source starts with spaces (`<p>  Hello</p>`) writes them collapsed to one, which is pasted, because the two cannot be told apart: a drag begun after the period of `Sentence.  Next` writes the space it drew and selected as the same HTML and the same plain text.
  - Only a cell is asked about a lone space at its end: Firefox writes the one a pretty-printed `<li>` ends with whether it was drawn or not.

### Selection edges of a copy

The line break a drag crossed at either edge of a copy is not content (`dropSelectionEdges`).

- **An `Apple-interchange-newline` break that is the fragment's first or last leaf, however deep, is dropped**, with every element that held nothing else (whatever `white-space` the engine wrote on it; never a table's part). Each one that is such a leaf: WebKit on Linux ends a page range with two, one inside the page's wrapper and one after it.
- **A block at an edge whose subtree draws nothing is dropped** (`drawsNothing`: no text but collapsible whitespace, no `<br>`, picture or control). That is Firefox's emptied block: it keeps the inline elements and the indentation the block had, and can be a `<pre>` or a `<details>`. It is never decided by the plain text, whose leading newlines on a pretty-printed page are the source's, and never looked for inside a table.
- **Only one emptied block is dropped at each edge**, and at most eight interchange breaks (`MAX_INTERCHANGE_BREAKS`): a second empty block beside the first is a line the reader selected.
- **An end a ProseMirror copy's `data-pm-slice` marks closed keeps its empty blocks:** they are whole blocks the reader selected.
- **This is safe only because the writer marks every block `white-space`**, which keeps its empty paragraphs. Drop the mark and copied empty lines vanish at the edges.
- **A `<details>` anywhere on an open copy's start edge, with no summary of its own and something drawn, is read as a container.** It is a drag begun in its body, or WebKit's hoisted start tags of the closed ones a drag crossed.
  - "On the start edge" is the first element, its first child and so on down through any element: a page's wrapper, Chromium's `<slot>` and WebKit's content `<span>` around a nested one, and an editor's content `<div>` included. _Why:_ asking only the first element missed every wrapped FAQ.
  - `firstSummary` finds a summary in WebKit's content slot.
  - It is marked `HEADLESS_DETAILS` rather than unwrapped, so its content keeps the `white-space` the engine wrote on it and nothing is moved.

### Reading the editor's own view

A live-view block (`div.neditor-block[data-block-type]`) is read by `pushViewBlock` through the writer's own readers.

- **Every value is untrusted:** `isBlockType`, depth clamped, states `=== 'true'`, the callout icon one grapheme from the root's `data-callout-icon`, since the icon button is in no browser's copy. (The attribute is named so because an icon-font kit's stock `[data-icon]:before { content: attr(data-icon) }` drew a `data-icon` a second time.) A numbered item's number is its root's `data-list-number`, the number it is drawn with (the marker is a part, skipped), digits only, kept by `keepWrittenNumbers` as a Markdown list's: a copy of items 7 and 8 pastes as 7 and 8, and a number past `MAX_LIST_START` stays as text. The renderer rewrites it whenever the drawn number changes, a peer's change to nothing but a `start` included.
- **Only a wrapper shaped as the renderer draws it is a view block** (`viewBlockPart`): around its host, table or figure only whitespace and elements with a `neditor-` part class, none a block wrapper and none holding a host of its own, plus an equation's canonical picture beside a `math` host. One with other content, a second host, or an image whose own `<img>` is refused is read as ordinary markup.
- **`flushInline` runs only once the block is read.**
- **An edge view block whose text host draws nothing is dropped like any emptied edge block.** Its controls draw, so it has its own test, `isEmptiedViewBlock`.
  - Not a wrapper that holds more than a view block does (`drawnAround`), whose other content is read.
  - One with no host at all, the code block Chromium and WebKit leave at a drag's end, is judged by its wrapper.
  - Never a divider, table or image.
  - One that stays is never entered.

### Checklists, tables and pictures

- **A Google Docs checklist's box is decided at the picture, from the `<li>` around it** (`isControlPicture`, memoised per picture and item; `drawsCheckbox` is the condition), wherever the reader meets it. _Why:_ decided by a set only the list walk filled, a checklist in a table cell handed its box on as an image block and loaded it.
- **The readers bound their recursion** (`MAX_BLOCK_NESTING` 1,024, `MAX_LIST_NESTING` 256, `MAX_INLINE_NESTING` 2,048). Past a bound a subtree is read whole as text (`pushRemainder`), never dropped. `blocksFromHtml` returns depths as the HTML states them, uncapped: `normalizeDocument` is what clamps them, and `toMarkdown` clamps what it is handed (`clampDepths`). _Why:_ a paste into a code block is compared with `toMarkdown` of the blocks just read, and `<p data-neditor-depth="1000000000">` took seconds there and then threw.
- **`pushTable` places cells by the column they start in**, keeps a column only where a cell starts (the first 64), carries rowspans as column ranges that end with their row group (`groupEnds`), then hands the grid to `splitTableRows`, one block per grid.
- **Read content where it stands, then cut the parse.** A run of pasted inline content holding pictures is read in one parse, each picture written as an `IMAGE_ATOM`, and split at the atoms afterwards. A heading's or quote's own text drops the lines its pictures stood on alone the same way.
  - _Why:_ it used to be copied out piece by piece around each picture, and every piece lost a neighbour the walk judges it by (its table cell, inline box, flex item, `white-space`, the comment beside it), so the same words read apart without the picture and together with it. Four review rounds patched one lost neighbour each and exposed the next.
  - A sentinel the walk writes into text (`\uFDD0`–`\uFDD7`) must be one `collapseWhitespace` escapes, and every reader of it must tell the text's own character from the sentinel.

## Markdown

`toMarkdown` output is parsed again by `blocksFromMarkdown`, so anything emitted unescaped is silently reinterpreted: `2 * 3 * 4` came back italic with characters missing. Change one side and you must change the other.

- **A block shape the reader takes for something else than its text is stated once, in `input/block-syntax.ts`**, and asked by both sides: `frontMatterEnd`, `displayMathAt`, `calloutIconOf` / `calloutTypeOf`. The writer escapes a paragraph `displayMathAt` would take (`escapeDisplayMath`) and writes front matter between `---` only where `frontMatterEnd` reads it back.
- **Whether `\[…\]`, `$$…$$` in a line or a `---` block is prose is a guess, and the README states the guess** (`looksLikeTex`, `frontMatterEnd`). It must keep the text earlier versions wrote (`[level=info]`), price tiers (`$$-$$$`) and notes between two dividers, and take what chat assistants and Obsidian write (`\[ PV = nRT \]`, `date created:`). A rarer shape on the wrong side of it is a known limit: widening it for one takes another away. Its text is never lost either way.
- **A callout is read and written with all its quoted lines** (`calloutAt`, `calloutBlocks`): what is nested in it goes inside its quote, after an empty quoted line, which is what keeps the first child from being read as the callout's own text. A level of callout is a call of its own, bounded by `MAX_DEPTH`.
- **A title is lifted out of its line before the inline rules run** (`liftTitles`, `LINK_TITLE`), and written back as text wherever no link closed over it. _Why:_ the rules know a destination by holding no space.
- **Run text goes through `escapeMarkdownText`.**
- **`parseInlineMarkdown` matches rules against a projection** where escaped characters, and numeric references at a block's edges (which is where the writer puts edge whitespace), are replaced by a placeholder, so offsets stay aligned with the content.
- **A matched span's own text stays visible to the rules around it**, exactly as it does while typing. _Tried:_ making it opaque; pasted text stopped matching typed text.
- **The one exception is code, made on both sides at once.** The reader projects a code span away the moment it closes, and typing projects an existing code run the same way (`matchTypedInlineRule`), so a backtick inside code never pairs with one typed after it.
- **Nothing else closes while a backtick run is open behind it, or open where its closing delimiter starts**, typed or pasted (``*y `a*b` z*`` is emphasis around code).
- **An autolink, a `<code>` tag and a formula share the code span's precedence**, so the one that opened first wins. ``$5 use the `$` sign`` is a formula, typed or pasted; a code span typed whole inside a formula's TeX is made first and its backticks are lost.
- **A list is written tight only where every CommonMark reader still starts the item on that line** (`tightAfter`): after another list item, and only an item that may interrupt a paragraph (a bullet, a to-do, a numbered item that goes on with its list or opens at 1, never an empty one). After a paragraph nested under an item the line would be lazy continuation text. _Why:_ checked against commonmark and markdown-it on 60,000 random documents; a looser rule nests differently there.
- **A Markdown table needs its delimiter row at index 1, and only there.** A row of dashes anywhere else is content: `---` is a common "no value" placeholder. Lines that fail the check are not a table at all and are handed back as paragraphs, never consumed into nothing. _Why:_ treating it as alignment deleted a row.
- **A formula's TeX is written raw except for a `<` that could open a tag** (`untagged`: a letter, `/`, `!` or `?` after it) **and a `]` that could close a label** (a `(` or a `:` after it), which get a space after them. _Why:_ raw TeX was live HTML in any Markdown renderer without math (SECOUT-1), and `[text](javascript:…)` in it a link no source check saw (OUT-1). The reader keeps the space, registered as a known failure. The bound is CommonMark: a reader that takes `[a] (b)` for a link is not covered. Control characters are cleaned from TeX first (`normalizeInlineTex`, and again in `untagged`), or `<\u0001script>` passes the rule.
- **A bound on the reader is a bound on the writer.** `INLINE_SPAN_LIMIT` caps how far back a rule reaches. Any limit on one half of a round trip is a limit on both. _Why:_ the writer had no matching cap, so it emitted spans its own reader could never close and left the raw delimiters in the prose.
  - A marked run with no space or line break to cut at is cut by `unbrokenSplitPoint`, into adjacent pieces the reader merges back. Only a piece that ends at such a cut is written in HTML tags (two delimiter runs that touch are one), and the piece after it opens against that closing tag, written as any run.
  - A link is split only while a piece can carry `PIECE_FLOOR` characters of label beside its destination. Below that it is written whole (the registered long-link failure), which is what bounds the Markdown a link can write.

## Math

### A formula is an atom, and its TeX is the whole of it

- **An inline formula is one run, `{ text: MATH_ATOM, math: tex }`:** one character of offset whatever it draws, no marks, no link, never merged with a neighbour (`\alpha` beside `b` is not `\alphab`).
- **Its element is `contenteditable="false"` and carries the TeX in `data-neditor-math`.** `parseRichText` reads that attribute and never looks inside, which keeps renderer output, and any pasted math markup, out of the model.
- **What a renderer draws for a formula stays in a box of the editor's own.** `drawMath` puts an inline formula's drawing in a span of its own inside one more, `.neditor-math__drawn`, an inline-block under `contain: paint`; both previews are under it as well. Never `overflow` or layout or size containment on that span, which move or remove its baseline. Its side padding, taken back by an equal negative margin, is room for glyph ink past the box, and takes no press (`pointer-events: none` on the box, `auto` on the span in it, which holds the whole drawing, bare text too), or a click beside a formula opens its popover; its `max-width` counts that padding in because the editor sizes by the border box. _Why:_ with KaTeX's defaults a stored `\smash{\rlap{\kern-200em\rule[-200em]{400em}{400em}}}` painted an opaque box over the page around the editor (SUP-3). _Tried:_ the atom itself as the box: with that padding and negative margin on `.neditor-math`, Firefox put End and a click past a formula that ends its block in front of the formula (`math.spec.ts` M5b, M5d, V3). And a rule for whatever element the renderer hands back: Firefox applies no paint containment to a bare `<math>`.
- **Offsets count the element as one character.** `view/selection.ts` does it in a single walk, never through a Range's `toString()`, which counts the drawing. Any new offset code must do the same, or every caret after a formula lands hundreds of characters too far. A host's length or text compared with an offset is `hostLength` / `hostText`, never `textContent`, which holds the drawing.
- **A collapsed caret the browser leaves inside a formula's drawing is written back at its edge** by `#caretOutOfFormula` (a click just left of one that starts a block or line), only in an editable view and a host that holds focus. It runs on `selectionchange` while no pointer is down, and at `pointerup`; never under a held press.
- **A formula that ends a host's text is followed by an empty separator `<img>` and a filler `<br>`**, in a cell or a caption too, editable or not. _Why:_ without them Firefox dropped what was typed after it and WebKit put it in front.
- **A display equation is a `math` block whose content is its TeX, literal like a code block's.** `isLiteralType` is the test; `contentForType` is how anything enters one.

### Deleting around a formula

- **`Backspace` after a formula and `Delete` before one are taken model-first** (`#deleteFormula`), and a word deletion either way, the formula being the word. The separator is no text, so a deletion of it changes nothing the renderer sees. _Why:_ the first press deleted the separator and nothing else (Firefox's word deletion, nothing at all).
- **A character deletion whose target ranges reach past the formula, read in model offsets (`offsetAt`), is the browser's:** an IME taking back more than one character knows what it means. But only with no `Delete` / `Backspace` keydown before it (`#deleteKey`): Firefox's plain `Delete` before a formula that starts a block targets one character past it.
  - `#deleteKey` is rewritten by every keydown the editor hears and spent by the next `beforeinput`, any `keyup` on the root, or `focusout` on the root. _Why:_ a key released elsewhere has no `keyup` here, and a later keyless deletion was read as that key's.
- **`#deleteOne` takes a real Backspace or Delete model-first, one whole character, in three places:**
  1. At a line break a formula directly follows, from either side, a word deletion too: the break alone. _Why:_ the browsers took the formula with it, or the letter in front of it.
  2. With a formula's separator the next node in the key's direction (`#besideSeparator`). _Why:_ the browser deleted the image and nothing else, a swallowed key behind text typed after a trailing formula.
  3. A Delete whose target ranges all hold no character though one follows the caret (Firefox at a line start in front of bold, code or linked text).
- **A word deletion is the browser's everywhere but at such a break (the first place) and over a formula itself** (`#deleteFormula`). So are line deletions and deletions of a range beside a formula: only a character or word deletion at a collapsed caret is taken model-first. _Why:_ Firefox's, in mid-text, names the word past the formula too, and Alt+Backspace took it.
- **`dropPlaceholderBreak` removes a `<br>` directly before a formula where the collapsed caret stands** (`view/rich-dom.ts`, through `#dropPlaceholderBreak`), after any input that is not an insertion and at `compositionend`, before the host is read. It is the placeholder Chromium and WebKit leave where the only text between a line start and a renderer-drawn formula was deleted, which read as a line break nobody typed. Never the trailing filler, never a `<br>` elsewhere.
- _Tried:_ a separator drawn before a formula that follows a line break, restored after each browser edit. Rewriting the host after every browser edit took the block-end separator away once text was typed behind a trailing formula (the letter typed after End then landed before the formula in Firefox and WebKit).

### Rendering is the host's

- **Rendering goes through `renderMath`, and its output is view-only.** `@neditor/core` stays dependency-free: no typesetter is bundled, and without one the TeX is drawn as source.
- **A renderer is called with untrusted TeX and its string is assigned as HTML**, so the README tells hosts it must be safe for any input. A node it returns is inserted, not cloned; anything else it returns is treated as a throw; it is never called with empty TeX.
- **The equation popover's field is an `<input>`**, which strips line breaks from its value. TeX made from selected text goes through `normalizeInlineTex` before it is put there, so a break becomes a space (`\alpha`, break, `b` is not `\alphab`).
- **A display equation's picture lives outside its editing host**, so typing never reaches it. `Renderer.syncFromDom` redraws it, because typing does not render.

### A formula's TeX is written raw and read from the source

`$…$` holds TeX unescaped. `parseInlineMarkdown` takes it from the raw text between the dollars (`openSources`), not from the projection, where escapes have lost their backslashes and rules that fired inside the span have eaten their delimiters.

**Dollars.** A `$` in prose is escaped, so the only unescaped dollars the writer emits are formulas, plus:

- **In URLs**, an autolink's or a link destination's. An autolink is safe only because the writer refuses that spelling when a bare `$` follows in the block: a formula's, a code run's, a link destination's or another URL's (`dollarAfter` in `RunContext`, and `laterDollar` within a run).
- **In a code span**, where a `$` stays bare. Both the reader (as the span closes) and typing (`matchInlineRuleInRuns`) project it to `CODE_DOLLAR`, a barrier to a formula as the atom is, so it neither opens a formula nor doubles the opener of one written straight after it (`` `x$`$y$ ``). A `$` typed into a code run closes nothing.
- **The two barriers part in a link destination.** `CODE_DOLLAR` there is read back as `$`, while a real formula there makes no link. So the writer percent-encodes the atom in a link's destination, and `normalizeInlineTex` drops both barriers from TeX.

**Digits.** The reader follows Pandoc's rule that no digit follows a closing `$` (so `$5-$10` is a price). The writer spells a digit after a formula as a numeric reference. Typing refuses a closer with a digit already after the caret and, since it cannot see a character not yet typed, takes the formula back when a digit comes (`#takeBackFormula`, which withdraws its history entry rather than adding one). Only that digit takes it back: a press, a non-character key or a caret that moved leaves the formula standing.

**Escaped dollars.** `\$` inside TeX is TeX's literal dollar, typed as pasted: the closer and the opener ask `escapedAt` before refusing a `$` beside them as half of a `$$`, so `$5\$$` closes.

**Typing and pasting diverge, and that is documented rather than hidden.**

- The typing path cannot recover what an earlier rule took out of the text.
- No formula closes inside an open link destination whose label's `[`, or an autolink whose `<`, came before its `$`. One that opens inside the TeX is the TeX's: `$[0,1](x$)` and `$a<http://b$` are formulas, and `[Save $](https://a.test/?q=$)` is a link.
- Typing holds a labelled destination open in case its `)` is the next key, while the reader looks ahead along the line. So `[t](https://a.test/$y$ z` is a formula pasted and literal typed. An autolink has no such look ahead: `<https://a.test/$y$ z` stays text both ways.

**Links and formulas.**

- A link whose label is formulas alone is no link: a formula takes none, and the rule would take the URL with nothing left to carry it. The angled form refuses outright, so the plain rule does not retry from a `[` inside its URL that runs past the `>`, within `INLINE_SPAN_LIMIT` (a link closed whole inside the URL is read as one, as below).
- A link longer than `INLINE_SPAN_LIMIT`, in either form, is beyond every rule's reach, and so is its destination. The writer's own long link comes back as its text: a known failure, since a URL has no shorter spelling. The writer escapes `*`, `_`, `~` and `$` in its destination so that text survives.
- A link nested in a destination is read as a link first (outside an autolink still open, `<http(s)://` up to whitespace, where no link closes). When the outer one closes the inner one is lost: its brackets and URL drop out of the outer URL, its label stays. Foreign Markdown only: the writer escapes every `](` in a destination. A documented limit, not a rule to retry. _Tried:_ refusing it made the closed inner hinge hide the open outer destination and held links back while typing.
- Invalid TeX the `$` spelling cannot carry is in the known-failure registry; the HTML path carries it in an attribute.

## Floating UI

### Portals

- **Floating UI is portalled to the mount's root node** (`document.body` for an ordinary mount, the shadow root otherwise, or `portalContainer`). `portalContainer` defaults to the same root node the styles are injected into, and the stylesheet is injected into the portals' tree as well, because an explicit container can be a third tree again. _Why:_ the portals (seven now) were appended to `document.body`, which a shadow root's stylesheet does not reach: inside a shadow root every menu, toolbar and popover rendered with no tokens, no layout and no `position: fixed`.
- **A portal sits outside `.neditor`, so it inherits neither its custom properties nor its direction.** `#syncPortalDirection` copies `dir` across on focus and again as each portal opens.
- **Use `ui/portal.ts`.** It applies the `neditor-portal` class the theme tokens key off, and `positionPortal` measures the real element rather than estimating.
- **Never call `scrollIntoView` inside a fixed portal:** it scrolls the page to the portal's layout origin.
- **An event on a portal is the editor's own** (`#onOwnPortal`), never "outside". A `portalContainer` in the page around a frame puts the portals in an outer document, where the outer-document listeners hear them.
- **A portal cancels its own `mousedown`**, so a press on it does not blur the block (the menu and both toolbars). The four dialogs opt out, since they hold a field, and take `Escape` anywhere inside them, stopping the key before the editor sees it.
- **Constants.** Portals are `position: fixed` at `z-index: 1000`, `PORTAL_GAP_PX` (8) from their anchor and kept 8px inside the viewport's edges; `PORTAL_MIN_HEIGHT_PX` is 72.
- **Hover must not rebuild what it hovers.** Chromium and WebKit answer a node replaced under a resting pointer with another `mouseenter`, so a hover handler that re-renders its own list loops several times a second, and a click never lands because the element under the press is gone before the release. The slash menu's options are highlighted in place.

### Placing a portal

- **An anchor measured in the editor's window is lifted through the frames to the portal's own** (`setAnchorView`), by each frame's offset and its drawn-over-layout scale, since a `transform` or `zoom` around the frame scales everything inside it. This is for a `portalContainer` in the page around an iframe mount. WebKit under `zoom` is excepted, a documented limit.
- **Every portal chooses the side of its anchor by what the pages around the page it is drawn in show of it** (`setAnchorBand`, answered by `#frameBand(drawnIn)`), not by its own viewport, the frame's whole window, which a pane around the frame or a page's window shorter than the frame cuts. _Why:_ a toolbar above a range near the top of a pane around the frame was drawn where the pane hides it.
  - Only what clips the page the portal is drawn in counts. A portal a `portalContainer` puts in the page around the frame is `position: fixed` there, drawn over that page's panes and the frame alike, so neither cuts its band. _Why:_ cut by the pane, a slash menu went below its caret and past the window.
  - The band chooses the side and nothing else. Where neither side fits, it goes on the side more of it shows (above only where that does not cross the viewport's top), against the anchor and clamped to the portal's own viewport, never across its anchor. _Why:_ clamped into the band, a 320px slash menu with 200px of the frame on screen covered its own caret and hid the option Enter applies.
- **A portal that scrolls its own content** (`shrinks`: the slash menu only) with room on neither side and no band goes on the roomier side with an inline `max-height` for one placement (`PORTAL_MIN_HEIGHT_PX`; below that it goes over the anchor, cut to the viewport), so it neither covers its caret line nor leaves the viewport. Toolbars and dialogs are never cut. `positionPortal` releases the cut to measure and puts back the children's `scrollTop`, which Firefox and WebKit clamp.
- **Portals follow the ground scrolling under them** through `#handleViewportChange`. It listens in the capture phase on the document _and_ on every shadow root the editor is drawn inside, and, for an iframe mount, on every same-origin document around the frame and the shadow roots the frame is drawn in: a scroll inside a shadow tree is not composed, and the document never hears it.
  - It also answers the window's `resize` and the visual viewport's `resize` and `scroll` (a phone's keyboard, a pinch zoom). Only the editor's own window: a resize of a page around an iframe mount is not heard.
  - The shadow roots are climbed through the flat tree (`flatParent`: the `<slot>` an element is assigned to before its parent, so the shadow pane of an `<ion-content>` the editor is slotted into counts) and read once, at mount.
  - The clip climb (`clipChainOf`), the drag's auto-scroll (`#scrollTargets`) and these listeners climb the same flat tree; keep them in agreement.

### What "on screen" means

`#onScreen` clips against every scroller that clips the editor (`#visibleBand`), not just the nearest, and the window.

- **The climb (`clipChainOf`, through the flat tree) stops after a top-layer ancestor** (`:modal`, `:popover-open`), since the pane around a modal dialog clips nothing inside it, and after a `position: fixed` one fixed to the window.
- **It goes on from a fixed or an absolute one's containing block** (`containingBlockOf`): the browser's `offsetParent`, which a `transform`, `filter`, `will-change`, `contain` and the like make an ancestor of a fixed box, and which skips a scroller that is no containing block of an absolute one.
  - `offsetParent` never names an element in a shadow tree the box is slotted into, so those are asked by their style.
  - `<body>`, which it reports for an absolute box with no positioned ancestor, is one only when it is a containing block itself.
- **In an iframe mount it includes the windows of the pages around the frame and every scroller there that clips the frame** (a frame in a scrolling pane of the page: `#frameBand`), carried through each frame's offset and drawn scale (`frameMapping`, read as `liftAnchor` reads it, composed by `framesAround`). A frame whose window is not its content box is skipped rather than guessed. `#revealBox` steps out through the same mapping.
- **Drag auto-scroll still takes every scroller** (`#scrollTargets`), whose boxes in the pages around a frame map in by the same mapping, as does the pointer the frame moves under.
- **The slash menu and the format toolbar are judged by their caret or range** (`#selectionOnScreen`), never by a block that can outsize the window.

### Measuring a caret

- **A caret's own box is not to be trusted at a line start.** Chromium gives one on an empty line none; Firefox gives one just after any line break a box on the line above. `selectionBox` measures a caret by the character at its offset, the line break included (every engine draws that on the caret's own line), then the trailing filler `<br>`, and only then its own box. _Why:_ without that, F10 fell back to the cell and scrolled the caret away. _Tried:_ estimated from the text before a run of blank lines, by the glyph's height rather than the line's, it drifted 6px a line.
- **At a soft wrap both lines are measured** (`selectionBoxes`): the caret may be drawn at the end of the upper line (a click right of a line's end) while the character at its offset is on the lower one. The toolbar is anchored clear of both lines, and the slash menu and format toolbar stay while either is on screen.
- **The browser is asked which line only by the keys that move the caret or bring it into view:** the arrows, F10 and the Escape back from its toolbar (`#tallSelectionView`, which judges the caret by the line it is drawn on).
  - _Why by the drawn line:_ judged by either, a caret drawn on the line just out of sight never came back while the other showed.
  - F10 notes the side so that Escape puts the caret back on it (`placeCaretOnLine`). _Why:_ set by offset it is drawn on the lower line, and a caret on the window's last line scrolled 400px.
  - Never from `selectionchange`, a scroll or a pointer: its `Selection.modify` moves the caret. _Why:_ asked from the `selectionchange` that draws the toolbar, it reset the column the browser keeps for ↑/↓ (Shift+↓ after ↑ stopped short), and Firefox scrolled the page on a triple-click.

### Popovers have owners

The link, equation, icon and image popovers are `role="dialog"` portals: they render outside the editor root and take focus away from it, so no listener on the root ever hears that the user moved on. (Nothing was calling the `contains` methods they already had.)

- **Dismissal is driven from the document.** `#handleDocumentPointerDown` closes every open popover the pointer landed outside of, without restoring focus, because the pointer is placing it itself. The slash menu is in `#openPopovers` too, for the outside press only.
  - Known limit: on the editor's own document this listener is bubble-phase (the outer documents' is capture), so a page that stops `pointerdown` on the element pressed leaves popovers open until focus moves. It also resets gesture flags after the root's own handlers have run, so moving it to the capture phase is a change of order, not of registration.
- **Leaving by keyboard is the same choice.** `#handleDocumentFocusIn` closes each of the four dialogs when focus _arrives_ outside it. Where focus lands, not where it left: Tab off the end of the page and a window switch both blur with no `relatedTarget`, and only the first is leaving.
- **An iframe mount listens on the pages around it too.** Its own document hears nothing of the page around the frame, so the same two events are also listened to on every same-origin document above it (`#outerDocuments`), ignoring those aimed at the frame element itself, which is how focus comes back in.
- **Closing a popover hands the caret back to the block it was opened from, so "is one open" is never the question to ask.** Every entry from `#openPopovers()` also answers `ownedBy`, down to the table cell, and Escape dismisses only the popover its own editing host opened. _Why:_ asking the global question let an Escape in an unrelated block teleport the caret across the document.
- **The focused dialogs follow their anchor on a scroll**, the equation popover among them. One the reader has left is closed by a scroll or a resize, and focus stays where they took it; one whose anchor is gone hands the caret back to its block. _Why:_ closed on a scroll, the TeX being typed went into the prose.
- **Every path that replaces the document closes all seven portals** (`setDocument`, `setEditable(false)`, undo and redo each keep their own list): add a new portal to each.

### Toolbars and focus

The same two document events also hide the format and table toolbars, which come back on focus-in (`#handleToolbarFocusIn`).

- **The format toolbar is drawn only while its range's host holds focus.** A range can be put there from outside: Firefox's Quick Find selects its match with focus left in the find bar, and the toolbar was drawn over the page. Its own buttons keep focus in the host, since the portal cancels their mousedown.
- **The table toolbar is drawn only while its cell holds focus, or while it holds focus itself.**
- **A range has one toolbar.** The table toolbar is hidden while the format toolbar is drawn for a range, in every engine; F10 is the keyboard's way to the other.
- **With only the caret in the cell, the table toolbar is the format toolbar's sibling:** hidden once the cell leaves the screen (`#onScreen`), and drawn again when a scroll brings the cell back with the caret still in it (`#tableToolbarScrolledAway`).
- **Leaving the table toolbar is heard on its own `focusout`** (`#handleToolbarFocusOut`), since the root's has already run. Focus going back into a shadow-mounted cell from a portal in the body is retargeted to the host, reads as leaving, and the cell's own focus-in draws the toolbar again.

### F10 and the table toolbar

F10, unmodified only (Shift+F10 is the context menu), draws the table toolbar for its cell and moves focus in, noting the cell's selection so Escape can put it back (`#activeCell.selection`).

- **While it is operated, a scroll still re-places it against that cell**, even once the cell is out of sight. Hiding it would drop its focus on the page, and a scroll is not a choice of where to go.
- **F10 with any of the cell out of sight brings it to the middle of its nearest scroller that clips it first** (`#centreInScroller`), and reveals the rest nearest. _Why measured:_ `scrollIntoView({ block: 'center' })` centred it in every ancestor and moved the page.
  - It only reveals it when the clip climb ends at a window-fixed or top-layer panel with no scroller inside it, whose pane behind it moved while the cell stayed.
- **A cell taller than the visible band is never wholly on screen, so there the selection is judged instead** (`#tallSelectionView`). A caret wholly on screen, or a range any of which is, moves nothing (a range taller than the window is never wholly on screen either). Otherwise the caret, or the range's focus end, is centred; never the cell's middle.
- **The Escape back from the toolbar judges the restored selection the same way** instead of revealing the whole cell (which lined up the cell's edge), and takes the selection out before its `focus()`, which WebKit otherwise reveals whatever `preventScroll` says.
- **The toolbar's anchor, the row, gives way to the caret's line when the row is taller than the band:** a range's when it fits, else its focus end's.
- **The room the table needs above or below is measured where the toolbar can be drawn** (`#drawArea`): the visual viewport of the page it is drawn in, cut by the pages around that page (`#frameBand`), never by a scroller around the editor, which does not clip a portal.
  - It is measured in the frame's pixels, through the frame's offset and the scale it is drawn at, so the toolbar's own height and gap, measured in the page it is drawn in, are carried in at that scale.
  - It is asked exactly as `positionPortal` asks: the toolbar and its gap with no margin (`#tableToolbarRoom`, which `#placeAfterBreak` leaves over the caret's line too).
  - _Why:_ measured inside a scroller, a table filling a pane got a row's toolbar over its own rows. Compared unscaled, a frame at `scale(0.5)` anchored a toolbar to a table it had no room beside, and the clamp drew it over the caret's row. Measured in an iframe mount's own window, a row taller than the page's window but not the frame's anchored a toolbar drawn below the page's window.

### Placing a caret the editor writes

- **A line break the editor writes into the model itself** (Enter in a cell or a code block, Shift+Enter) places the caret through `#placeAfterBreak`. In a host taller than the band it reveals the caret's line the least way (`#revealBox`, with room over it for the table toolbar) instead of the host. _Why:_ `block: 'nearest'` does nothing for an element that covers the window, and with the host's top on screen it lined that top up.
- **A letter or a rule the editor writes itself while the reader types** places its caret through `#caretAfterTyping`: no host is revealed, only the caret, and only where it is off screen (`#revealPlacedCaret`), as the browser's own letter leaves it. The write sites are the armed branch of `#handleBeforeInput` (which is the first letter after every line break), `#typeOver` and `#tryInlineRule`. _Why:_ revealed, a block taller than the window with an edge on screen jumped by that edge's distance from the window's on such a letter; placed without being shown (`#caretInPlace`), a link typed on past the window's last line left the page behind.
- **Every other placement still reveals its host** (`#placeRange`: `focus`, `focusRange`, undo, the arrows). _Tried:_ a rule that showed the selection instead in a host too tall to be seen whole was taken out, since each mount (a pane showing a strip, a frame taller than its window) and each range height needed its own case.

### `setDocument` and the panels

- **A host's `setDocument` closes every panel without moving focus.** One that held focus leaves it on the page, outside the editor, on purpose: the keys still on their way were meant for the panel. _Why:_ handed back to the block with the panel's range selected they overwrote the document (a URL typed into the link editor replaced the text it was for).
- **A selection one of the editor's own panels left in a host goes too**, before anything reads it, since WebKit types into it with focus on `<body>`. The panel's control is blurred, since WebKit leaves focus on a hidden button.
- **Only the editor's own panels.** A host's own toolbar button holds focus while it acts on the reader's selection. _Why:_ dropping the selection for any focus outside the editor made it bold nothing.
- **Toolbars for a caret or a range that survived in the host still holding focus are drawn again:** only one that was showing, and the format toolbar only while its range is on screen. _Why:_ re-synced from the selection alone, the toolbar Escape had dismissed came back with every peer's update, and Escape never got past it to the way out.
- **That draw is the only one** (`#redrawToolbars`, which `setEditable(true)` asks the same way, with the toolbars showing at the lock).

### The editor's own selection writes

A selection the editor writes back itself (the carry, the unlock) is noted (`#ownSelection`), and neither the `selectionchange` that write queues nor the focus it gives the host draws anything for it. _Why:_ answered as the reader's, they drew the dismissed toolbar again after every peer's edit to the reader's _own_ block, and drew one at the window's edge for a range scrolled or pushed out of sight (R13-PTR-1, -2).

- **The note stands for exactly one event.** Every write measured causes one `selectionchange` in every engine: in place, into a replaced host, an unlock in the same task or later. The first one handled spends it, matching or not. An edit, an undo or a redo (`#applyBlocks`) and a caret the editor places (`#placeFocus`) end it too, should a write's event ever not come (none measured). _Why:_ kept until the selection changed, it outlived its event and swallowed the toolbar for the range an undo after ⌘B restored (R13-RV-PTR-1).
- **A write is never noted over a change of the reader's still on its way.** `#handleSelectionChange` records what each event found (`#handledSelection`), and a live selection that differs from it before the write (`#selectionChangePending`) is the reader's move, whose event the browser coalesces with the write's. A lock with such a change pending counts the toolbar as showing. _Why:_ noted, the toolbar for a range the reader had just made never came (R13-RV-PTR-2).
- **The editor's own writes and the lock's own change of the selection count as handled** (`#selectionHandledHere`), so a second update in the same task, or WebKit dropping the selection when the lock blurs the block, is not taken for the reader.
- **Only the document's own `selectionchange` events are answered.** Chromium fires `selectionchange` at an `<input>` or `<textarea>` whose value script sets (Firefox and WebKit at one the reader types in), and it bubbles to the document. Every engine fires the editor's own at the document, in every mount. _Why:_ taken for the reader's, it drew the dismissed toolbar when a page updated a title, or spent a carry's note before the write's own event (R13-RV2-PTR-1).
  - Known limit: a field inside the editor's own shadow root. Chromium dispatches its events at the document too.

## Read-only and destroyed

`editable: false` and `destroy()` are contracts, not hints, and one predicate answers both.

- **Reaching a control is not permission to write.** The renderer keeps drawing its controls in a read-only view (the chevron and the checkbox are focusable precisely so a keyboard reader can reach them). _Why:_ `toggleCollapsed` still committed, fired `change` for a persistence layer to write back as the author's revision, and lit up `canUndo` in a document nobody could edit.
- **`#canEdit()` asks both questions in one place:** editable, and not destroyed.
- **`#render` is the only place views are built, so it is the only place that has to refuse.** _Why:_ a `setDocument` after teardown otherwise put contenteditable hosts back into a root with no listeners and no `neditor` class, and the second `destroy()` returns early, so nothing could remove them again.
- **Ask the whole question every sibling asks.** `setBlockType` omitted `#canEdit()`, `#travel` asked `#editable` without `!#destroyed`, and `setDocument` closed the block selection but none of the popovers that `#travel` and `setEditable` both close. Each was one path in a family that had agreed on the answer everywhere else.

## Accessibility

- **Never put an ARIA role on a block's content element.** The tag is chosen for its semantics (`h1`, `blockquote`, `code`); `role="textbox"` would win over it and erase heading and quote navigation for every screen reader. `contenteditable` already exposes an editable field on top of the element's own role. Same for `aria-multiline`: Shift+Enter really does insert a newline.
  - The one exception is bounded in time: while the slash menu is open, its host is the `role="combobox"` that owns the listbox (`#describeSlashMenu`), and `#closeSlashMenu` takes the role and its `aria-*` away again.
- **Only the public `setBlockType` announces a type change** (`changedTo`). The slash menu and the Markdown rules announce nothing: the reader chose the option they heard, or typed the shortcut.
- **ARIA that a role does not permit is not an accessibility feature.** `aria-selected` on a role-less block `<div>` is dropped by browsers, so it announced nothing while looking like coverage. Giving the block a role that carries it would displace the heading and list semantics the content element exists to provide, the same trade that made `role="textbox"` wrong. Announce through the live region instead.
- **The live region is `user-select: none`**, except while `data-selecting` makes the blocks' text unselectable, when it is the one place in the editor WebKit's own caret under a held drag can go. _Why:_ the region is text in the root, so a range drawn in the page across the editor took in its last sentence and Chromium's Mod+C copied it. Unselectable during a drag too, WebKit's caret went to the page after the editor or a second editor's first block, and a read-only Shift+click extended from there over every block (round 14).
- **A control is an offer, and an offer that cannot be taken is a lie.**
  - A `<button>` wrapped around an `<img>` is the sharp version: `button` makes its children presentational and an author `aria-label` beats name-from-content, so the alt text the image popover carefully collects was never announced to anyone. The picture is a sibling with the trigger laid over it.
  - Read-only, the image trigger is `disabled` rather than left as a tab stop that answers with silence, and an empty image's "Add an image" button is not drawn at all, because a disabled prompt is still an authoring prompt.
  - A read-only to-do's checkbox stays a focusable `role="checkbox"`, since it is the to-do's state, and says `aria-readonly="true"`.
  - A table wider than a read-only view is a tab stop and a named region (`labels.tableScrollRegion`) only while it overflows, since nothing inside it can take focus and WebKit never stops on a scroller.
- **The complement of a hand-written list is unbounded.** Naming the elements that _do_ have an implicit ARIA role, so as to skip them, stamped `role="group"` onto every tag absent from the set (`<td>`, `<dd>`, `<p>`, `<summary>`), destroying real semantics on each. Naming the generic ones instead had withheld it from custom elements. A rule has to state its own predicate; "everything except this list I thought of" is not one.

## Embedding: shadow roots, frames and Safari

- **Never brand-check DOM values with `instanceof`.** The editor is mounted into foreign documents on purpose (iframes, shadow roots); `instanceof Node` compares against the script's own realm and silently rejects perfectly valid nodes. Use the duck-typed helpers in `util/dom.ts`.
- **A closed shadow root can only be reached from inside it.** `host.shadowRoot` is null for one, so anything that walks into shadow trees from what a hit test or `activeElement` answered stops at the first closed root. Start from a node known to be inside (`getRootNode()`, asked with `isShadowRoot` from `util/dom.ts`) and climb out through each root's `host` instead. The e2e harness mounts `?mount=closed` and `?mount=nested` (an open root inside a closed one) for this; no locator sees into them, so a test reaches the DOM through `editor.element`.
- **Safari's selection does not see into a shadow root, in either direction.** There is no `ShadowRoot.getSelection`, the document's selection is retargeted to the host's parent, and `addRange` with a range inside the shadow tree is dropped without a word, the next keystroke with it. Never read `document.getSelection()` or call `addRange` directly.
  - **Every caret read goes through `readSelection`**, which falls back to `getComposedRanges`.
    - A composed range has no direction, so the selection's own is asked. Where that says "none", as WebKit's does for a selection a mouse made, the reading is marked `undirected`: its anchor is only the range's start, and a caller that needs the true one asks something else, as `#anchorEndOf` asks the press.
    - A selection whose ends the page cannot touch (Firefox's Quick Find keeps it in the find bar) is read as none, rather than throwing from `selectionchange`.
    - An offset past its node's end is clamped to that end. _Why:_ WebKit went on reporting `DIV:4` after a render left the block one child, and `setDocument` threw `IndexSizeError` after drawing, as did every keystroke after it.
    - The clamped position is written back only into a host that holds focus in its own tree. _Why:_ setting a selection inside a contenteditable focuses it in every engine, and a peer's `setDocument` pulled focus from a page button or the table toolbar into the block the reader had left, where their typing landed.
    - `offsetOf` clamps too, for any caller's offset.
  - **Every caret write goes through `setBaseAndExtent`:** `setSelectionRange`, or the writable view `selectionFor` returns. (`setSelectionRange` keeps the one `addRange` call in `src`, a fallback for a `Selection` with no `setBaseAndExtent`.)

## Styles

- **Styles live as a string in `src/styles.ts` and are injected at runtime.** This is what lets the package work with no CSS loader. Theme through the custom properties on `.neditor`.
- **Only the main entry carries the string.** `editor.ts` never imports `styles.ts`: the entry hands the constructor its injector (`StyleInjector`), and `@neditor/core/unstyled` hands it none. `emit-css.mjs` fails the build if any other output file holds the stylesheet. _Why:_ `injectStyles: false` stopped the injection but every host still downloaded the string.
- **The string's CSS comments are the source's record, not the product's.** The build strips them (`scripts/strip-css-comments.ts`, a `vp pack` plugin), and `emit-css.mjs` fails the build if `dist` still has one. Write reasons as CSS comments in the string freely. _Why:_ a minifier never enters a string, so they were 7.4 KB of the stylesheet's 11.9 KB gzipped, in every bundle.
- **The dark token blocks are held at `.neditor`'s own specificity by `:where()`**, so a host's `.neditor { --neditor-* }` rule, which comes after the injected sheet, wins in every theme.
- **The JavaScript ships minified, comments stripped** (`minify` in `vite.config.ts`); `emit-css.mjs` fails the build on any non-legal comment in `dist/*.{mjs,cjs}` (the quoted `image/*` of the file picker's `accept` is not one). _Why:_ 7,500 comment lines made the CDN path 292 KB gzipped against 96 KB.
- **The library stylesheet goes _first_ in its container**, because it is a default and the page overrides it.
- **A widget that flips its own ink has to own the ground it flips it onto.** _Why:_ the dark theme redefined every foreground and left `--neditor-surface` transparent, so on an ordinary light-only host page the whole document rendered at 1.00:1.
- **CSS custom properties fail whole, not in part.** `calc(var(--gutter) + depth * var(--indent))` is dropped entirely when a host sets the gutter to a unitless `0`: the invalidity appears only after substitution, so the whole declaration goes, not the term. Keep separately-settable tokens in separate declarations.

## Working practice

These came out of fixing 64 audited defects and the review rounds since. Most were violated in several places at once, so they are stated as rules rather than as notes about one call site.

### Tests

- **Timing tests go through `src/test-timing.ts`** (`growth`, `growthOf`, `ratioOf`), which time the thread's CPU, never `performance.now()` or a fixed budget. The one budget is `parse-safety.test.ts`'s, in CPU time (`now`): unfixed, that defect is exponential, and a ratio between two sizes would not finish. _Why:_ wall-clock ratios under load failed 7 to 12 linear tests a run.
- **A test that passes with the code removed is worse than no test.** Every fix here was mutation-checked: revert the change, watch the test fail, restore it. _Why:_ two previous tests asserted a literal against itself and could not distinguish a working feature from a deleted one.
- **A test written from a paraphrase measures the paraphrase.** Take the literal scenario from the finding, then mutate the fix and watch the test fail. _Why:_ the undo-after-composition test placed no caret, so it measured a composition that began in the block it was comparing against; the caret-after-undo test used a delete where the finding used a move, and the delete restores a caret of its own. Both passed with their fix reverted.
- **Ask whether the environment can even observe the thing.** happy-dom does not implement the newline-after-`<pre>` rule (HTML tree construction drops one newline after `<pre>`), keeps a selection in an element regardless of focus, and computes no layout. Where the test environment cannot see the defect, check the real browser and pin the artifact (the emitted markup, the declaration file, the stylesheet text), not the behaviour, and say in the test why that is what is being asserted. _Why:_ four of five behavioural tests for the `<pre>` rule passed with the fix reverted, and only the assertion on the emitted markup caught it.
- **Write the test before the fix when the fix is a retry.** _Why:_ three attempts on the code-block paste rule and three on the mount role each shipped a new defect. On the fourth the tests were written first from the findings' literal inputs: nineteen failed, the fixes made them pass, and reverting each fix failed them again. That is the order that would have stopped attempts two and three.
- **Call a check exact only when it cannot be satisfied by accident.** _Why:_ `toMarkdown(parsed) === plain` was described in its own commit message as "exact rather than a guess". With no HTML in the payload, `parsed` comes from parsing that same plain text, so the comparison is a round trip against itself and true for anything Markdown-shaped. The test that should have caught it asserted the right invariant with an input that happened not to exercise it.

### Changes

- **A fix generalised past its evidence takes away the case that was already right.** Fix the case you measured; check what the wider rule costs before taking it. _Why:_ "text/plain is Markdown when we wrote it" became "prefer the parsed text wherever there is HTML", which broke pasting from every other application. The same shape appears in the emit removed because it fired twice, in the composition flag cleared whether or not its host had gone, and in `role="group"` written wherever there was no role attribute.
- **The change nobody asked for is the one to review hardest.** _Why:_ the read-only toggle expansion came from a finding one of its two verifiers called "not a defect at any severity". It was built anyway, on the strength of the underlying complaint, and it produced three of the sixteen regressions in a 23-commit range, more than any other single change.
- **A comment that inverts the code is a defect, not an untidiness.** The rationale for most decisions here lives only in prose, so a stale docstring is the whole record being wrong. When a fix moves an invariant, move the sentence that explains it. _Why:_ `index.ts` told a reader `CellCoords` was derived off the method and deliberately not re-exported, and recommended the exact change that had already been made because deriving it was broken from outside. Two escape sets likewise still claimed to hold the toggle triangles that had been taken out of them. Behaviour was right in all three; the executable guards held.
