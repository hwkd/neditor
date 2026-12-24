# @neditor/core

A block-based rich-text editor in vanilla JavaScript. No framework, no runtime
dependencies, no build step required on your side.

**Try it in the browser: <https://hwkd.github.io/neditor/>**

```bash
pnpm add @neditor/core
```

## Browser support

**Chrome/Edge 92+, Firefox 90+, Safari 16.4+.** Node 18+ for the headless
serializers.

The build targets ES2022 and ships untranspiled, so this is a hard floor rather
than a recommendation. Two things set it:

- `Array.prototype.at()` — Chrome 92, Firefox 90, Safari 15.4.
- **RegExp lookbehind** in the Markdown table splitter, the italic input
  rules and the autolink input rule — Safari 16.4. This one is a parse-time
  `SyntaxError`, so on an older Safari the whole bundle fails to load, not just
  those code paths. To go back further, transpile the package or rewrite those
  four patterns with capture groups.

These floors are derived from the language features the build uses; they are
not tested. The end-to-end suite (`apps/e2e`) runs in current Chromium,
Firefox and WebKit only, so an older engine above the floor is supported in
principle but unverified.

**`Intl.Segmenter` is feature-detected.** It takes the first grapheme of a
callout icon, keeps a caret or range the editor writes off the middle of a
character (carrying one over a peer's `setDocument`, for one), and finds the
word a double-click drag reaches. Without it (Firefox below 125): an icon keeps
its whole first line instead of cutting an emoji in half, those carets are kept
only off the middle of a surrogate pair, and a drag that began on a word goes
on by character.

**A shadow-root mount needs Safari 17.** Safari has no
`ShadowRoot.getSelection()`, and its document selection is retargeted to the
shadow host, so the editor reads the caret inside a shadow tree through
`Selection.getComposedRanges()`, which Safari ships from 17. On Safari 16.4–16.x
an editor mounted in a shadow root cannot see its own caret: input rules never
fire and `Enter` splits at the start of the block. Mounts in the light DOM or in
an iframe are unaffected, and Chrome and Firefox need nothing extra.

### Page setups

Pointer, keyboard and selection behaviour is built and tested with real input
for pages where:

- the editor's own pointer, key, focus and selection events reach it: a page
  that cancels them or stops their propagation before the editor hears them
  can leave a gesture or a guard open;
- one editor holds the reader's selection at a time: several editors on a page
  work, but a selection or gesture carried from one into another is not
  specified;
- the editor and its frame are drawn at their layout size: under a `transform`
  or `zoom` around them, pointer placement is best effort, and WebKit's `zoom`
  is not measured at all;
- `setDocument` and `setEditable` arrive between the reader's gestures, or
  during a text drag, which goes on (see
  [A drag while the document updates](#a-drag-while-the-document-updates)). A lock, reorder
  or page overlay that arrives while a press is still held ends or holds the
  gesture, and how beyond that is not specified.

Outside these, behaviour that cannot lose or change the reader's content is a
known limit rather than a bug.

### TypeScript

**TypeScript 4.7+** if you consume the types. The package ships `.d.mts` and
`.d.cts` and points at them through `exports`; a compiler older than that
understands neither the extensions nor the map, so it reports the package as
untyped rather than as mistyped. This is the same kind of floor as the one
above: there is no compatibility copy of the declarations, and no
`typesVersions` fallback for the `./model` subpath either.

[`arethetypeswrong`](https://arethetypeswrong.github.io) reports two expected
failures for this package:

- `./model` does not resolve under `node10`, which is the floor above stated
  as a matrix cell. The main entry only resolves there because its `main` and
  `types` fields happen to predate the map.
- `./unstyled` does not resolve under `node10` either, for the same reason.
- `./styles.css` does not resolve as types under any setting, because it is a
  stylesheet: import it through a bundler that understands CSS, or read the
  file.

The main entry's declarations open with `/// <reference lib="dom" />`, because
its public types name `HTMLElement`, `ShadowRoot`, `Document`, `Node` and
`DocumentFragment`. A `tsconfig` without `"dom"` in `lib` therefore typechecks
the package without having to add it.

That directive is infectious, and deliberately so: it pulls `lib.dom` into the
importing program, and nothing on the consumer's side can suppress it
(`skipLibCheck` hides errors inside the declarations but does not stop the lib
from being injected). On a runtime whose own globals conflict with the DOM's,
a Cloudflare Worker being the clear case, importing the main entry breaks the
build, and the errors are reported against your own lines while naming nothing
from this package.

### The DOM-free entry

```ts
import { blocksFromMarkdown, normalizeDocument, toMarkdown } from '@neditor/core/model';

const doc = normalizeDocument({ blocks: blocksFromMarkdown('# Title\n\nBody') });
const markdown = toMarkdown(doc);
```

`@neditor/core/model` is the document without the editor: the block model, rich
text, tables, history types, the Markdown reader and writer, the input rules,
the URL sanitisers and `validateDocument`. Use it from a worker, an edge function, a server rendering
stored documents, or a build step; use the main entry wherever there is a DOM
to mount into.

Its declarations name no DOM type and reach no declaration that asks for one.
`scripts/check-dts.mjs` compiles a consumer against the packed tarball with
`lib: ["es2022"]`, no `dom`, and `skipLibCheck` off, and then walks everything
those declarations import to prove none of them requests it.

It does not export `NEDITOR_STYLES`. That constant lives beside `injectStyles`,
whose signature names `Document | ShadowRoot | Element`, and re-exporting its
neighbour dragged that declaration into the entry's shared chunk. A server that
wants the stylesheet reads the `dist/styles.css` the package already ships.

## Usage

```js
import { createEditor } from '@neditor/core';

const editor = createEditor({
  element: '#editor',
  autofocus: true,
  onChange: (doc) => {
    localStorage.setItem('doc', JSON.stringify(doc));
  },
});
```

```html
<div id="editor"></div>
```

That is the whole setup. Styles are injected on mount, so there is no stylesheet
to import and no CSS loader to configure.

### Loading the stylesheet yourself

```js
import '@neditor/core/styles.css';
import { createEditor } from '@neditor/core/unstyled';

const editor = createEditor({ element: '#editor' });
```

`@neditor/core/unstyled` exports everything the main entry does except
`NEDITOR_STYLES` and `injectStyles`, and its editor never injects. Use it when
the page loads `@neditor/core/styles.css` (or a stylesheet of its own), for
instance under a `style-src` policy that refuses injected `<style>` elements.
`injectStyles: false` on the main entry stops the injection but not the
download: the editor still holds the stylesheet string, about 5 KB gzipped,
which only this entry leaves out of the bundle. `injectStyles: true` throws
here, before anything is mounted, rather than draw an editor with no styles.

The two entries have the same editor methods and the same `NEditor` type, so
code written against one takes an editor made by the other. `instanceof` is per
entry: an editor is an instance of the `NEditor` of the entry that made it.

Mount into an empty element. The editor does not clear it: anything already
inside stays there, drawn between the blocks, and is what `destroy()` leaves
behind.

Because it is plain DOM, it drops into anything: React (`useEffect` + a ref),
Vue (`onMounted`), Svelte (`onMount`), Astro (a `<script>` tag), or a bare HTML
page over a CDN. Call `destroy()` when the host component unmounts.

### From a CDN

Use a full path to `dist/index.mjs`, pinned to an exact version:

```html
<script type="module">
  import { createEditor } from 'https://cdn.jsdelivr.net/npm/@neditor/core@0.4.0/dist/index.mjs';
  createEditor({ element: '#editor' });
</script>
```

Pin the exact version. A URL with no version or with a range (`@0`, `@latest`)
runs whatever is published next, in your page, on the day it is published.

Keep the path ending in `/dist/index.mjs`. The ESM build is code split:
`index.mjs` imports sibling chunks such as `./editor-*.mjs`. jsDelivr serves a
bare package URL with a 200 rather than a redirect, so the relative specifier
resolves against `/npm/@neditor/` and the chunk 404s. unpkg's
`https://unpkg.com/@neditor/core@0.4.0/dist/index.mjs` works the same way.
jsDelivr's `/+esm` is a bundle jsDelivr builds itself, not the published
files.

To check the files' bytes as well (Subresource Integrity), the browser needs a
hash for every file the page loads, the chunks included: an `integrity`
attribute on the `<script>` covers only that script. List each file of the
version's `dist/` that the page imports (`index.mjs` and the chunks it names)
in an import map's `integrity` map; jsDelivr lists a SHA-256 for each file
(written `sha256-…`). Or host the files yourself. A browser without import-map integrity loads them
unchecked.

## Options

| Option            | Type                                         | Default                  | Description                                                                                      |
| ----------------- | -------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------ |
| `element`         | `HTMLElement \| string`                      | —                        | Mount point, or a selector. Required.                                                            |
| `doc`             | `NEditorDocument`                            | one empty paragraph      | Initial content.                                                                                 |
| `editable`        | `boolean`                                    | `true`                   | Set `false` for a read-only view.                                                                |
| `autofocus`       | `boolean`                                    | `false`                  | Focus the first block that can hold a caret, on mount.                                           |
| `injectStyles`    | `boolean`                                    | `true`                   | Set `false` to supply your own CSS. `@neditor/core/unstyled` never injects and throws on `true`. |
| `theme`           | `'light' \| 'dark' \| 'auto'`                | `'auto'`                 | `auto` follows `prefers-color-scheme`.                                                           |
| `toolbar`         | `boolean`                                    | `true`                   | Set `false` to suppress the selection toolbar.²                                                  |
| `historyLimit`    | `number`                                     | `200`                    | Undo steps retained; at least 1, so `0` keeps one.¹                                              |
| `dragHandles`     | `boolean`                                    | `true`                   | Set `false` to suppress the hover gutter.²                                                       |
| `onChange`        | `(doc) => void`                              | —                        | Shorthand for `editor.on('change', …)`.                                                          |
| `onError`         | `(error) => void`                            | `console.error`          | Called when one of your listeners or hooks throws.                                               |
| `label`           | `string`                                     | `'Rich text editor'`     | Accessible name. Ignored if the element already has one.³                                        |
| `labels`          | `Partial<NEditorLabels>`                     | English                  | Accessible names, placeholders, menu entries, announcements.                                     |
| `portalContainer` | `HTMLElement \| ShadowRoot`                  | the mount's root         | Where the floating UI goes. See [Floating panels](#floating-panels).                             |
| `styleNonce`      | `string`                                     | —                        | `nonce` for the injected `<style>`, for a strict `style-src`.                                    |
| `renderMath`      | `(tex, { displayMode }) => string \| Node`   | —                        | Draws TeX. See [Math](#math). Without it, TeX is shown as source.                                |
| `highlightCode`   | `(code, { language }) => CodeToken[]`        | —                        | Colours code blocks. See [Highlighting](#highlighting).                                          |
| `codeLanguages`   | `(string \| { value, label })[]`             | `DEFAULT_CODE_LANGUAGES` | What a code block's language picker offers; `[]` draws none. See [Code blocks](#code-blocks).    |
| `uploadImage`     | `(file) => Promise<string \| { src, alt? }>` | —                        | Stores an image file and answers its URL. See [Uploading](#uploading).                           |
| `onFiles`         | `(files, context) => boolean \| void`        | —                        | Offered a paste's or a drop's files. See [Files](#files).                                        |
| `onKeyDown`       | `(event, context) => boolean \| void`        | —                        | Offered each key first. See [Your own keys](#your-own-keys).                                     |

¹ A fraction is truncated, `Infinity` keeps every step, and `NaN` or a
non-number takes the default. A step holds the document's block list, sharing
the blocks the edit left alone: about 40 KB a step at 10,000 blocks, measured in
Chromium.

² `toolbar: false` hides the format toolbar only: the table toolbar, the
formatting shortcuts, the link editor and the equation popover stay.
`dragHandles: false` removes the gutter (**+**, the handle, block dragging) on
touch too; its space is still reserved unless you also set
`--neditor-gutter-width: 0`.

³ `label` falls back to `labels.editor`. "Already has one" means an
`aria-label` or `aria-labelledby` of its own; a `title` does not count.

- **`element`.** `createEditor` throws when `element` is missing or its
  selector matches nothing. A selector is looked up in the page's `document`;
  to mount in a shadow root or an iframe, pass the element itself.
- **`doc`** is passed through `normalizeDocument`, like every document handed
  to `setDocument`: an empty or malformed one becomes a single empty paragraph
  (see [Document format](#document-format)). Neither ever throws.
- **`onError`.** A listener that throws does not stop the edit or the other
  listeners; its error goes to `onError`. Registering the same function twice
  for one event calls it once.

## API

```ts
editor.getDocument(): NEditorDocument   // deep copy of the current document
editor.setDocument(doc, { silent }?): void // replace the content; silent: no `change`
editor.element: HTMLElement             // the mount point
editor.editable: boolean                // true while it can be edited; false when read-only or destroyed
editor.getMarkdown(): string            // serialize to Markdown

editor.toggleMark(mark): void           // 'bold' | 'italic' | 'underline' | …
editor.setLink(href | null): boolean    // false if refused: unsafe URL, no range, code or an equation, read-only
editor.openLinkEditor(): void
editor.openMathEditor(): void           // edit or insert an inline formula (Mod+Shift+E)
editor.setRenderMath(renderer | null): void // draw every formula again with it; see Math
editor.setHighlightCode(highlighter | null): void // colour every code block again with it; see Highlighting
editor.getSelectionState(): SelectionState | null

editor.undo(): boolean                  // false when there is nothing to undo, or read-only; takes focus
editor.redo(): boolean                  // likewise
editor.canUndo: boolean                 // getters, for driving your own buttons
editor.canRedo: boolean
editor.clearHistory(): void

editor.getSelectedBlocks(): string[]     // block-level selection, in document order
editor.selectBlocks(ids): void          // pass [] to return to text editing
editor.clearBlockSelection(): void      // same thing: the caret comes back, to the first of them that holds one

editor.setBlockType(id, type): void
editor.insertBlocks(blocks, { at }?): boolean // as a paste of them; see Inserting blocks
editor.toggleTodo(id): void
editor.toggleCollapsed(id): void        // see Callouts and toggles
editor.setCalloutIcon(id, icon): void
editor.setCodeLanguage(id, language | null): boolean // see Code blocks; false if refused
editor.setImage(id, { src, alt, width, href }): boolean // any of the four; see Images; false if refused
editor.setTableAlign(id, column, align): boolean  // see Tables
editor.focus(id?, offset?): boolean      // false when nothing there took the caret
editor.focusRange(id, start, end, cell?): boolean
editor.setEditable(editable): void
editor.destroy(): void

editor.on('change', (doc) => {})        // returns an unsubscribe function
editor.off('change', listener)          // the same, by reference
editor.on('focus', ({ blockId }) => {})
editor.on('selection', (state) => {})   // null when the caret leaves the editor
editor.on('history', ({ canUndo, canRedo }) => {})
editor.on('blockselection', ({ ids }) => {}) // ids in document order
```

Every getter returns a copy, so callers cannot mutate editor state by reference.
`getSelectionState()` gives you what you need to drive your own toolbar:

```js
editor.on('selection', (state) => {
  boldButton.classList.toggle('is-active', state?.marks.includes('bold') ?? false);
});
```

```ts
interface SelectionState {
  blockId: string;
  range: { start: number; end: number }; // OffsetRange; start <= end, direction is not reported
  marks: readonly Mark[]; // at a caret: the armed marks, else those of the character before it
  link: string | null;
  cell?: { row: number; column: number }; // CellCoords, zero-based; only in a table (row 0 is the header)
}
interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
}
```

Pass `state.cell` back to `focusRange` to restore a selection inside a table.

### Methods

None of the methods throws for an id the document does not have, a block of the
wrong type, or a bad argument: each does nothing.

- **`focus(id?, offset?)`, `focusRange(id, start, end, cell?)`.** Offsets are
  clamped to the block's text. `focusRange` takes its ends in either order; a
  `start` after `end` selects the same text with the focus at its start.
  Without an id, `focus()` takes the first block that can hold a caret. Without
  `cell`, a table means its first cell, and `focus(table, end)` is the end of
  that cell. A divider, a block hidden in a collapsed toggle, or a `cell` given
  for a block that is not a table answers `false`. Both emit `focus`, also for
  the block that already has it.
- **`setBlockType(id, type)`** converts the block and puts the caret at its end,
  taking focus; one undo reverses it. What each conversion keeps is under
  [Block types](#block-types). The type the block already has changes nothing
  but still places the caret.
- **`selectBlocks(ids)`** selects the listed blocks the reader can see (unknown,
  repeated or hidden ids are ignored), moves focus to the editor and scrolls
  the first one into view. A list with nothing selectable is `[]`.
- **`toggleMark(mark)`** with nothing selected arms the mark for the next text
  typed, and emits `selection`.
- **`setLink(href)`** stores the URL as `sanitizeUrl` returns it
  (`example.com` as `https://example.com/`). `null` removes the link, and
  answers `true` even when there was none; an empty string is refused.
- **`openLinkEditor()`** opens for the selected range, or for the whole link the
  caret is in or beside. With neither, and in a code block or an equation,
  nothing opens.
- **`openMathEditor()`**: see [Math](#math).
- **`undo()`, `redo()`** put the caret (or the block selection) back where the
  edit was made, so they move focus into the editor. A toolbar button that
  should keep focus for repeated presses has to take it back itself.

### Events

| Event            | Payload                  | Fires                                                                                                                                                                                                               |
| ---------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `change`         | the document, a copy     | After every edit that changed the document, and after `setDocument` unless `silent`. One copy is shared by the listeners of an emit.                                                                                |
| `history`        | `{ canUndo, canRedo }`   | After every commit (each keystroke of a typing run too), undo and redo, every `setDocument`, a `setEditable` that switches, and a `clearHistory` that cleared something. Not de-duplicated.                         |
| `focus`          | `{ blockId }`            | When focus lands in a block's text or a table cell, and for every caret `focus()` or `focusRange()` places.                                                                                                         |
| `selection`      | `SelectionState \| null` | On every change of the page's selection: `null` whenever it is not a caret or range inside one block or cell of this editor, a block selection included. Not while the link editor or the equation popover is open. |
| `blockselection` | `{ ids }`                | When the set of selected blocks changes; ids in document order, `[]` on leaving.                                                                                                                                    |

`canUndo` and `canRedo` are `false` while the editor is read-only.

### Read-only and `destroy()`

`editable: false` is a hard contract: the document does not change. The controls
the renderer draws stay reachable, since a keyboard reader has to be able to
move through them, but none of them fires a `change` your persistence layer
would write back as the author's revision.

- A read-only to-do checkbox and image button do nothing. The image trigger and
  the callout icon are `disabled`, not silently inert, and an empty image draws
  no "Add an image" button at all, since a disabled prompt is still an
  authoring prompt.
- A toggle's chevron still opens and closes the toggle for the reader, as view
  state: the document keeps its `collapsed` and no `change` fires. What the
  reader opened or closed is forgotten at the next `setDocument` and when
  editing is turned on.
- Read-only stops edits, not the host. `setDocument` still replaces the content
  (and emits `change`), `selectBlocks` still selects for copying,
  `clearHistory` still clears, and `focus` still answers (`false`, since
  read-only text takes no caret).
- A cut copies and deletes nothing; a paste is not handled; a drop is cancelled
  and ignored.

`destroy()` is final and idempotent. It unhooks every listener and takes the
views out of the page, and afterwards `setDocument`, `setEditable` and the edit
methods do nothing. (The instance often outlives the mount point by a callback
or two, and rendering into a root that has no listeners left produces content
nothing can edit, style, or remove.)

- The instance can still be read: `getDocument()` and `getMarkdown()` return the
  last document; `editable`, `canUndo` and `canRedo` are `false`.
- Your listeners are dropped, so `off` is not needed.
- Mounting adds the `neditor` class, `data-neditor-theme`, `tabindex="-1"` and,
  when the element has no name of its own, an `aria-label`, plus `role="group"`
  on an element with no role (a `div`, a `span`, a custom element). `destroy()`
  takes away exactly what mounting added and puts back what it replaced.
- The injected stylesheet stays in the page: it is shared by every editor in
  that document or shadow root.

One editor mounts on an element at a time: constructing a second on an element
another editor holds throws until that one is destroyed, since both would draw
into the same root.

### `setDocument`

`setDocument(doc, { silent: true })` replaces the content without emitting
`change`. That is the call for loading a document your own `change` handler
produced (a collaboration update, a reload), which would otherwise echo back
into the same handler without end.

`setDocument` is a reset, not an edit: it clears the undo history and emits
`history`, and `change` unless `silent`, also when the document is the one
already shown. In a read-only view it puts every toggle back as the document
has it.

It closes the editor's popovers and toolbars, since they describe the document
being replaced. It never takes focus from where the reader is: focus outside
the editor stays there. The only moves it makes are into the new element of the
block the reader is in, when a peer changed that block's type, and out of the
editor, when nothing says where the reader was.

**When a panel held focus** (the link editor, the image and icon popovers, the
table toolbar after `F10`), focus leaves the editor, to `<body>` or wherever
the browser puts it. That is deliberate: the reader was typing into that panel,
and the rest of what they type was meant for it. (Handed back to the block, the
rest of a URL replaced the text the link was for, and `change` carried the edit
out.) Typing that lands nowhere loses nothing; the reader clicks or tabs back
in.

- In a modal `<dialog>` the next `Escape` then reaches the dialog.
- The selection one of those panels left in a block goes with it, because
  Safari types into such a selection with focus on `<body>`.
- Focus is taken off the hidden panel. Safari otherwise leaves it on an
  invisible button, where the next `Backspace` goes back in history.

**Focus anywhere else is left alone, and so is the reader's selection.** A
button of your own toolbar that takes focus still acts on the range the reader
made, when what arrives during the press is an update to another block. An
update to the block the range is in, or one that renames the blocks, takes the
range with it, and the button acts on nothing: the text the range was made in
has been redrawn. (Safari's own reading of a selection in a redrawn block no
longer agrees with itself, and the next key went into the middle of the block.)

**An update that reorders the blocks** (the reader's own moved up or down,
others moved across it) moves the other blocks around the one the reader is in.
The caret, a range, a composition, and focus on a control in it (the to-do
checkbox, the callout icon) all stay where they were. With focus on a button of
your own, the block the reader's range is in stays put the same way.

**Toolbars.** A caret or range that survives in the block holding focus keeps
its toolbar: the one that was showing, while its range is still on screen.

- A toolbar `Escape` dismissed stays dismissed, so a collaborator's updates
  between presses, to another block or to the very one the reader is in, never
  hold `Escape` back from the block and the way out.
- No toolbar is drawn at the window's edge for a range scrolled or pushed out
  of sight.
- The reader's own next change of the selection draws it as usual, also when a
  collaborator's update lands before the browser has reported that change. So
  do undo and redo.
- A field on the page whose value the page sets (a title the same update
  changed) is not the reader's selection, and draws nothing. (In Chromium, a
  field inside the editor's own shadow root still does.)

**Armed formatting** (`⌘B` with nothing selected) stays armed while its block
keeps its id and its content: its text and that text's formatting. It ends when
the editor is made read-only, and it is never applied in a block that has
become a code block or an equation.

### `setEditable`

A call that switches nothing (`false` on a read-only editor, `true` on an
editable one, as a host re-asserting its state on every render makes) changes
nothing at all: no selection, drag, panel, focus or event.

**`setEditable(false)`** takes focus out of the editor the way `setDocument`
does for a panel: off a focused panel, off a block that can no longer be typed
in, off a control it disables (the image and callout buttons), and off the
editor's root, ending a block selection. `Backspace` is held off as described
[below](#when-focus-leaves-the-editor). It does the same for a selection Safari
keeps in a block after a click on a page button, which Safari gives no focus
while it goes on typing into the block.

**`setEditable(true)`** gives a caret the lock took back to its block (an
image's caption included), by id and at its offsets, carried as
[below](#a-caret-through-a-peers-rewrite) if a `setDocument` changed the text
meanwhile. A host that locks the editor round a save does not cost the reader
their place.

- Only as long as the reader has not clicked or put focus anywhere since; in an
  iframe mount, anywhere in the page around the frame either.
- Without scrolling to it.
- It draws again only the toolbar that was showing at the lock, and the format
  toolbar only while its range is on screen, as `setDocument` does.
- Inside a page of another origin, whose focus the editor cannot read, it also
  needs the window to have focus. So there, and only there, an unlock that
  lands while the tab is in the background gives nothing back.
- A block selection is not given back, and neither is a caret behind a panel
  that held focus at the lock (the link editor, the table toolbar after `F10`):
  the reader was in the panel.

### Block ids decide

The editor never guesses where the reader was: block ids decide, and nothing
else.

**A block selection** keeps the blocks the new document still has under their
ids, and `Shift`+arrow keeps growing from the end it was made from. When none
of them is left and the editor held focus, the selection ends and focus leaves
the editor, as it does after a panel that held focus. That holds whether every
id is new (a reload from Markdown, a document made with ids of its own) or a
peer deleted just the selected blocks: the blocks beside them are still there
by id, but they are blocks the reader did not choose, and the key pressed for
the selection (`Backspace`, `Delete`, a letter) would edit them. "No blocks
selected" is announced. With focus anywhere else the selection just ends, and
nothing is announced.

**A text caret** is kept only in a block whose id survives, and in a table only
while its shape does. Within a surviving block (whatever text type it now has)
or a cell of a table that kept its shape, it is carried by the text around it.
A table whose shape a peer changes (a row or column added or removed) is
redrawn: its cells have no ids, the editor does not look for the reader's cell
by its coordinates or its text, and focus leaves the editor. So it does for an
image a peer gives its first picture, or takes the picture from: the figure is
redrawn, and a caret in its caption goes with it. A changed picture keeps it.

**Edits made on a block selection** follow the same rule when a `change`
listener answers a delete, cut, duplicate, indent or move by loading a document
with new ids: the caret or the selection that would follow is placed by id or
not at all, and the announcement still says what the edit did ("Block deleted",
"2 blocks duplicated"). A printable key typed over a block selection under such
a listener is typed into the document, and focus then leaves the editor too:
the paragraph it made has a new id.

So for a host:

- **Keep block ids stable across your own round trips.** `blocksFromMarkdown`
  makes new ones, so reuse the ids you already had where the content matches. A
  host that renames blocks on each update loses the block selection, the caret
  and focus on every one of them.
- **A different document must not reuse the ids of the one it replaces.** Two
  notes cloned from one template with the template's block ids are, to the
  editor, the same blocks: switching from one to the other keeps a block
  selection on the block with the same id (the other note's "Notes" heading)
  and `Backspace` deletes it. Give each document its own ids (a fresh
  `createBlock` per block, or `blocksFromMarkdown`), or call
  `clearBlockSelection()` (or move focus out of the editor) before switching.

Guessing was tried, and each guess edited a block nobody chose. By position, a
selection below blank paragraphs Markdown dropped put the caret blocks further
down (seventy blank lines, sixty-nine blocks). By content, a switch to another
note made from the same template selected that note's own "Notes" heading, and
the paragraph a key typed over a block selection was once found in an identical
paragraph forty-nine blocks away.

### When focus leaves the editor

Where the rules above say focus leaves the editor, the reader clicks or tabs
back in, and a key pressed meanwhile lands nowhere. That includes `Backspace`,
held or pressed again after other keys. A browser can read `Backspace` on the
page as Back, so the editor cancels every one aimed at the page (its `<body>`,
or a `<dialog>` element that holds focus itself, as one `Tab` focused does)
until the reader clicks, taps or puts focus on something else. It does so
whenever:

- a `setDocument`, now or after a debounce, takes away the block or the panel
  that held focus (in the page around an iframe mount too, where a
  `portalContainer` puts the panels);
- a `setDocument` takes away the block a selection Safari kept for a page
  button was in;
- `setEditable(false)` takes focus out of the editor, or such a selection's
  block out of editing. An unlock that finds that selection still in one of the
  editor's blocks (where it was, or moved by Safari's `Shift`+arrow during the
  lock) gives `Backspace` back to it.

### A caret through a peer's rewrite

When a peer rewrites the very block (or table cell) the reader is typing in,
under the same id, the caret or range is carried by the text around it.

- "Typing in" is read from focus, not from the window: a reader in another tab
  when the update lands keeps their caret.
- A block the peer turned into another text block (a paragraph into a heading)
  keeps its id, so its new element takes the caret the same way.
- A composition in progress (an IME) is never let go of. It is carried from
  where it began, against the text before it (the composing text is in no
  peer's document), and the browser commits it there.
- Where text was put in across an end, nothing says where the reader was, and
  focus leaves the editor.

**Each end** keeps its offset while the text before it is unchanged; else its
distance from the end while the text after it is; else (text deleted around it,
nothing put in its place) it goes where the deleted text was. Text inserted
exactly at the edge of a range stays outside it.

**Replaced text** is read once. An end strictly inside it lets go, as above. An
end at its edge keeps its side, so a range that was exactly the text a peer
replaced is now exactly the text they put there ("cd" selected and made "XYZ"
leaves "XYZ" selected), and a range around it still surrounds it. The rules
below, which keep a peer's text out of the range, are about a pure insertion or
deletion.

**In repeated text** a deletion or an insertion can be read in more than one
place ("ha ha ha!" less a "ha " lost the first, the second or the third), and a
range is carried to what every reading agrees on.

- A reading must keep every code point whole: "ok 👍😀!" less its 👍 is not
  read as losing the 👍's second half and the 😀's first, which share a code
  unit. In text holding a lone surrogate every reading counts, since a peer's
  edit can complete one into a pair.
- A reading that cuts a character a reader sees as one still counts, because a
  peer's own edit can cut one: a Backspace takes one code point of a conjunct,
  of a Hangul syllable or of a letter and its accent. So a selected character
  can be left partly behind ("कु" selected, "कि" before it deleted, and typing
  over the range replaces only the vowel sign).
- The range never takes in text the peer typed at its edge, and it is never
  longer than it should be. The exception is a mark a peer adds to the range's
  last character in every reading, which stays with that character ("cafe"
  selected in "cafe!" and a combining acute added to its "e": the range is
  "café").
- The cost: where the edit is ambiguous some of the selected text can be left
  out of the range, or all of it, leaving a caret. For a deletion the caret is
  where the selection began. For an insertion it is before every place the
  inserted text could have gone, so never inside the peer's text, and never
  inside a character: where that place falls in one, at the character's start.
- Where two readings only just meet, the caret goes before every place too if
  some reading puts the meeting point inside the inserted text ("ha" selected
  and made "haha"), and otherwise stays where they meet (one "0" of "1000000"
  selected and a "0" typed: the caret stays between the same two "0"s).

**Inside a character.** Counted by offsets, an end can fall inside a character a
reader sees as one (an emoji, a flag, a letter and its accent). Then it never
moves over the reader's own text:

- a caret whose character a peer extends (an accent or a vowel sign added to
  it) goes past the peer's addition only;
- a whole character of the reader's that the counting cut is kept whole;
- where the peer's edit joins the reader's text on both sides of the caret into
  one character (a deletion between them, a virama or ZWJ inserted there), the
  caret stays exactly between that text, and a range neither grows nor shrinks;
- a caret the reader's own typing left inside a character (a virama typed
  before a consonant, in Firefox) is left there too. The exception is a peer's
  insertion that leaves nothing of a range that starts there: the caret it
  becomes goes to that character's start ("क्" typed before "म", the "म"
  selected, the peer making it "क्म्म": typing lands before the "क").

Where the caret is left inside a character, the editor cannot tell where the
browser will type: Chromium and WebKit type at the end of that character,
whatever offset they report.

## Rich text

Marks: `bold`, `italic`, `underline`, `strikethrough`, `code`, `subscript`,
`superscript`, `highlight`, plus links.
They compose freely — text can be bold, italic and linked at once.

Select text and the format toolbar appears, or use the keyboard:

| Key                        | Action                                                       |
| -------------------------- | ------------------------------------------------------------ |
| `⌘`/`Ctrl` + `B`           | Bold                                                         |
| `⌘`/`Ctrl` + `I`           | Italic                                                       |
| `⌘`/`Ctrl` + `U`           | Underline                                                    |
| `⌘`/`Ctrl` + `E`           | Inline code                                                  |
| `⌘`/`Ctrl` + `Shift` + `X` | Strikethrough                                                |
| `⌘`/`Ctrl` + `\`           | Take every mark off (links stay)                             |
| `⌘`/`Ctrl` + `K`           | Add or edit a link (with a caret in a link, that whole link) |

With nothing selected, a mark shortcut _arms_ the formatting and the next text
you type picks it up — the same as any word processor. A partially bold
selection reports Bold as inactive, so pressing it bolds the remainder rather
than clearing what is already bold.

- `⌘`/`Ctrl` means `⌘` on Apple platforms, where `Ctrl`+`B`/`E`/`K`/`A` stay the
  system's caret keys, and `Ctrl` (or `Meta`) everywhere else. With `Alt` also
  held no shortcut is taken.
- In a code block or an equation the mark shortcuts do nothing; the key is
  still taken, so the browser's own bold never runs. `⌘`/`Ctrl`+`K` with the
  caret in plain text, where there is no link to edit, is left to the browser.
- **The format toolbar** holds Bold, Italic, Underline, Strikethrough, Code,
  Link and Inline equation. Each is named from `labels` and titled with its
  shortcut, and the marks and Link carry `aria-pressed`. Subscript,
  Superscript and Highlight have no shortcut of their own, and a button only
  while the whole selection has the mark, to take it off; they come in by
  paste, by their HTML tag typed around the text, or through `toggleMark`.
  `⌘`/`Ctrl`+`\` takes them off, and with nothing selected goes on without them
  (so does the key in its place on another layout, where that types `#`, `'`,
  `*`, `$` or a letter outside a to z). Its buttons are not tab stops: it is a pointer's toolbar, and the shortcuts are the keyboard's.
  It is not drawn in a code block or a display equation, over a selection of
  formulas alone, while blocks are selected, in a read-only view, or while the
  link or equation popover is open.

### Links

Clicking a link opens the link editor; `⌘`/`Ctrl`-click opens it in a new tab
with `noopener,noreferrer`. In read-only mode every link click does the same:
the handler cancels the click's own navigation. A middle-click, or the
browser's own "open in new tab", is the browser's; it follows the `href` as it
is drawn, which is checked again each time a link is drawn and carries
`rel="noopener noreferrer"`.

- The link editor opens just after the click, unless the page moved focus
  elsewhere in its own listener for a pointer's click, or something newer
  happened first (a press, a key, a new document, a switch to read-only).
- A selection can still be dragged away by a link inside it.
- A link to a heading of the same document, `#install-it` by the heading's
  [slug](#headings-and-their-ids), goes to that heading in the editor instead
  of opening a tab: `⌘`/`Ctrl`-click while editing, any click read-only. Inside
  a collapsed toggle, it goes to the toggle. A `scroll-margin-top` of yours on
  `.neditor-block` keeps the heading clear of a sticky header.
- Like a press, a link click never brings the whole block into view. It scrolls
  only as far as shows the end of the link, where that is out of sight (a
  script's `click()` on a link scrolled away) or cut by the window's edge (a
  few pixels). Closing the link editor, with `Escape` or Apply, puts the
  selection back the same way.

### Popovers and toolbars

The link editor, the equation popover, the callout icon picker and the image
popover all take focus, and all four close on a pointer that lands anywhere
outside them, or when focus arrives anywhere outside them (`Tab` or
`Shift`+`Tab` out, a click into another field), leaving focus wherever it was
put rather than dragging the caret back.

- **The link editor** is one field with Apply and, for an existing link,
  Remove. `Enter` applies, an empty field removes the link, `Escape` cancels. A
  URL the editor will not store keeps the dialog open with `labels.invalidUrl`
  under the field, which is marked `aria-invalid` and described by the message
  until it is edited.
- A dialog that holds focus follows its anchor on a scroll or a resize; one the
  reader has left is closed by it, and focus stays where they took it.
- Known limit: the press is heard as it bubbles to the editor's document. A
  page that stops `pointerdown` on the element pressed leaves a popover open
  until focus moves.

- In an editor mounted in an iframe, the page around the frame counts as
  outside too, as long as the frame may reach it (same origin).
- Switching to another window is not leaving: the popover is still there when
  you come back.
- Closing one from the inside does restore the range it was opened for, which
  is why `Escape` only dismisses the popover the current block (or table cell)
  opened: pressed anywhere else it does its usual job of stepping up from text
  to the block.

The format and table toolbars go the same way when focus or a press leaves for
the page (or the page around the frame), from the text or from the table
toolbar `F10` moved focus into, and come back with focus. A range put in the
text from outside, such as the match Firefox's Quick Find selects while focus
stays in its find bar, draws neither.

### Inline Markdown

These convert the moment you type the closing delimiter:

`**bold**` `__bold__` `*italic*` `_italic_` `` `code` `` `~~strike~~` `<u>underline</u>` `$TeX$`
`[text](url)` `[text](<url with spaces>)`

An emphasis body cannot start or end with whitespace, so `3 * 4 * 5` stays as
typed. `*` and `__` convert inside a word. `_x_` does not open straight after
an ASCII letter, digit or underscore (`snake_case_name`), though it does after
any other letter (`café_au_`). A single `~x~` is literal.

Rules see the text as it stands once earlier spans have converted: `**a**_b_`
leaves `_b_` literal, because the `_` then follows a letter. The character
typed after a converted span does not inherit its formatting, and a span typed
around marked text sets the mark, never toggles it: `**__a__**` is bold once.

A delimiter typed _into_ an inline code run is code, and closes nothing: a `*`
or a backtick typed at the end of `` `a*b` `` stays in it. (A span typed in plain
text around a code run still applies, as it does when the line is pasted.)

A link's destination is literal: `*`, `_` and `~` inside a URL are never read as
formatting, so `__init__` in a link stays `__init__` -- in a `<…>` destination
too, which may hold spaces: `[docs](<https://a.test/my docs/__init__.py>)` links
to `…/my%20docs/__init__.py`. Only a `](` after a non-empty `[label]` opens one,
so `ref [x] then f](g*h*` still italicises.

A code span's contents are literal the same way: nothing closes inside a code
span that is still open, so `` `__init__` ``, `` `f(*a*)` `` and
`` `[x](https://a.test/)` `` stay code with every character in place, and a
backtick inside a run already formatted as code never pairs with one typed
after it. That holds for a span opened after the emphasis around it too:
``*y `a*b` z*`` is italic around the code `a*b`, not an italic that closed on
the star inside it. The price is a stray backtick that never closes: until one
does, nothing after it converts for the rest of the block -- past a
`Shift`+`Enter` line break too, not just to the end of its line -- and neither
does an emphasis or link opened before it and closed after it, typed or pasted
(``*use ` with care*`` stays literal).

Code spans pair backtick runs by length, but a span typed with a single
backtick closes on the first backtick of a longer run inside it, which has not
arrived yet when it does: `` `a `` b` `` comes back as one code run holding
the text a, two spaces and b (the backticks gone), where CommonMark keeps the two backticks, and a paste reads it the same way. Open
such a span with a run longer than any inside it. A span opened with two or
more backticks drops one space from each end when both ends have one, as
CommonMark does; a single-backtick span keeps its spaces.

The HTML spellings the Markdown writer uses for formatting that starts or ends
with a space convert too: `<u>underline</u>`, `<strong>`, `<em>`, `<s>`,
`<code>`, `<sub>`, `<sup>` and `<mark>`. Inside a link destination only the link itself and a code span that opened before it close
(a backtick that begins inside one is part of the URL, as in CommonMark), so `_x_`
in a URL is not italicised -- a plain destination ends at the first space, a `<…>`
one only at its `>`, a `<` or a line break -- and neither is a `_x_` that opens inside a bare URL, up to the next
whitespace; `_see https://a.test_`, which opens before it, still is. A bare URL here is
`http://` or `https://` anywhere in a word, or `www.` at its start or after `*`, `_`, `~`,
`(`, `[` or `]` (or, in pasted Markdown, after any backslash-escaped character), in either
case --
broader than what GFM links, on purpose: underscores kept where another reader would have
emphasised cost nothing, and underscores taken out of a URL do. A span may cross a line break made with `Shift`+`Enter`, as it may
in CommonMark, but an emphasis delimiter (`*`, `_`, `~`) cannot sit against the break.

An autolink, `<https://…>`, becomes the plain URL it holds when its `>` is typed, as
the writer spells a bare URL that way. While one is open nothing closes inside it except a
code span that opened before its `<`, and it does not close inside a code span left open
before it. A
plain link destination may hold balanced parentheses, as CommonMark allows
(`[wiki](https://en.wikipedia.org/wiki/Foo_(bar))`).

A title (`[a](url "title")`) is read when pasted and stays text when typed.
Some link syntax is not read, typed or pasted, and stays text: an empty label (`[](url)`), an empty
destination, and an autolink of any scheme but `http` or `https`
(`<mailto:a@b.test>`).

Every inline rule reaches back about 2,000 characters for its opener, typed or
pasted, and no further (pasted Markdown counts an escape such as `\_` as one
character). A span longer than that is never read as one -- a link too,
whichever form its destination takes. So a link whose URL is that long, such as
a signed or tracking URL, does not survive this editor's own Markdown: it comes
back as its Markdown text -- every character of its label and URL, though
formatting inside the label still applies -- with no link (HTML keeps it). A
long label is split into pieces the reader can reach, each written as a link
that repeats the URL; a piece holds as much label as fits in the reach beside
the URL (at most about 1,500 characters), and a word with no space in reach is
cut between characters a reader sees as one. Where the URL leaves a piece room
for fewer than 500 characters of label (a URL of roughly 1,450 to 1,500
characters or more: the label's formatting takes room too), a stretch of the
label too long for one piece is not split: its link is written once, whole,
and comes back as its Markdown text with no link. Each stretch of a label that
shares its formatting is written on its own (a bold word in the middle makes
three), so one that fits beside the URL is still a link. A marked
run with no space or line break round-trips whatever its length: past about
2,000 characters it is written as adjacent pieces of about 1,500,
cut between characters a reader sees as one (never inside a flag, a skin-tone
emoji or a ZWJ sequence), which the reader merges back into one run. Each
piece that ends at such a cut is written in HTML tags, and the last one as any
run is (`<strong>…</strong><strong>…</strong>**…**`).

A link written inside another link's destination -- `[x](…)` inside a URL,
which only foreign Markdown can hold, since the writer escapes every `](` in a
destination -- is read as a link the moment its own `)` arrives, before the
outer link is known, where CommonMark would keep it as URL text. So when the
outer link then closes, the inner link's brackets and URL drop out of the outer
URL and only its label stays (`[a](https://a.test/[x](https://b.test/)y)` links
`a` to `https://a.test/xy`); when the outer one never forms, the inner one
generally stays a link of its own. The exception is text read as an autolink
still open -- after a `<http://` or `<https://`, an angled destination that
starts with one included, up to the next whitespace and within the reach above
-- where no link closes, so a `[x](…)` there stays text. Where the inner link
is refused (an unsafe URL), the formatting characters after it in the outer
URL are no longer protected.

### Block Markdown

Typing these at the start of a paragraph converts the block:

`# ` `## ` `### ` `#### ` `##### ` `###### ` `- ` `* ` `+ ` `1. ` `1) ` `> ` `[] ` `[ ] ` `[x] ` ` ``` ` `$$` `---` `*** `

`[x] ` (or `[X] `) makes a to-do that starts checked. `---` becomes a divider
the moment the third dash is typed; `***` waits for the space after it, because
`***` is also how `***bold italic***` begins. A phone's smart punctuation makes
a dash of the first two hyphens, so a dash and a hyphen are a divider too.

- **A block rule fires only in a paragraph**, never in a heading, a list item,
  a quote or a table cell. So a to-do is typed `[] `, `[ ] ` or `[x] `, not
  `- [ ] `: the `- ` has already made a bullet.
- `1. ` stands for any number: typing `1986. ` makes a numbered item too,
  numbered on from the list it joins or from 1. Typing sets no start number;
  a paste of `1986. A great year` keeps it (see
  [Plain text is Markdown](#plain-text-is-markdown)).
- A prefix typed in front of existing text converts the block and keeps the
  text. `---` makes the divider and moves the text into a paragraph after it;
  `$$` and ` ``` ` take it as the block's literal text.

` ``` ` opens a code block only when nothing after it on its line holds a
backtick, as a fence's info string may not in CommonMark: ` ``` ` typed in
front of ` npm install``` ` leaves a code span to be closed, and a pasted line
` ```npm install``` ` -- how chat apps write inline code -- is a paragraph
holding the code `npm install`, not a fence that swallows the lines after it.
Typed from the start of an empty line, ` ``` ` still converts at once, since
the rest of the line has not been typed yet.

Both sets fire on **typing only**. A rule reads the text before the caret and
takes it as something you have just finished typing, which a deletion leaves
there without anyone having typed it: backspacing the word after a `# ` would
otherwise convert the block and swallow the prefix you were clearing. The slash
menu is the exception once it is open — it tracks the text either way, so
backspacing narrows the query and deleting the `/` closes the menu.

### The command menu

`/` opens the command menu at the start of a block or after a space, so a URL
or a fraction never opens it. It does not open in a code block, an equation, an
image caption or a table cell, where `/` is ordinary text and a command would
retype the block.

- It lists, in order: Text, Heading 1 to 3, Bulleted list, Numbered list, To-do
  list, Quote, Code, Equation, Callout, Toggle list, Image, Table, Divider.
  Headings 4 to 6 are not in it: they are typed (`#### `), pasted or set with
  `setBlockType`.
- What follows the `/` filters the list, case-insensitively: an entry stays
  while its `label` contains the query or one of its `keywords` starts with it.
  A query that matches nothing closes the menu and leaves the text as typed; so
  does moving the caret back past the `/`.
- `↑`/`↓` move the highlight and wrap; `Enter` or `Tab` applies the highlighted
  command; `Escape` closes the menu and leaves the text. `Shift`+`Enter` and
  `Shift`+`Tab` close it and then do what they do without it. A press outside
  it closes it.
- Applying a command removes the `/` and the query from the block. Divider
  keeps the block's text in a new paragraph after the rule; Image opens the
  image popover at once.

## Block selection and drag handles

The two selection modes are mutually exclusive, in both directions. Entering
block selection takes the caret out of the document, so the format toolbar
hides and keystrokes address blocks rather than characters. Placing a caret
leaves block selection, so `focus()`, `focusRange()` and `setBlockType()` end it
rather than leaving an invisible selection to swallow the next key.

- `focus()` and `focusRange()` return `false` when there is nowhere to put the
  caret, and whenever the block did not take focus (in a read-only editor, or
  one made inert by a modal `<dialog>` elsewhere on the page), and then change
  nothing, block selection included.
- An empty selection is not a mode: deselecting the last block returns to the
  text rather than holding the root focused with nothing selected.

```js
editor.on('blockselection', ({ ids }) => {
  deleteButton.disabled = ids.length === 0;
});
```

### The gutter

Hovering a block reveals a gutter on its reading-start side (the left; the right
under `dir="rtl"`): **+** inserts a paragraph below the block and everything
nested under it (a collapsed toggle keeps its children), at the block's depth,
and puts the caret in it; the **⠿** handle selects on click and reorders on
drag.

- The two controls are centred on the first line of the block's text, whatever
  its size (a heading, a callout, a table's first row); a divider has them
  centred on the rule, and a picture or a display equation at its top. A first
  line that inline content makes taller than the block's line height (a tall
  inline formula) has its text a few pixels lower than the controls.
- `Shift`+click on a handle extends the block selection from the block it grows
  from to that one. `⌘`/`Ctrl`+click adds the block to the selection or takes
  it out; taking the last one out puts the caret back in its text.
- The gutter is drawn only in an editable editor with `dragHandles` on.
  `setEditable(false)` hides it, and ends a handle drag in flight without
  moving anything.
- The gutter reserves `--neditor-gutter-width` on that side of each block. Set
  it to `0` to reclaim that space; the handles will then overlap the text.
- A `setDocument` keeps the gutter beside the block it was showing for, wherever
  that block now is (gone, the gutter hides), and draws none where none was
  showing.

**What scrolls a selected block into view.** No press that selects a block
scrolls to it: a click on the handle, a press on a divider, a long press, a
read-only view's `Shift`+click. The block is under the pointer, and one the
window's edge cuts stays where it is. (The one exception: `⌘`/`Ctrl`+click on
the handle of the only selected block, which puts the caret back in that block
and shows it.) The keyboard does bring a block it selects into view, and so
does a script's `click()` on the handle. `Shift`+`↑`/`↓` brings the end of the
selection it moves, growing or shrinking, not the block the selection grows
from, from its first step out of the text, which takes in the next block and
shows it.

A press on a picture opens the image popover, and one beside it puts the caret
in its caption; neither selects the block.

### Dragging a handle

A handle press becomes a drag once the pointer has moved 4px up or down
(sideways travel never starts one); before that it is a click. Dragging shows a
drop indicator at the gap nearest the pointer: above a block while the pointer
is over its upper half, below it over its lower.

Dragging a handle selects what it drags. Dragging one that belongs to an
existing selection moves the whole selection, and a selection with gaps in it
moves as one contiguous group: the blocks land together at the drop, in
document order, and whatever sat between them stays where it was. After the
drop the moved blocks are the block selection and focus is on the editor; one
undo takes the move back.

- **Depth.** Dropped among a parent's children, the blocks join them at their
  depth. A drop never makes a block shallower, except where it would otherwise
  sit more than one level below the block above it (at the top of the
  document, below nothing): a toggle's child dropped below the next top-level
  block becomes that block's child. To take a block out of its parent use
  `Shift`+`Tab` or `Backspace` at the start of its text.
- **Parents.** A block that was not moved keeps its parent (the nearest
  shallower block above it) unless that parent was moved; one whose parent was
  moved goes with the block before it.
- Depth is re-clamped after every structural change, so a block can never end
  up indented under nothing: dragging a nested item to the top pulls it to the
  root.
- **`Escape` mid-drag** abandons it and does nothing else: the dragged blocks
  stay selected and focus stays in the editor.
- **An undo, a redo or any other change to the document mid-drag** ends the
  drag, since the gap it was aiming at belonged to the document before the
  change.

**Edge autoscroll.** Holding the pointer near the top or bottom edge of the
visible part of a scroll container scrolls it, faster the closer the pointer
is, so a block can be moved further than one screen. The band at each edge is
48px deep, and the scroll reaches 24px a frame at the edge and past it; a
scroller showing 96px or less of itself has no bands. Nothing scrolls sideways.

- The nearest scrolling ancestor goes first (a `<body>` that scrolls itself
  counts). Once it can go no further, or while its own edge is off-screen (a
  pane taller than the window), the next one out scrolls instead, ending at the
  page.
- For an editor in a same-origin iframe the walk ends at the page around the
  frame, read at the scale the frame is drawn at. A frame under a
  `transform: scale()` or `zoom` whose window cannot be read exactly ends the
  walk there.
- A handle drag scrolls from the moment it is a drag. A text drag (below) that
  began with a press inside an edge band does not scroll until the pointer
  moves past the press towards that edge.

### Touch

On touch there is no hover to reveal any of this, so a tap on a block shows the
gutter for it, and a **long press** (500 ms, allowing 10 px of drift) selects the
block; drifting further is a scroll, not a press.

- The gutter shown that way stays until the next tap moves it, because a touch
  pointer ends by firing the same `pointerleave` a mouse sends on its way out.
- The handle sets `touch-action: none` so a drag on it is not stolen for
  scrolling, and the drag takes pointer capture, so a finger that leaves the
  window still ends the drag rather than leaving it live.
- Pointer capture also aims the click that follows a drag at the handle. That
  click is treated as the tail of the drag, not a new one, so dropping a
  multi-block selection does not collapse it.
- A finger dragging across text is the browser's scroll, so touch never starts
  a text drag across blocks; the long press is the touch way into block
  selection.
- The long press, like the gutter, is offered only while the editor is
  editable: in a read-only view a finger held on a block is the browser's own
  long-press text selection.

The long press was verified with synthetic pointer events, not on hardware; on a
real device it shares the gesture with the browser's own long-press text
selection, so check it on your target platforms before relying on it.

### Selecting with the pointer

Every block is its own `contenteditable`, and browsers confine a selection to a
single editing host, so a drag across blocks is tracked directly rather than
read back from a DOM range that never spans blocks.

**Across blocks.** Dragging from one block's text into another with a mouse or
pen selects whole blocks as you go. Dragging back into the block it started in
turns it back into a text selection, from where the press landed to the
pointer. Where that block has no text to come back to (a divider, a picture; a
block whose text a `setDocument` replaced whole mid-drag), it selects that
block alone. The edge autoscroll above applies. The block the drag is over is
the one at the pointer's height, wherever the pointer is sideways, outside the
editor too.

**A press beside the text** (on a list marker, a table's border, a block's
margin or the editor's padding) puts the caret in the nearest text: the start
of a list item for its marker, the nearest cell for a table's border. It starts
the same drag from there once the pointer has moved 4px in any direction;
before that it is a click. Such a press is always a single press: a
double-click beside the text selects no word.

A press below the last block puts the caret in that block when it is an empty
text block, and in a new paragraph after it otherwise; no drag starts from it.
In a read-only view a press beside the text ends a block selection and does
nothing else.

- A right or middle press leaves the caret and any range where they were.
- A press on a scrollbar only scrolls.
- A press scrolls only to show a caret it placed out of sight (the caption
  under a picture taller than the window, a cell scrolled out of its table),
  never the whole block.

**`Shift`.** Shift extends a selection within its own block, on a link there
too, and another table cell is another block for this.

- A Shift press in a block other than the one holding the reader's caret or
  range, while that block is being typed in, does nothing, not even follow a
  link.
- A Shift+click on a link in the reader's block, or a Shift press beside the
  text, extends the range to the nearest point of its own block, from its end
  farther from the click, in every browser, so the text already selected stays
  selected. Chromium and Safari on
  macOS do the same on plain text, while Firefox's own Shift+click keeps the
  range's anchor, so in Firefox the two can differ.
- A Shift+click on a formula in the reader's block extends the range over the
  whole formula, and opens no equation popover.
- A Shift press with no such caret or range (focus moved to a button on the
  page, or into the link editor; a block selection; nothing selected) is a
  plain press, on the text or beside it: the caret where it lands, and a drag
  from it.
- `⌘`/`Ctrl`+`Shift`+click follows a link, as `⌘`/`Ctrl`+click does.

**How a drag ends.**

- `Escape` ends the gesture while keeping what it has selected.
- An edit or an undo mid-gesture ends it. A `setDocument` does not where the
  drag can go on through it (below).
- The reader's own edit in the block with the button still down (a `Backspace`
  over the range) ends a drag the editor is drawing.
- A `setEditable(false)` that takes editing away mid-gesture ends it and the
  block selection with it, or finds it ended already, by `Escape` or an update,
  with the button still down. It stays ended until the next press: what the
  browser goes on selecting with the button still down is not taken up at the
  release, and no selection across blocks is left there, in a shadow root or
  out of one. (A range inside one block is the browser's own, and stays.)
- A `setEditable` call that switches nothing is no lock: a read-only view's
  drag across blocks goes on through it.

**Known limit, Safari.** While a drag across blocks is held, Safari keeps a
caret of its own (a range, after an update rebuilt the block the drag began in)
in the block under the pointer. Nothing is drawn for it, keys act on the block
selection, and the release takes it out.

### A drag while the document updates

A `setDocument` that lands during a drag does not end it where the editor can
still tell what the reader is selecting.

- **A drag across blocks** goes on selecting blocks, and scrolling where it is
  held at the window's edge, over any update that leaves the blocks shown in
  the same order, its own among them. One that reorders, adds or removes a
  shown block ends it at the blocks it held (in a read-only view too, where the
  release then leaves no selection of the browser's beside them).
- **A drag that has not left its own block** when an update edits another block
  still becomes a block selection when it does leave, in a read-only view too.
  That is the browser's own drag, over an update that leaves the blocks shown
  in the same order. Over one that does not, it stays the browser's drag: a
  text selection in its block, and in a read-only view, where the browser's
  selection runs across blocks, the blocks it covers at the release.
- **A drag the editor draws** (begun beside the text, or back in its own block
  after crossing) goes on over an update to other blocks whatever it does to
  their order: it goes on by the new one.
- **A drag in a block the update rewrote** goes on selecting from where it
  began, drawn by the editor. In a shadow root too, where Safari reports a
  selection the mouse made as forward whichever way it was dragged, and the
  editor asks the press instead.

**By word or paragraph.** A double- or triple-click drag in a rewritten block
goes on by word or by paragraph: from the word or paragraph the browser
selected for the press, to the word or paragraph at the caret nearest the
pointer, as Chromium and Safari draw it in text of one direction, with words as
`Intl.Segmenter` finds them. Known differences from the browser's own drag:

- Firefox's runs on over a run of spaces at the caret to the next word.
- Firefox and Safari split some words differently at punctuation (`3.14`,
  `It's`).
- Safari's backward drag in right-to-left text treats spaces differently.
- In mixed-direction text, at the visual edge of a run, the word reached can be
  the one on the other side (where the browsers' own drags lose the
  double-clicked word far more often).
- With the pointer exactly at the middle of a letter, the editor's character
  can be one off Chromium's.

**Shift multi-clicks.** A Shift+double- or triple-click that leaves the reader's
range and its direction exactly as they were (Chromium's and Safari's
Shift+double-click, which extend the range) goes by character, as they draw it
when that range was made by a click or a drag. Known differences:

- Where that range was made by a double- or triple-click, they go on by its
  word or paragraph and the editor by character.
- Firefox re-anchors every Shift double- or triple-click on the word or
  paragraph pressed, and the editor follows it, except where that word or
  paragraph is exactly the reader's range in the same direction, where the
  editor goes by character.

**A Shift drag carried into another block and back** is anchored where the
browser anchored the selection for the press, as its own drag is. Firefox keeps
the reader's anchor, while Chromium and Safari on macOS take the end of the
range farther from the click. It is read as the end farther from the press, so
a shadow root, where Safari reports every selection as forward, does not change
it.

**What is drawn over the text.**

- The editor's own toolbar is no obstacle to such a drag: it reads the text
  under it.
- Under something the page draws over the text (a sticky bar) the drag keeps
  the range it had. The browsers' own drags differ there: Chromium's and
  Safari's read the text under the bar, and so does Firefox's in a shadow root,
  while in a plain page it leaves the range.
- Held at the window's edge over text it can read, it goes on scrolling, over
  an update too. Held there under such a thing (a fixed header), the page does
  not scroll, since it would scroll away from a range that cannot follow; it
  scrolls again once the pointer is over text. A sticky header or footer inside
  a pane that scrolls the editor is the same: the drag waits there, its range
  held and nothing scrolling, until the pointer is back over text.
- Carried past the edge of what the block can be seen in (the window, or a
  pane or a dialog that scrolls the editor, at whatever size it is drawn:
  `transform: scale()`, `zoom`) through a block taller than that, it goes on
  selecting at the edge while the page or the pane scrolls, to the block's
  first line and its last.

### Selecting in a read-only view

A read-only view keeps the browser's own selection, which runs across blocks,
and the editor makes it a block selection to copy.

- **`Shift`+click** selects blocks from a range in a block's text, or from the
  caret a click on a divider, or beside a picture, leaves. After a block
  selection there is no such range or caret, and a Shift+click is a plain
  click. Known limit: a press on the picture itself places no caret in any
  browser, so a Shift+click from or onto it selects nothing.
- **`Shift`+arrow** selects every block its range reaches, the next one as soon
  as the range reaches the start of its text.
- **A pointer's selection is read when the button comes up.**
  - A triple-click selects its paragraph, not the next block, whose start some
    browsers end the paragraph at. In a table's cell, that cell's text; on a
    collapsed toggle, its text, not the blocks it hides.
  - An empty paragraph, a divider or a picture with no caption after the
    selection is selected only when the press was on it, as a Shift+click on it
    is, or when the selection began on it.
  - A Shift+click beside the next block from the end of a block's text, which
    selects no character of either, selects both.
  - A selection from a table's cell over the cells after it with text, to the
    next block, selects the table.
  - Known limit: on the last block, Safari (and Chrome right after a block
    selection) runs a triple-click's selection on past the editor, and a copy
    takes the empty lines after the paragraph too.
- **A range the reader begins outside the editor is never made a block
  selection.**
- **A selection the reader begins in the page's own text ends a block
  selection**, wherever it is drawn to. Into the blocks too, where it stays the
  page's to copy; in a shadow root as in the page. The page has one selection,
  and it is no longer the blocks.
  - Not around an iframe mount, whose frame does not hear the page's selection:
    there the block selection stays beside the page's range, and Mod+C copies
    the page's range.
  - So does one begun in another editor on the same page. The other editor's
    own drag across its blocks ends it too once it has selected text in the
    block it began in. A drag that leaves that block before selecting anything
    may leave the page no selection to read, and then does not (Chromium and
    Firefox; WebKit makes one when that editor is editable).
  - A click on a page button does not.
- A `setDocument` mid-drag does not end a read-only drag across blocks, which
  selects the blocks it covers, except as under
  [A drag while the document updates](#a-drag-while-the-document-updates).

### From the keyboard

`Escape` in text steps up to the block containing the caret. `Shift`+`↑`/`↓`
once the selection's moving end is at a block edge extends into whole blocks,
so from the middle of a line the first press selects to the edge and the second
takes the blocks. `⌘`/`Ctrl`+`A` takes the block's text, and a second one takes
every block; in an empty block the first press takes every block.

With blocks selected:

| Key                            | Action                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `↑` / `↓`                      | Move the selection.³                                                               |
| `Shift` + `↑`/`↓`              | Extend it.                                                                         |
| `⌘`/`Ctrl` + `Shift` + `↑`/`↓` | Move the blocks, as one contiguous group.⁴                                         |
| `⌘`/`Ctrl` + `A`               | Select every block.                                                                |
| `Tab` / `Shift` + `Tab`        | Indent / outdent each one.²                                                        |
| `Backspace` / `Delete`         | Delete them.                                                                       |
| `⌘`/`Ctrl` + `D`               | Duplicate them, after what they hold.                                              |
| `⌘`/`Ctrl` + `C` / `X`         | Copy or cut, as Markdown and HTML.                                                 |
| Any character                  | Replace them with a paragraph holding it (an IME or a dead key composes into it).⁵ |
| `Enter`                        | Drop back into the text of the last one.¹                                          |
| `Escape`                       | Leave the editor.                                                                  |

¹ The last one that has text: a divider has no caret to take, so `Enter` walks
back through the selection and, if none of it can hold one, keeps the selection.
The exception is a divider ending the document, when `Enter` opens a paragraph
after it.

² Each block moves one level on its own, as far as it can: never more than one
level below the block above it as that block now stands, nor past the depth
limit. So the selection's shape is not preserved: a block already at the root
stays there while its selected children come out to meet it, and when the
first block cannot indent, the rest indent under it. When nothing can move,
`Tab` is not swallowed: the caret goes back into the last selected block (the
first, for `Shift`+`Tab`) and focus moves on from there, exactly as it would
from the text of that block.

³ `↓` on a divider that ends the document opens a paragraph after it: it is the
keyboard's only way below one.

⁴ A step passes the next block together with everything nested under it,
unless that block is shallower than the selection: then it is one step, which
is how a block moves out of a list.

⁵ The space bar included, with no modifier but `Shift` (`⌥` on Apple platforms
and AltGr elsewhere type their character). The paragraph takes the depth of the
first selected block.

The undo and redo keys work with blocks selected. `⌘`/`Ctrl`+`D` duplicates only
there; in text it is the browser's. In a read-only view only `Escape`,
`⌘`/`Ctrl`+`A` and copy act on a block selection: the arrows and `Enter` are
left to the browser.

Undoing an edit made on a block selection brings the selection back with the
blocks. Deleting one lands the caret at the start of the first block after them
that can hold it, else at the end of the nearest before (the end of a table is
its last cell), or selects that neighbour when none can. Deleting every block
leaves one empty paragraph. It is found by id: when a `change` listener has renamed them all, focus
leaves the editor instead (see [Block ids decide](#block-ids-decide)).

## Accessibility

Blocks keep their semantic element — a heading is an `<h1>`, a quote a
`<blockquote>` — so heading navigation and document structure work. Nothing
overrides those with `role="textbox"`.

**Keyboard.** Every control is reachable, as a tab stop or by a key. The toggle
chevron, the callout icon, the image and a code block's language list are real
tab stops in every engine, WebKit included (the last three only while the editor is editable — read-only,
the icon and the image are `disabled` rather than stops that do nothing, and
the list gives way to a label). The gutter's **+** and
handle and an editable to-do's checkbox are not stops: `Enter`, `Escape`,
`⌘`/`Ctrl`+`Shift`+`↑`/`↓` and `⌘`/`Ctrl`+`Enter` do their jobs. `F10` inside a
table moves focus into the row/column toolbar, where `←`/`→` move between
commands and wrap, `Home` and `End` go to the first and last, and `Escape`
returns to the cell, with the caret or range it had there (backward ranges
included). Running a command returns focus to the cell being edited, the caret
at its end, so `F10` is pressed again for the next. The
toolbar follows its table while the page scrolls -- holding focus, even once the
table is out of sight, since a scroll does not move focus. Only `F10` itself: with
`Shift` (the keyboard's context menu), `Ctrl`, `Alt` or `⌘` the key is left to
the browser and the page. A table wider than a read-only view is a tab stop of
its own, a region named by `labels.tableScrollRegion` ("Scrollable table"),
which the arrow keys scroll sideways; it stops being one once the table fits or
the view is editable, where the cells are the stops. A read-only to-do's
checkbox stays in the tab order, since it is the to-do's state, and says
`aria-readonly="true"`. The callout icon picker opens in its field; `Tab` goes
on into its grid of icons, where the arrows, `Home` and `End` move.

**Touch.** Under a coarse pointer every control the renderer draws takes a press
over at least 24 by 24 CSS pixels (WCAG 2.2, 2.5.8): the gutter's `+` and handle
grow, and `--neditor-gutter-width` with them (to `3.375em`); the to-do box, the
toggle chevron and the callout icon keep the size they are drawn at and take the
press over a band around it. A mouse keeps the compact layout. The bands are
sized in `rem`, so they are 24px at the usual 16px root font size and smaller
on a page that shrinks it.

A known limit of read-only mode: its text cannot take a caret, so a click into
it focuses the nearest focusable thing, which is the editor as a whole (it
carries `tabindex="-1"` so that a block selection can hold focus, for copying),
and `Tab` then moves on from the editor's first control rather than from the
point that was clicked.

A reader's block selection in a read-only view holds focus on the editor, where
WebKit reads `Backspace` as Back: the key deletes nothing there, and aimed at the
editor itself it is cancelled, so the reader is not taken off the page.

**Getting out.** `Tab` indents, but only when indenting is possible — a `Tab`
that would change nothing moves focus onward instead, so the editor is never a
keyboard trap. In a table, `Tab` past the last cell adds a row only when the last
row has something in it; from an empty last row it moves focus onward too.
`Shift`+`Tab` at the outermost level always leaves (from a table, once it is
at the first cell; from a code block, once the line has no indentation left). `Escape` twice — once to
select the block, once more — also releases focus, and the `Tab` (or
`Shift`+`Tab`) that follows goes to the next (or previous) focusable element on
the page outside the editor, rather than back into it — past the frame or the
shadow host the editor is mounted in, into the open shadow roots of web
components beside it (a host that delegates focus counts as a stop itself), and
only to something that really takes focus. With nothing to go to, the browser's
own `Tab` goes on from outside the editor, to its toolbar or round the page. A
known limit: a closed shadow root cannot be read from outside it, so the editor
walks such a host's own children as though nothing were attached -- it passes
over the controls inside the closed tree, and for a host with `tabindex="-1"` it
can stop on a slotted control that the browser's `Tab` would skip.
Inside a modal `<dialog>` that is the dialog's own controls: everything outside
it is inert, so with no other control in the dialog the browser's `Tab` comes
back into the editor — Chromium straight to its first block, Firefox and Safari
by way of the dialog itself. Give such a dialog a button of its own (a Close or
Save) and that is where the way out lands. It is spent by that `Tab`: scrolling first with the arrow keys,
`Space` or `Page Down` keeps it, while a click or anything else that moves focus
hands `Tab` back to the browser.
`Escape` closes one transient thing per press before it steps up: an open
command menu, then a popover the caret's own block opened, then the format
toolbar. So with text selected and the format toolbar showing it takes three.
The element after the editor is found in document order: a page that orders
focus with positive `tabindex` values is not followed.

**Announcements.** A polite live region (`role="status"`) reports block
selection, deletion, cutting, moving, indenting, outdenting and duplicating
selected blocks, a block-type change made through `setBlockType`, toggle state,
a to-do being ticked or unticked, table row and column edits (the row `Tab`
adds included), undo/redo, and leaving the editor with the second `Escape`. A
conversion the reader makes from the command menu or a Markdown shortcut is not
announced. A selected block is announced by its type and the start of its text
(its first 60 characters; a table cell by cell, a formula as its TeX) —
"Paragraph selected, Block B". More than one block is announced by count. The region is visually hidden and cannot be
selected, so a range the reader draws in the page across the editor, and a copy
of it, holds none of its sentences. The
command menu is a combobox on the block being typed in, and its
`aria-activedescendant` follows the highlight on every path that moves it —
arrow keys, filtering, and the mouse crossing an item — so the option announced
is always the one `Enter` will commit.
Selected blocks carry `data-selected="true"` and a 2px accent bar, not colour
alone. They deliberately do not carry `aria-selected`: it is prohibited on the
`generic` role a bare block `<div>` maps to, so browsers drop it, and a role
that would carry it would displace the heading and list semantics the content
element exists to provide. Selection is announced through the live region
instead. The stylesheet has a `forced-colors` block for Windows High Contrast,
and under `prefers-reduced-motion: reduce` every transition is off.

Other roles and states: a to-do's box is `role="checkbox"` with `aria-checked`,
named by its own text; the chevron carries `aria-expanded`; the command menu's
list is a `role="listbox"` of `role="option"` entries; a rejected URL and
refused TeX are each spoken once by a `role="alert"`. A block's own element
takes a role only while the command menu is open on it (`combobox`), so for
that long a heading is not announced as one.

**Contrast.** Every text token meets WCAG 1.4.3 in both themes, on every ground
it is drawn on — including inside a selected block, where the selection tint
stacks under the code and callout tints. In light: muted text 6.2:1,
placeholders 5.6:1 (5.1:1 on the code-block tint), inline code 5.6:1 (5.0:1
inside a callout, 4.9:1 on a highlight), the error text 6.6:1 on its popover, and the primary button
5.3:1 (7.5:1 in dark); the accent as a pressed toolbar glyph holds 4.7:1 on its
hover tint. The lowest pairing anywhere is 4.6:1, inside a selected block. Component edges
and states clear 1.4.11: input borders, the pressed toolbar bar and the
highlighted command each reach 3:1. Placeholders are drawn only on hosts that
take typing, so a read-only view shows no authoring prompts. The popover
fields' placeholders (link, image URL, alt text, icon, equation) are drawn in
`--neditor-placeholder` at full opacity, not the browser's grey: 5.6:1 on the
light popover, 7.1:1 on the dark one.

The accent is a foreground as well as a fill — it colours the active toolbar
glyph — so dark mode re-tunes `--neditor-accent` and `--neditor-on-accent`
together instead of inheriting the light pair, which reads 2.9:1 against the
raised dark surface. Theme both tokens together for the same reason: the
checkmark and the button label take their colour from the second, and a light
custom accent leaves white ink on white.

**Localisation.** Every accessible name, placeholder, slash-menu entry and live
announcement is overridable through `labels`, which matters because most of them
never surface as text CSS could reach:

```js
createEditor({
  element: '#editor',
  labels: { editor: 'Éditeur', bold: 'Gras', blocksSelected: '{count} blocs sélectionnés' },
});
```

`DEFAULT_LABELS` and the `NEditorLabels` type are exported, and between them
list every key with its default; anything you leave out keeps its default. A
label may hold placeholders: `{count}` in the plural forms, `{type}` and
`{text}` in the named selection forms, `{type}` in `changedTo`. One it does not
know is left as written. `placeholders`, `slashCommands` and `blockTypeNames` merge
per entry, so translating one of them does not blank the rest, and a
`slashCommands` entry merges field by field: one that gives only its `label`
keeps the default `description` and `keywords`. `blockTypeNames`
is what a selected block is called in announcements; a type without an entry is
called by its slash-menu label, and the one default entry (`paragraph:
'Paragraph'`, since the menu's "Text" is an instruction rather than a name) gives
way to your own `label` for the paragraph command when you supply one.
`changedTo` takes the slash-menu label, not `blockTypeNames`, so a paragraph is
"Changed to Text". `slashCommands` has entries for `heading4` to `heading6`
too, though the menu does not list them: their labels name those types in
announcements, so a translation gives them one as well.

The live-region announcements, and what stands in for one you leave out:

| Label                                                                                         | Default                                                                                               | Left out by a host that translates the others  |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `blockSelected` / `blocksSelected` / `noBlocksSelected`                                       | `1 block selected` / `{count} blocks selected` / `No blocks selected`                                 | —                                              |
| `blockSelectedNamed`                                                                          | `{type} selected, {text}`                                                                             | your `blockSelected`                           |
| `emptyBlockSelectedNamed` — nothing in it                                                     | `{type} selected, empty`                                                                              | your `blockSelected`                           |
| `textlessBlockSelectedNamed` — a divider, a picture, no text                                  | `{type} selected`                                                                                     | your `blockSelected`                           |
| `blockDeleted` / `blocksDeleted`                                                              | `Block deleted` / `{count} blocks deleted`                                                            | —                                              |
| `blockCut` / `blocksCut`                                                                      | `Block cut` / `{count} blocks cut`                                                                    | `blockDeleted` / `blocksDeleted`, yours or not |
| `blocksMovedUp` / `blocksMovedDown`                                                           | `Moved up` / `Moved down`                                                                             | nothing is announced                           |
| `blocksIndented` / `blocksOutdented`                                                          | `Indented` / `Outdented`                                                                              | nothing is announced                           |
| `blockDuplicated` / `blocksDuplicated`                                                        | `Block duplicated` / `{count} blocks duplicated`                                                      | the copies' selection alone                    |
| `columnAlignedLeft` / `columnAlignedCenter` / `columnAlignedRight` / `columnAlignmentCleared` | `Column aligned left` / `Column aligned centre` / `Column aligned right` / `Column alignment cleared` | nothing is announced                           |
| `imagesUploading` / `imagesUploaded` / `imagesNotUploaded`                                    | `Uploading images: {count}` / `Images added: {count}` / `Images that could not be uploaded: {count}`  | nothing is announced                           |

An image is named by its alt text (`Image selected, A blue gradient`), and its
caption when it has none. The three named forms stand in only for a host that
supplied `blockSelected` itself (its `{count}` written as `1`); a host that
translated other announcements and not that one keeps their English defaults.
For the last six rows, "translates the others" means supplies any
live-region announcement older than these — `blockSelected`, `blocksDeleted`,
`undone`, `toggleCollapsed`, a table's `rowInsertedAbove`, `leftEditor` and the
rest of the live region's sentences, but not the ones introduced with these
(the last six rows, `textlessBlockSelectedNamed` and `blockTypeNames`) — so a
host that translated the live region before the newer sentences existed never
has an English one read into it. Labels that are not announced do not count:
a host that names the editor, rewords a placeholder or sets `bold` or `imageUrl`
has not translated the live region, and keeps every English default. A cut is
the exception that is never silent: with no `blockDeleted` / `blocksDeleted` of
yours, their English defaults are announced.

One set of _visible_ button glyphs is not reachable that way: the format
toolbar's `B`, `I`, `U`, `S` and `</>`, which are typographic mnemonics rather
than words. The toolbar takes its accessible names from `labels`, so a screen
reader announces the translation; only the glyph a sighted user reads stays
English.

The table toolbar's `⤫ row` and `⤫ column` **are** in `labels`, as
`deleteRowGlyph` and `deleteColumnGlyph`, and so is the corner of a code
block: `codeLanguage` names the language list and `codeLanguageNone` is its
entry for no language. `codeBlockLabel` is the word printed there instead,
read-only or with `codeLanguages: []`, where the block names no language.

Two other things are still missing, and you should decide whether they matter
for your audience: list blocks are not wrapped in a real `<ul>`/`<ol>`, so the
bullet or number is announced as text instead of as list structure, and the
icon picker names each preset button with the emoji itself, which a screen
reader renders in its own locale rather than yours.

## Undo and redo

`⌘`/`Ctrl` + `Z` undoes; `⌘`/`Ctrl` + `Shift` + `Z` or `⌘`/`Ctrl` + `Y` redoes. Undo from the browser's Edit
menu and trackpad gestures is routed into the same history rather than letting
the browser mutate the DOM behind the model's back.

Undo works in **runs**, not keystrokes: a burst of typing in one editing host
collapses into a single step. A run ends when you pause for longer than 600ms
since the last keystroke, move the caret (an arrow, `Home`, `End` or a page
key), press in the editor, type over a selection, switch between inserting and
deleting, or move to another table cell — so typing a sentence and then
correcting a word stay two separate undos. Anything structural (Enter, a block
type change, indent, paste, applying a mark) is always its own step. The pause
is not configurable. Arming a mark with nothing selected is not an edit: the
letters typed next belong to the run already going. A host's `focus()` between
two bursts of typing does not end a run.

A keystroke that changes nothing takes no step and emits no `change`. Pressing
`⇧⌘↑` against the top of the document, or dropping a dragged block back in its
own gap, leaves the history exactly as it was — otherwise holding the key down
would push out the edits you actually wanted back.

Each step restores the selection that was live when it was made, so undoing a
format puts the same text back under the cursor, and undoing a split puts the
caret back where you pressed Enter — in the direction it was made, so a
selection grown with `Shift`+`←` keeps growing leftwards. Redo restores where the
redone edit left the caret: redoing a format selects the text again, redoing
typing puts the caret after what was typed. An edit made with the pointer and no
caret in the text (the gutter's `+`, a toggle's chevron) undoes back to the block
it was made beside, and anything with no selection to restore puts the caret
where the document changed — never back at the top of the page.

To drive your own buttons:

```js
editor.on('history', ({ canUndo, canRedo }) => {
  undoButton.disabled = !canUndo;
  redoButton.disabled = !canRedo;
});
```

`history` fires after every commit, each keystroke of a run included, so it can
repeat the same answer.

`setDocument()` is a reset rather than an edit, so it clears history — the user
cannot undo into content they never saw.

Entries are snapshots, not inverse commands. Every edit in this package returns a
new block array while reusing the blocks it did not touch, so a snapshot costs
one pointer per block and there is no inverse operation to get wrong.

## Keyboard

| Key                                               | Action                                                                                                                            |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `Enter`                                           | Split the block. Lists and to-dos continue themselves.                                                                            |
| `Enter` at the start of a block                   | Open an empty line above; the block keeps its text.                                                                               |
| `Enter` in a code block                           | A newline. Leave with `↓` on its last line, or a click.                                                                           |
| `Enter` on an empty list item                     | Leave the list.                                                                                                                   |
| `Shift` + `Enter`                                 | Soft line break inside the block.                                                                                                 |
| `Backspace` at the start                          | Outdent, then revert to paragraph, then merge upward.                                                                             |
| `Backspace` at the start of an image caption      | Select the image. Reverting it would delete the picture.                                                                          |
| `Backspace` after an image                        | Select it (an empty line is removed); a new press deletes it.³                                                                    |
| `Delete` at the end                               | Merge the next block in; from an empty paragraph before a block of another type, remove it instead, so that block keeps its type. |
| `Backspace` after a divider / `Delete` before one | Delete the divider (it holds no text; undo brings it back).                                                                       |
| `Delete` before an image                          | Select it (an empty line is removed), as `Backspace` does.³                                                                       |
| `Tab` / `Shift` + `Tab`                           | Indent / outdent.⁴                                                                                                                |
| `↑` / `↓` on a first / last line                  | Move to the previous / next block, keeping the column.¹                                                                           |
| `←` / `→` at a block's edge                       | Move to the end / start of the previous / next block.²                                                                            |
| `⌘`/`⌥`/`Ctrl` + `↑`/`↓`                          | The platform's own: start or end of the block, never across.                                                                      |
| `↓` at the end of the document                    | After a code block, equation, table or divider, open a paragraph.                                                                 |
| `⌘`/`Ctrl` + `Shift` + `↑`/`↓`                    | Move the block itself.                                                                                                            |
| `⌘`/`Ctrl` + `Enter`                              | Toggle a to-do; in any other block, what `Enter` does there.                                                                      |
| `⌘`/`Ctrl` + `Shift` + `E`                        | Insert or edit an inline equation.                                                                                                |
| `⌘`/`Ctrl` + `Z`                                  | Undo.                                                                                                                             |
| `⌘`/`Ctrl` + `Shift` + `Z`, `⌘`/`Ctrl` + `Y`      | Redo.                                                                                                                             |
| `Escape`                                          | Step up from text to the block.                                                                                                   |
| `/`                                               | Open the command menu.                                                                                                            |

¹ Lines as laid out: a wrapped paragraph, a `Shift`+`Enter` break and a code
block's lines are each walked by the browser first, and the press on the first
(or last) line leaves the block. The caret lands under where it was, as nearly as
the target's text allows, and a run of presses keeps the column it started from
from block to block, so a short block on the way does not pull it over; a click
starts a new run, and so do an edit and the host's own `focus()`. Inside a block
the browser moves the caret line by line by its own column, not the run's: in any
block that has more than one line -- a wrapped paragraph, a `Shift`+`Enter` break,
a table cell, a code block -- that column is wherever the caret entered the block,
so after entering on a short line (or one that ends before the run's column) the
caret can sit at that line's end and walk on from there, away from the run's
column. The next block is still entered under the run's column. Where a
line wraps, its end and the next line's start are one position; the caret there
is on whichever line the browser drew it on, and the editor asks the browser
which: the end of a wrapped block's first line counts as its first line and the
start of its last line as its last, so `↑` or `↓` from there leaves in one press,
and the column is where the caret was drawn (the end of the line after `End` or a
click past it, the start of the next after `Home`). A table is entered in its first
row going down and its last going up, in the column under the caret; inside one,
`↑`/`↓` step between rows the same way. Dividers, and children hidden in a
collapsed toggle, are stepped over.

² Each block is its own editing field, so without this the browser's arrow stops
dead at its edge. The browser moves the caret first, and a press it could not
move steps out — from the end of the text forward, from its start backward,
wherever bidi has drawn those ends — so in English text in a right-to-left
editor, or Hebrew in a left-to-right one, each end has one key in and one out.
Only those ends: a press the browser could not move in the middle of the text
stays put, which is what keeps `←`/`→` inside a wrapped paragraph as they cross
its line breaks. One limit follows from it. In a line that mixes directions
Firefox moves by what is drawn, and its arrows can stop against the edge of the
line in the middle of the text without ever reaching either end; there, `↑`/`↓`
(and in most such lines the other arrow) still leave the block. Beside an
inline formula the editor steps one offset itself, but not in a block that mixes
left-to-right and right-to-left text: there `←`/`→` are the browser's own, so
Firefox cannot step back over a formula that starts such a block (`↑`/`↓` and the
other arrow still leave). A held arrow crosses one edge per repeat. Table cells are steps in reading order, and
dividers are stepped over.

³ Or a table: neither holds text another block can merge with. Selecting it is
the safeguard, so it holds against auto-repeat — a held key stops at the block it
selected, and deleting it takes a fresh press.

⁴ `Tab` moves the one block: an open parent indents to its children's level and
they become its siblings. `Shift`+`Tab` takes what is nested under the block
with it, and the siblings that followed it become its children. A collapsed
toggle's hidden children always move with it. In an equation `Tab` indents the
block too, and types no tab character. In a code block it indents the code: two
spaces at the caret (or a tab, where the block already indents with tabs), or
each line of a selection; `Shift`+`Tab` takes one level off each line, and with
none left does what it does elsewhere. To nest the code block itself, select it
first (`Escape`, then `Tab`).

More on these keys:

- **`Enter`.** A heading, quote or image caption splits into itself and a
  paragraph; a list item or to-do continues itself, the new to-do unchecked. An
  empty list item or to-do becomes a paragraph at the same depth. `Enter` on an
  empty heading or quote keeps the block and opens a paragraph after it. In an
  equation `Enter` is a newline, as in a code block. The line `Enter` opens
  above a block is a paragraph, or an item of the same kind for a list or
  to-do.
- **`Backspace` at the start.** Outdenting keeps the block's type and check.
  Merging into a code block or an equation drops the formatting. In the
  document's first block, with nothing to do, the key does nothing.
- **`Delete` at the end.** The block the caret is in keeps its type and takes
  the next block's text, with the formatting it can hold.
- **In a table cell** `Backspace` at the start and `Delete` at the end do
  nothing: a cell has no neighbour to merge with.
- **`↑` at the top.** There is no counterpart to "`↓` at the end of the
  document": above a table, code block, equation or divider that starts the
  document, a line is opened by moving that block down
  (`⌘`/`Ctrl`+`Shift`+`↓`) or by a click.
- **With `Shift`,** the platform's `⌘`/`⌥`/`Ctrl`+`↑`/`↓` extends the range until
  its moving end is at the block's edge, and then takes whole blocks like
  `Shift`+`↑`/`↓`. `Shift`+`←`/`→` and modified `←`/`→` never leave the block.

A line break at the very end of a block renders a trailing `<br>` alongside the
newline. Under `white-space: pre-wrap` that last newline ends the line and has
nothing after it to fill another, so without the filler the block did not grow
and the next character landed in front of the break instead of after it. It is
presentation only: the model holds one `\n`, and reading the DOM back — a paste,
a `syncFromDom`, the clipboard — treats a trailing `<br>` as nothing. Typing is
done by the browser, which can take the filler out with a word or line deletion
(Firefox does); the editor puts it back after any deletion that leaves the block
ending in a newline.

Typing over selected text inside one block is done by the editor rather than the
browser, because every engine has its own rule for which formatting the new text
inherits: it takes the marks and the link of the first character it replaces, so
selecting a link's text and typing a new one keeps the link. Each character typed
next at that same caret joins it too, as in Google Docs; anything else ends that
— moving the caret (even back to the same place), a click, Escape, leaving the
editor, toggling a mark (so ⌘B there types bold text after the link), any other
edit, undo or redo. A word composed through an IME over the selection, or at that
caret, gets the same formatting.

The first character typed after a line break (`Shift`+`Enter`, or `Enter` in a
table cell or a code block) is written by the editor too, with the formatting
the caret had before the break: left to the browsers, it was plain in Chromium
and Safari and bold in Firefox. For that character the editor cancels the
browser's `beforeinput` and no `input` event follows; `change` fires as for any
other edit. A composition is never taken over.

### Your own keys

The `onKeyDown` option is offered every key pressed in the editor before the
editor acts on it, inside the editor's own `keydown` listener, so a binding of
yours never depends on which listener was added first:

```js
const editor = createEditor({
  element: '#editor',
  onKeyDown(event, { blockType }) {
    // ⌘/Ctrl+Enter saves, except in a to-do, where it toggles the check.
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing)
      return false;
    if (blockType === 'todo') return false;
    event.preventDefault();
    save();
    return true;
  },
});
```

- **Return `true`** to take the key: the editor does nothing with it, the
  slash menu included. Cancelling it is yours: a key you take and do not
  `preventDefault` still gets the browser's own action. Anything else, and the
  editor handles the key as usual. A hook that throws is reported to `onError`
  and counts as `false`.
- **`context`** is `{ blockId, blockType, cell? }`: the block holding the caret
  or range, or the block whose control (a to-do's checkbox, a toggle's chevron)
  holds focus, and in a table the cell. Over a block selection both are `null`;
  `getSelectedBlocks()` names the blocks.
- **Every key is offered**, keys an IME is composing with (`event.isComposing`)
  and keys in a read-only view included. Not offered: keys in the editor's own
  panels (the link editor, the equation popover and the like), and the few the
  editor takes in the document's capture phase before any element hears them:
  `Escape` during a pointer gesture, the `Tab` out after `Escape` twice, and a
  `Backspace` that would go back in history.

## Block types

`paragraph`, `heading1`, `heading2`, `heading3`, `heading4`, `heading5`,
`heading6`, `bulleted_list`,
`numbered_list`, `todo`, `quote`, `code`, `math`, `callout`, `toggle`, `image`,
`table`, `divider`

Any block can have blocks nested under it: `Tab` indents under whatever is
above, a divider or an image included. Toggles and callouts are the two that
own their children (below).

**Converting a block** (`setBlockType`, the command menu) keeps its text where
the new type can hold it, and nothing else of the old type: `checked`, `start`,
`language`, `icon`, `collapsed`, `src`, `alt`, `width`, `rows` and `align` are dropped unless the new type holds
them, and are not remembered (a to-do made a paragraph and a to-do again is
unchecked).

- Into `code`, marks and links go and a formula becomes `$TeX$`; into `math`, a
  formula becomes bare TeX.
- Into `image`, the text is the caption and the source is empty.
- Into `table`, the text moves into the first cell of a new 3 by 3 table.
- Into `divider`, the text moves into a new paragraph after the rule, which
  takes the caret and the block's children. With no text to move,
  `setBlockType` selects the divider as a block, while the command menu and
  `---` always open that paragraph.
- From a table, the cells that hold text are joined by a space within a row and
  a line break between rows.
- A collapsed toggle converted to anything else shows its children.

### Headings and their ids

`headingOutline(blocks)` lists a document's headings, for a table of contents.
It needs no DOM, so a server builds the same one:

```js
import { headingOutline } from '@neditor/core/model';

headingOutline(doc.blocks);
// [{ id: '…', level: 2, text: 'Install it', slug: 'install-it' }, …]
```

In the editor, `editor.focus(entry.id, 0)` goes there. For published HTML, have
`blocksToHtml` give each heading its slug as an `id`:

```js
const html = blocksToHtml(document, doc.blocks, { headingIds: true });
// <h2 id="install-it">…, and a link to #install-it in the text finds it
```

- A slug follows GitHub's rule: lower case, letters and digits of any script,
  `_` and `-` kept, spaces written `-`. No two in a document are the same: a
  second "Install" is `install-1`. A heading with nothing to keep is `section`.
- It comes from the text, so renaming a heading changes it. Nothing is stored
  in the document.
- For documents written by people you do not trust, pass `headingIdPrefix`
  (GitHub's is `user-content-`). A page's scripts can read an element by its
  `id` as a global, and the prefix keeps a heading from standing in for one.
  Links in the text that name a heading get the prefix too.
- A copy carries no ids.

### Code blocks

A code block's text is literal: no marks, links or formulas, and no
spellcheck. It can name the language that text is written in, as `language`:
1 to `MAX_CODE_LANGUAGE_LENGTH` (32) letters, digits and `_ + # . -`, which
`isCodeLanguage` tests (`ts`, `c++`, `objective-c`).

The block's corner holds a picker for it. It offers `DEFAULT_CODE_LANGUAGES`, 25
common ones by the names Prism, highlight.js and Shiki share, or the
`codeLanguages` you pass; a block in some other language keeps it and lists it.
In a read-only view, or with `codeLanguages: []`, the corner shows the language
as text, or `labels.codeBlockLabel` where the block names none.

```js
editor.setCodeLanguage(id, 'ts'); // true
editor.setCodeLanguage(id, null); // names none again; '' does the same
```

`setCodeLanguage` returns `false` and changes nothing for a block that is not
a code block, a name `isCodeLanguage` refuses, or a read-only view. Setting the
language a block already names records no undo step and fires no `change`.

In Markdown the language is the fence's info string, ` ```ts `, both ways;
only its first word is read, and one that is no such name (`{.ts}`) names
none. In HTML it is a `language-ts` class on the `<code>`; the reader also
takes `lang-ts`, a `data-language` attribute, and GitHub's
`highlight-source-ts` on the element around the `<pre>`. Typed, ` ``` `
converts at once (see [Block Markdown](#block-markdown)), so a
language is named with the picker, by pasting a fence or through
`setCodeLanguage`.

#### Highlighting

The package bundles no highlighter. Pass one as `highlightCode`: it is handed a
block's text and language, and answers where its tokens are.

```js
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript';

// Prism's names for tokens, as the names the editor colours.
const TYPES = {
  comment: 'comment',
  keyword: 'keyword',
  string: 'string',
  number: 'number',
  function: 'function',
  'class-name': 'type',
};

function highlightCode(code, { language }) {
  const grammar = Prism.languages[language];
  const tokens = [];

  // Prism answers a tree of strings and tokens; this walks it for offsets.
  const visit = (part, start) => {
    if (typeof part === 'string') return start + part.length;
    if (Array.isArray(part)) return part.reduce((at, inner) => visit(inner, at), start);

    const end = visit(part.content, start);
    if (TYPES[part.type]) tokens.push({ start, end, type: TYPES[part.type] });
    return end;
  };

  if (grammar) visit(Prism.tokenize(code, grammar), 0);

  return tokens;
}

createEditor({ element: '#editor', highlightCode });
```

- **Ranges, not HTML.** The editor paints them with the browser's CSS Custom
  Highlight API, so the text under the caret is never rewritten, and nothing a
  highlighter returns can reach the page as markup. It needs Chrome 105,
  Safari 17.2 or Firefox 140; an older browser is never asked for tokens and
  shows code in one colour.
- **Types.** `comment`, `keyword`, `string`, `number`, `function` and `type` are
  coloured by the [theme tokens](#theming) of those names. Any other name of
  lower-case letters, digits and `-`, a letter first and 32 characters at most,
  is yours to colour:
  `.neditor ::highlight(neditor-code-punctuation) { color: … }`. A highlight
  can set colours, backgrounds and text decoration, not weight or slant.
- **When it runs.** For every code block drawn, and after each edit to one, with
  the whole text: keep it quick. `language` is `null` where the block names none.
  It must answer at once, so load a grammar first
  and hand the highlighter over with `editor.setHighlightCode(highlightCode)`;
  `null` takes the colours away.
- `start` and `end` count UTF-16 units, as JavaScript strings do. A token out of
  range is skipped. A highlighter that throws is reported to `onError`, and the
  block is left in one colour.
- Published HTML carries the language as a class and no colours: highlight it
  where you publish it.

### Callouts and toggles

Both own the blocks nested under them, so `Enter` inside one opens a **child**
rather than a sibling — one way to put the first block inside an empty one
(`Tab` in the block after it is another, and so is pasting several blocks after
the start of its title). At the deepest level (32) `Enter` opens a sibling
instead, and in a collapsed toggle it opens the toggle, so the child is not
born hidden.

A **callout** carries an `icon`: any single character as a reader sees one,
usually an emoji. Clicking it opens a small picker with 24 common choices and an
input that takes anything else; an empty input closes the picker and changes
nothing. Only the first
grapheme of its first line is kept, taken after any leading whitespace and
invisible characters (a direction mark, a word joiner, a byte-order mark) and
without control characters, so `⚠️` survives
intact rather than losing its variation selector. That holds for every way an
icon comes in: `setCalloutIcon`, a stored document, pasted HTML, and pasted
Markdown, where a label that is a word names a type instead (see
[How blocks are written](#how-blocks-are-written)). When
nothing is left (a control character, whitespace, a combining mark with no
letter under it, half a surrogate pair), a stored or pasted callout
takes `DEFAULT_CALLOUT_ICON`, and `setCalloutIcon` leaves the current icon and
records nothing.

A **toggle** carries `collapsed`. Collapsing hides every block nested under it,
and those blocks then **travel with it**: selecting, moving, copying or deleting
a collapsed toggle carries its hidden children, because leaving behind blocks the
user cannot see is how documents get silently mangled. In a read-only view, a
toggle the reader closed with its chevron carries them too; a copy writes the
document, so it is written open, as the document has it, with its children.

```js
editor.toggleCollapsed(id);
editor.setCalloutIcon(id, '⚠️');
```

Collapsing a toggle with the caret in one of its children moves the caret to
the end of the toggle's own text.

### Images

An **image** carries `src`, `alt` and, if set, `width` and `href`, and its `content` is the
caption — ordinary rich text, so it can hold links and formatting. Clicking the image (or the
placeholder on an empty one) opens a popover for the URL, the alt text and the
width, with Apply and, for an image that has a source, Remove. `Enter` in either
text field applies. An empty URL (with no [upload](#uploading) under way), or Remove, turns the block into a paragraph holding its
caption; a URL that is refused keeps the popover open, as in the link editor.

The picture is an `<img>` in its own right, with the button that edits it laid
over it rather than wrapped around it: a `<button>` makes its children
presentational and its own label beats name-from-content, so an `<img>` inside
one is announced as neither an image nor its alt text.

Sources are sanitized: `http`, `https`, protocol-relative (`//host/…`, stored as
`https://`), site-relative and relative paths, and base64 `data:image/` in PNG,
JPEG, GIF, WebP, AVIF, BMP or ICO are accepted. A path read from content
(`logo.png`, `../img/a.png`) is kept as it was written, as a link's is (see
[Copying and pasting](#copying-and-pasting)), and your page resolves it. A picture at
such a path is fetched from your own origin when the picture is drawn, with the
reader's cookies and no click, like any `<img>` on your page.
`data:image/svg+xml` is
deliberately refused — an
SVG can carry script, and although it stays inert inside an `<img>`, the same
string handed to an `<object>` or a new tab would not be.

A picture that cannot be loaded says so in its place (`labels.imageBroken`),
under its alt text where it has one.

**Link.** `href` is where the picture links to, sanitized as a text link's
address is. It is read from a linked image (`[![alt](src)](href)`, an `<img>`
inside an `<a href>`) and written back as one. While the block can be edited a
click opens the image popover, which does not show the link; in a read-only view
it follows the link, as [a text's](#links) is followed. `setImage(id, { href })` sets it, and `null` clears it.

**Width.** `width` is a whole percentage of the column, from 1 to 100
(`isImageWidth`); without one the picture is drawn at its own size, or the
column's where it is wider. A percentage holds on every screen, where pixels
would not. The popover offers 25, 50, 75 and 100.

```js
editor.setImage(id, { width: 50 }); // the source and alt text stay
editor.setImage(id, { src: '/cat.png', alt: 'A cat', width: null }); // its own size
```

`setImage` returns `false` and changes nothing for a block that is no image, a
source, a link or a width it refuses, a link for an image with no source, a width
for one (unless an [upload](#uploading) on its way to it holds it), or a
read-only view. An address given to it is read as [typed](#copying-and-pasting).

Markdown's image has no width, so one that is set is written as
`<img src="…" alt="…" width="50%" />`, which GitHub, MDX and most site generators
draw at it. Such a tag on a line of its own is read back, from this editor or
another tool; a width in pixels is dropped.

#### Uploading

Pass `uploadImage` to let readers add image files. It stores one and answers
its URL:

```js
createEditor({
  element: '#editor',
  async uploadImage(file) {
    const body = new FormData();
    body.append('file', file);
    const response = await fetch('/uploads', { method: 'POST', body });

    if (!response.ok) throw new Error(`Upload failed: ${response.status}`);

    return (await response.json()).url; // or { src, alt }
  },
});
```

- **In the popover**, a button picks a file. The reader can go on typing alt
  text, apply it, or press elsewhere and write on: the picture lands in its
  block when it is ready, and a popover still open then stays open. `Escape`,
  Remove, or another source applied first, drops it.
- **Pasted or dropped** image files are uploaded together and added as image
  blocks below the block they were aimed at (above it, where it is an empty
  line), as one undo step. The caret stays with the reader. If that block has
  gone by then, they go to the end of the document; if a `setDocument` kept none
  of the document's block ids, it is another document, and they are reported as
  not uploaded. Other files beside them are ignored.
- A paste that holds text or markup as well is read as that: Word and Excel put a
  picture of the text on the clipboard beside it. An image copied from a web page
  is uploaded, rather than linked to someone else's server.
- A rejection, or an answer that is no `http(s)`, `/…` or `data:image/` address
  (a relative path such as `img/x.png` included), is reported to `onError`, and
  said to the reader in the popover or the live region.
- The type is whatever the reader's system says. Only files called `image/…` are
  taken from a paste or a drop, and the popover's button passes on any file the
  reader chooses: check what arrives on the server, SVG above all.
- For other files, or to decide case by case, use [`onFiles`](#files), which is
  asked first.

### Tables

A **table** is one block holding a rectangular grid of rich text in `rows`, not a
container of other blocks. Cells hold text rather than arbitrary structure, which
is what keeps the flat block list flat — undo, block selection, drag handles and
the clipboard all keep treating a table as a single unit.

Row 0 is always the header. Every operation keeps the grid rectangular and
non-empty, so deleting the last row or column empties it rather than leaving a
table with nothing in it. A table holds at most 1,000 rows and 64 columns
(`MAX_TABLE_ROWS` and `MAX_TABLE_COLUMNS`, exported from every entry):
`tableInsertRow` and `tableInsertColumn` return an equal grid at the cap, and
`createTableRows` clamps its counts to it. `createTableRows()` is 3 by 3.
Deleting row 0 makes the next row the header.

With the caret in a cell, a toolbar offers insert and delete for the current row
and column: insert row above, insert row below, delete row, insert column left,
insert column right, delete column, and the alignment buttons (below). An insert refused at the table's size limit
changes nothing. `Tab` and `Shift`+`Tab` walk the cells in reading order, and `Tab`
past the last cell appends a row — while the last row has something in it; past
an empty last row, `Tab` moves focus on. `Enter` breaks the line inside a cell;
`↑`/`↓` step between rows in the column under the caret and leave the table at
its edges, and `←`/`→` at a cell's edge go on to the next or previous cell. With
`Shift` or `⌘`/`Ctrl`+`Shift` held, the arrows act on the table as a block:
extending into block selection, or moving it.

**Alignment.** A table can align each column's text: `align` holds one entry
per column, `'left'`, `'center'`, `'right'` or `null` for the default, and is
absent while no column is aligned. It is physical, as Markdown and HTML have
it: `'left'` is left in a right-to-left table too. Three more buttons on the
toolbar align the caret's column left, centre or right; the one already
pressed clears it. `editor.setTableAlign(id, column, align)` does the same from
your own code (`column` from 0, `null` to clear), as one undo step; it returns
`false`, changing nothing, for a block that is no table, a column it does not
have, any other value, or a read-only editor. An inserted column is not
aligned, a deleted one takes its alignment with it, and a row command leaves
it alone. Markdown writes it as GFM's delimiter colons (`:---`, `:---:`,
`---:`), and HTML as each cell's `text-align`.

The grid operations are exported and pure, if you would rather drive them
yourself: `createTableRows`, `tableInsertRow`, `tableDeleteRow`,
`tableInsertColumn`, `tableDeleteColumn`, `tableSetCell`, `tableSize`,
`tableStep`. `tableDeleteRow` and `tableDeleteColumn` with an index that names
no row or column return an equal grid, as does `tableSetCell` at a cell that
does not exist; `tableInsertRow` and `tableInsertColumn` clamp their index.
"An equal grid" is always a new array, never the same reference. The grid
operations leave `align` alone: after a column insert or delete of your own,
`tableAlignAfter(align, columns, 'insert' | 'delete', at)` gives the alignment
that goes with it (`columns` is the width before), and `isTableAlign` tests one
entry.

## Math

Math is TeX, and the document stores TeX and nothing else. There are two kinds:

- An **inline formula** is one run inside any block's text:
  `{ text: '\uFFFC', math: 'x^2' }`. It is an atom -- one character of offset,
  whatever it draws as -- so the caret steps over it, `Backspace` deletes it
  whole, and no formatting, link or split can land inside it. Formulas carry
  no marks and never merge, even with an identical neighbour.
- A **display equation** is a `math` block whose `content` is its TeX, as plain
  text, like a code block's.

`@neditor/core` has no dependencies, so it ships no typesetter. Pass one as
`renderMath` -- with [KaTeX](https://katex.org):

```js
import katex from 'katex';
import 'katex/dist/katex.min.css';

const editor = createEditor({
  element: '#editor',
  renderMath: (tex, { displayMode }) =>
    katex.renderToString(tex, { displayMode, throwOnError: true }),
});
```

It may return an HTML string or a node. Return a new node each call: it is
inserted, not copied. Anything that is neither counts as a throw. The hook is
never called with empty TeX, and it is called on every keystroke in the
equation popover, so it should be fast and free of side effects. Without one,
everything still works --
formulas are typed, stored, copied and exported -- and each is shown as its TeX
source in monospace.

A renderer that throws is how the editor learns the TeX is invalid, so pass
KaTeX `throwOnError: true`. The throw is caught: the TeX is shown as source,
and `labels.mathError` is said in words -- under an equation, named as the
TeX field's description, and in the equation popover beside its field, which
is marked invalid. With `throwOnError: false` KaTeX draws the error itself, in
red, and nothing tells a screen reader. Invalid TeX is not refused: applying it
writes the formula, shown as its source, and the message is announced once as
the popover closes.

**A typesetter that arrives later.** KaTeX is about as large as the editor, so
you may fetch it on first use. `renderMath` is called synchronously, so create
the editor without one (formulas show as TeX) and hand it over when it
arrives:

```js
const editor = createEditor({ element: '#editor' });

editor.element.addEventListener(
  'focusin',
  async () => {
    const { default: katex } = await import('katex');
    editor.setRenderMath((tex, { displayMode }) =>
      katex.renderToString(tex, { displayMode, throwOnError: true }),
    );
  },
  { once: true },
);
```

`setRenderMath(renderer)` draws every formula on screen again with it -- inline
formulas, display equations and an open equation popover's preview -- and
everything drawn from then on. Each equation whose TeX it refuses is flagged as
above, which a placeholder drawn while it was loading could not do. Only the
pictures change: the document, the caret, undo history and `change` are
untouched. `null` goes back to showing TeX.

In a shadow root the page's stylesheets do not apply, so KaTeX's CSS has to be
added to the shadow root as well (a `<link>` or an adopted stylesheet there);
without it KaTeX's MathML half is not hidden and every formula is drawn twice.

**Entering math.**

- Type `$x^2$`: the closing `$` makes the formula. As in Pandoc, the opening
  `$` needs a non-space after it, the closing one a non-space before it, and no
  digit may follow the closing one -- so `costs $5 and $6` and `$5-$10` stay
  prose. While typing, a `$` typed before a digit already there closes
  nothing; otherwise the next character has not arrived when the `$` does:
  the formula is made, and a digit typed straight after it takes it back, as if
  it had never been there (undo does not step through it). `$$` is never an
  inline delimiter, a `$` inside a code span is code -- it never opens a
  formula, and one may follow it directly (`` `x$`$y$ ``) -- and `\$` inside
  TeX is TeX's literal dollar.
- Type `$$` at the start of a paragraph, or pick **Equation** in the `/` menu,
  for a display equation. `Enter` inside one adds a line of TeX.
- `⌘`/`Ctrl` + `Shift` + `E` (or `editor.openMathEditor()`) opens the
  equation popover: it edits the formula beside the caret (between two, the
  one before it), turns selected text into a formula, or inserts a new one.
  Clicking a formula opens it too, and so does the **∑** button on the
  selection toolbar -- the way in on a touch screen.
  - Selected text becomes one formula whose TeX is that text, on one line: its
    formatting and links are dropped, a line break becomes a space, and a
    formula already in it gives its TeX, a space apart from its neighbours.
  - A selection that holds nothing but formulas draws no toolbar: they take no
    marks or links.
  - It does nothing without a caret or range in a text block (a block
    selection, a code block, an equation, a read-only view), and there the
    shortcut is left to the browser.

**Editing.** A formula's TeX is edited in its popover, with a live preview;
`Enter` applies, `Escape` cancels, and **Remove** (or an empty field) deletes
an existing formula; for a new one an empty field is a cancel. Applying leaves
the caret after the formula, or before it when that is where it was; `Escape`
gives back the caret it was opened from (after the formula, when it was opened
by a click). A change to the document from outside (`setDocument`, undo, a
lock) closes the popover and discards what was typed in it. A display equation is
edited in place: its TeX is an ordinary editable host, shown above the picture
while the caret is in it. Elsewhere, once it has been drawn, only the picture
shows, and clicking it -- or arrowing into the block -- puts the caret back in
the TeX. While it is edited, or when nothing has drawn it, an equation looks
like a code block labelled `labels.mathBlockLabel`; `data-rendered` on
`.neditor-math-block` says which. Every edit is one
undo step, like any other, and applying a formula unchanged is no edit at all.
Formatting and links do not apply to an equation's TeX (or a code block's): the
toolbar does not offer them there, `toggleMark` and `openLinkEditor` do
nothing, and `setLink` returns `false`.

A known limit, Chromium and Safari: the place between a line break and an
inline formula directly after it holds no caret. Letters typed straight after
`Shift`+`Enter` (or `Enter` in a table cell) still land after the break, except
in Chromium inside a shadow root; a caret brought back to that place later is
not held there, and what is typed next lands in front of the break (after a
click in Safari, with a math renderer, at the start of the block). Firefox
types after the break throughout. `Delete` in front of such a break and
`Backspace` behind it delete the break alone (in Chromium inside a shadow
root, where the caret reads as in front of the break, `Backspace` takes the
character before it).

**Accessibility.** In an editable equation the TeX is the text assistive
technology reads and edits, and the picture beside it is `aria-hidden` and out
of the tab order, so an equation is not announced twice. Read-only there is
nothing to edit, so when there is a picture the picture is what is read (KaTeX
includes MathML for screen readers) and the visually hidden source is hidden
from assistive technology too. An inline formula is whatever your renderer
draws. Nothing here adds a role. Formulas read left to right whatever the
page's direction. Read-only, the popover does not open and a click on a
formula does nothing.

**Serialization.**

|                | Inline formula                               | Display equation                                   |
| -------------- | -------------------------------------------- | -------------------------------------------------- |
| `toMarkdown`   | `$TeX$`                                      | `$$` line, the TeX, `$$` line                      |
| `blocksToHtml` | `<span data-neditor-math="TeX">$TeX$</span>` | `<div data-neditor-math-block="TeX">$$TeX$$</div>` |

The TeX between the dollars is written as it stands, and read back from the
source between them -- so `\_`, `\|` and `*` inside a formula survive in this
reader. The one exception is a `<` followed by a letter, `/`, `!` or `?`,
which is written with a space after it (`$a< b$`), in a display equation's
lines too: written raw, it opens an HTML tag in any Markdown renderer without
a math extension, so a formula holding `<img onerror=…>` or `<script>` ran as
markup wherever the export was rendered. Math mode ignores the space (inside
`\text{…}` it is drawn); this reader keeps it, so `a<b` comes back as `a< b`, and later trips leave it as
it is. A `]` followed by `(` or `:` gets the same space (`$f[0,1] (x)$`):
written raw, `[text](javascript:…)` in a formula was a link, and a line
`[r]: …` of a display equation a link definition, to a CommonMark reader
without a math extension. A `$` in ordinary text is written escaped, `\$` (inside a backtick
code span it stays bare), and a digit straight after a formula as a numeric
reference (`$x$&#50;`), because a bare one would stop the formula closing. In a
table cell a `|` in TeX is written `\|`, as GFM requires. Pasted HTML is
recognised when it names its TeX: KaTeX output and MathML carrying an
`<annotation encoding="application/x-tex">`, a MathML `alttext`, MediaWiki's
math, and MathJax 2's `<script type="math/tex">` after what any of its output modes
drew (HTML-CSS, CommonHTML, SVG, NativeMML, PreviewHTML, PlainSource; displayed or
not),
or, with no script, the TeX annotation on the assistive MathML of a frame that
draws one formula (with no annotation either, a formula drawn as SVG reads as
that copy's text, the only text it has). A
display equation that is the whole of its paragraph becomes a `math` block. In a
list item it becomes one nested under the item only where that changes no order:
nothing the item keeps as its text stands before it on its line or follows it
anywhere in the item, since an item's text is read before the blocks under it (a
picture, which goes after the item's text, ends the line before it).
Anywhere else -- inside a line of text in a paragraph, a cell or a quote, or in a
list item with text after it (a `<div>` of it, a line after a picture, the
paragraph an item with no text of its own takes as its text) -- it becomes a
formula on a line of its own.

Copying a text range that holds a formula writes it the same way -- the TeX, not
the renderer's picture -- and pasting rendered math into a code block or an
equation takes the TeX the HTML names rather than the glyphs in its plain text.
A formula turned into an equation's text, or a code block's, keeps its TeX:
bare in an equation (spaced from its neighbours, so `\alpha` and `b` do not run
together), between dollars in code.

**What the renderer returns is never read back.** Every reader takes a formula's
TeX from its attribute or annotation and skips the markup that draws it, so no
renderer output -- and no math markup pasted from another page -- can persist in
the document as anything but TeX. The hook is called with TeX from the document,
which is untrusted, and a string it returns is inserted as HTML: it must produce
safe markup for any input. KaTeX leaves out links, images and raw HTML unless
you enable its `trust` option.

TeX still sizes and places what it draws, so the stylesheet keeps each picture
inside its own formula (`contain: paint`). An inline formula's picture is put
in a span of the editor's own (`.neditor-math__drawn`) and is one box in its
line: it moves to the next line whole, wraps inside itself, and is cut where a
part that cannot break is wider than its block, or where it draws more than a
hair outside its own box (`\rlap` at a formula's edge). A display equation's
picture, and the popover's preview, scroll inside their own boxes. A page that
replaces the stylesheet keeps those declarations. The renderer's time is the
page's as well: KaTeX's grows faster than the length of the TeX, so a renderer
for documents other people write can throw for TeX longer than it means to
draw, and the formula is shown as its source.

**Limits.**

- Some TeX has no Markdown spelling, and does not round-trip through
  `toMarkdown` (HTML keeps it). Two shapes are invalid TeX anyway: a formula
  ending in an unpaired backslash, and an equation with a line that is exactly
  `$$`. A formula holding a bare `$` is written `\(…\)`, unless it holds a `\)`
  too. One is not: in a table cell, a backtick in
  TeX beside a code span, which GFM pairs before anything else is read. Nor
  does an inline formula of about 2,000 characters or more, the furthest the
  inline reader looks back for an opening `$`. (A `](` or an autolink opener
  such as `<https://` inside TeX is the TeX's own: only a link whose `[`, or
  an autolink whose `<`, came before the formula holds its dollars as the
  URL's.) A `<` before a letter, `/`, `!` or `?`, and a `]` before a `(` or a
  `:`, come back with a space after them (above).
- Inline TeX is one line with no edge whitespace: a line break becomes a space,
  and U+FFFC and U+FFFF, which mean nothing in TeX, are dropped.
- Safari strips the `<annotation>` from HTML on the clipboard, so KaTeX copied
  from another page there arrives as the text it drew, not as a formula.
- Markdown written before this version wrote `$` bare. Loaded now, a `$…$` in
  it that fits the rule above is a formula.
- Typing `$…$` is matched as the closing `$` arrives, like every inline rule:
  another rule that fires on the way -- `*b*` in `$a*b*c$` -- has already
  taken its delimiters out of the text when the formula closes. Pasted or loaded
  Markdown reads the TeX from its source and keeps them.
- One-line `$$TeX$$` from other writers is read as an equation; `$$` with TeX
  after it that ends on a later line is not.

## Document format

A document is a flat, ordered list of blocks — a table of blocks rather than a
nested tree — so reordering and indenting never rewrite a subtree. Nesting is the
numeric `depth` field.

A block's text is a list of _runs_: slices of text carrying marks and an optional
link. That is what makes formatting interval arithmetic (split at two offsets,
flip a flag) instead of DOM surgery over partially overlapping
`<strong>`/`<em>` elements.

```json
{
  "blocks": [
    { "id": "…", "type": "heading1", "content": [{ "text": "Title" }], "depth": 0 },
    {
      "id": "…",
      "type": "paragraph",
      "content": [
        { "text": "See the " },
        { "text": "docs", "marks": ["bold"], "link": "https://example.com/" },
        { "text": " for details." }
      ],
      "depth": 0
    },
    { "id": "…", "type": "todo", "content": [], "depth": 0, "checked": false }
  ]
}
```

A run can instead be an inline formula, `{ "text": "\uFFFC", "math": "x^2" }`
(see [Math](#math)).

Runs are canonical: marks are sorted, empty runs are dropped, and adjacent runs
with identical formatting are merged (formulas never are). Two documents that look the same are
therefore deeply equal.

A block nests at most 32 levels deep. `normalizeDocument` and `normalizeDepths`
flatten a deeper chain onto level 32, and an indent that would take a block, or
a block it carries, past it does not happen.

A numbered list goes on until a block of another type at its depth or
shallower; blocks nested under an item do not interrupt it. It counts from 1,
or from the `start` of the item that begins it: a whole number from 0 to
`MAX_LIST_START` (999,999,999, the nine digits CommonMark allows). An item
that continues a list ignores its own `start`, and `normalizeDocument` drops
it there, along with a `start` of 1. The number goes with its item: moved,
the item takes it along, and with the first item deleted the list counts from
1 again. Enter at the start of the first item gives the number to the line it
opens above.

```json
{ "id": "…", "type": "numbered_list", "content": [{ "text": "five" }], "depth": 0, "start": 5 }
```

`normalizeDocument()` fills in missing fields, drops unknown marks, and migrates
the pre-rich-text `text: string` shape, so content from a database or an older
schema is safe to pass straight to `setDocument()`. It also cuts a stored table
to its first 1,000 rows and each row to its first 64 cells, so check a table
that may be larger against `MAX_TABLE_ROWS` and `MAX_TABLE_COLUMNS` first; drops
a table's `content` (its text is in `rows`); reads a cell stored as a string as
its text; and reads a callout's `icon` by the rule in
[Callouts and toggles](#callouts-and-toggles).

| Stored                                                                                       | Read as                                                                 |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `blocks` that is no array, or has no usable entry                                            | one empty paragraph                                                     |
| an unknown `type`                                                                            | `paragraph`, content kept                                               |
| a missing, empty or repeated `id`                                                            | a fresh id (the first holder keeps a repeated one)                      |
| a `depth` that is not a whole number from 0                                                  | 0 for a non-number or a negative, a fraction truncated; then re-clamped |
| `checked`, `collapsed`                                                                       | true only for the boolean `true`                                        |
| a `start` that is not a whole number from 0 to `MAX_LIST_START`, or that no list begins with | dropped                                                                 |
| a code block's `language` that `isCodeLanguage` refuses                                      | dropped                                                                 |
| a refused image `src`                                                                        | `''`: the block stays, an empty image                                   |
| an image's `width` that `isImageWidth` refuses, or with no source                            | dropped                                                                 |
| a table with no usable `rows`                                                                | an empty 3 by 3; ragged rows are padded to the widest                   |
| a table's `align`                                                                            | cut or padded to the width, other values `null`; dropped if none is set |
| a link the read rule refuses (`example.com`)                                                 | no link; `//a.b` becomes `https://a.b/`                                 |
| marks, links and formulas in `code` or `math`                                                | plain text, a formula as its TeX                                        |
| a field the block's type does not hold                                                       | dropped                                                                 |

The last row means a field of your own on a block does not survive
`setDocument`: keep such data beside the document, keyed by block id.

### Validating a stored document

`normalizeDocument` repairs whatever it is given, which suits loading. A
server deciding what to store wants to refuse instead, and say why.
`validateDocument(value)` (in every entry, so it runs in a worker) does
that, and is never stricter than the editor: every document
`normalizeDocument` returns passes, and so does every document the editor
makes. A validator of your own that is stricter than the editor refuses the
whole document, so a note the reader can open and edit can never be saved
again.

```ts
import { validateDocument } from '@neditor/core/model';

const result = validateDocument(JSON.parse(body));

if (!result.ok) {
  // { code: 'url', path: ['blocks', 3, 'content', 0, 'link'], message: '…' }
  return reject(result.error);
}

store(result.doc); // normalized: canonical, and a copy
```

It returns the first problem it finds, as a `code`, a `path` of keys from
the document and a `message` in English. It refuses:

| `code`          | what                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `type`          | a value of the wrong kind, or a missing `content`; a table cell that is a string                          |
| `unknown_field` | a field the model does not have (`text` from before rich text too), or one the block's type does not hold |
| `block_type`    | a missing `type`, or one this version does not have                                                       |
| `mark`          | a mark not in `MARKS`                                                                                     |
| `id`            | a missing or empty `id`, or one an earlier block has                                                      |
| `depth`         | a missing `depth`, or one that is not a whole number from 0 to `MAX_DEPTH` (32)                           |
| `start`         | a `start` that is not a whole number from 0 to `MAX_LIST_START`                                           |
| `language`      | a code block's `language` that `isCodeLanguage` refuses                                                   |
| `width`         | an image's `width` that is not a whole percentage from 1 to 100                                           |
| `align`         | a table's `align` that is not a list of `'left'`, `'center'`, `'right'` and `null`                        |
| `url`           | a link or an image source the editor would drop as unsafe (`javascript:`, `ftp:`)                         |
| `table_size`    | more than `MAX_TABLE_ROWS` (1,000) rows, or more than `MAX_TABLE_COLUMNS` (64) cells in a row             |

Everything else `normalizeDocument` would tidy is accepted, and comes back
tidied in `doc`: sorted marks, merged runs, `\r` and control characters,
depths more than one level below the block above, a ragged table, an `align`
longer or shorter than the table is wide, a callout
icon longer than one character, a `start` no list begins with, text on a
divider, marks or a link on a formula. It sets no limit on size: how much text, how many blocks or how
large an image a host stores is the host's to bound. The readers' blocks are
not a document until `normalizeDocument` has clamped their depths, so
validate what it returns, or what the editor's `getDocument` returns.

The rich-text operations are exported if you want to build content
programmatically: `richFromPlainText`, `richSlice`, `richSplit`, `richConcat`,
`richInsert`, `richDelete`, `richSetMark`, `richToggleMark`, `richSetLink`,
`richActiveMarks`, `richActiveLink`. All are pure and offset-based: an offset that
is `NaN` or missing is read as 0, a fractional one is truncated and one outside
the text is clamped into it, and `richSetMark`, `richToggleMark` and
`richSetLink` over an empty or reversed range return the content as it stands.
`richSlice` over a reversed range is empty, while `richDelete` orders its ends.
A mark or a link is never put on a formula. The operations keep text as given:
build with `createBlock`, or pass the result through `normalizeDocument`, to
have `\r` and control characters read as the model holds them.

`richSetLink(content, start, end, href)` reads `href` as a destination found
in content, not as typed input, and stores it sanitised (`//a.b` as
`https://a.b/`). A refused `href` (`javascript:…`, `''`) changes nothing; only
`null` clears a link. A bare `example.com` is a relative path to it: for typed
input pass `sanitizeUrl(href)`'s answer, as `editor.setLink` does.

`createBlock(type = 'paragraph', content = [], depth = 0)` builds the block as
its type holds it: no content for a divider or a table, plain text for `code`
and `math` (no marks, links or formulas), `\r\n` and a lone `\r` read as `\n`,
a vertical tab or form feed too, and every other control character but the tab
dropped. It fills the type's own fields: `checked: false`, `icon:
DEFAULT_CALLOUT_ICON`, `collapsed: false`, an empty `src` and `alt`, an empty 3
by 3 table. It does not validate `type` or `depth`.

The structural operations (`moveBlocks`, `indentBlocks`, `duplicateBlocks`,
`removeBlocks` and the rest) return a fresh array even when nothing changed, so
compare with `sameBlocks`. `removeBlocks` of every block answers one new empty
paragraph.

## Copying and pasting

### What comes in is parsed

Content arriving from outside the editor is **parsed, never inserted as
markup**. `<script>`, `<style>`, `<noscript>`, `<template>`, `<object>`,
`<iframe>`, `<svg>` and the document-head elements are dropped with everything
in them; any other element is read for its text. Only `http`, `https`, `mailto`
and `tel` links survive, with relative (`./page.md`), site-relative (`/path`)
and in-page (`#id`) destinations: `javascript:` and `data:` hrefs are stripped while their text is
kept.

**Destinations.**

- A destination with no scheme that looks like a host (`example.com/docs`)
  becomes `https://…` where it is typed: in the link editor, the image popover,
  `setLink`, `setImage`, or a Markdown link typed into a block. Not where that
  very path stands already: `post.md` given again, or made `post.md#intro`, is
  still the path. Write any other relative path with its `./`.
- Read out of content (a pasted or dropped Markdown destination, an HTML `href`
  or `src`, a stored document) the same destination is a relative path
  (`README.md`, `logo.png`), kept as it was written: never a host, and
  resolved by the page that shows it.
  Any other scheme, or a `:` that could be read as one, is refused.
- A destination that is only an email address (`me@example.com`), or an address
  and a query or fragment (`me@example.com?subject=Hello there`), becomes
  `mailto:…` with the query percent-encoded, typed or read alike.
- A user name or password in front of an `http` or `https` host is dropped,
  because all it still does is disguise the host:
  `https://google.com@evil.test` links to `https://evil.test/`.
- `/path` and `#id` are kept as written, typed or read, and `//host/…` becomes
  `https://host/…`. A `/path` copied from another site therefore links into
  your own origin.

**Drops.** A native drop is cancelled and its payload re-entered through the
same parser, because the browser's own default is to write the dragged fragment
straight into a live editing host, and the editor would then read that fragment
back as the block's own content, so nothing later would render it away. The
cost is that dragging text _inside_ the editor copies rather than moves: the
native move is one gesture, and refusing the drop refuses both halves of it.
Use the gutter's **⠿** handle to move blocks.

A drop is inserted where the pointer let go, never over a selection left
elsewhere; dropped on a picture or a divider it goes after that block, at its
depth. Only the drag's HTML and plain text are read, so a file drag inserts
nothing.

**Loaded documents.** The same holds for documents loaded with `setDocument`:
`normalizeDocument` sanitizes every link and image source, so a document
written by another user is safe to render. This is enforced at the point every
run is constructed, not at the paste boundary alone.

**Control characters.** No control character but the tab and the line feed
enters the document.

- A `\r\n` or a lone `\r` is a line break like `\n` (spelled in Markdown as
  `&#13;&#10;` too), and so is a vertical tab or a form feed: PowerPoint's
  `line1\vline2` is two lines, and one that ends a pasted block adds no line.
- Every other C0 control (a NUL, a bell, an escape), DEL and the C1 controls
  are dropped.
- Pasted plain text, pasted HTML, Markdown, a callout's icon and a stored
  document through `normalizeDocument` are all cleaned the same way, so what is
  pasted is what is saved and what is loaded again.

Pasted HTML is parsed by the browser's own parser before the editor reads
anything. Past a few thousand levels of nesting, Chromium's parser takes time
that grows with the square of the depth: 16,000 nested `<details>` (about
450 KB) take about 6 seconds there. No application writes HTML that deep; it
is a known limit, and the editor's own reading is bounded and linear.

### HTML becomes blocks

`<h1>`–`<h6>`, `<p>`, `<ul>`/`<ol>` (including nested lists), `<li>` with a
checkbox, `<blockquote>`, `<pre>` and `<hr>` map onto block types. `<b>`,
`<i>`, `<u>`, `<s>`, `<code>`, `<sub>`, `<sup>`, `<mark>` and inline
`font-weight` / `font-style` / `text-decoration` / `vertical-align` (`sub` and
`super`) map onto marks. So content from Word, Google Docs and other
editors keeps both its structure and its formatting.

- `<strong>`, `<em>`, `<ins>`, `<del>`, `<strike>`, `<kbd>`, `<samp>` and `<tt>`
  map the same way, and an inline style has the last word over its tag:
  `font-weight` of 600 or more is bold, and `<b style="font-weight: normal">`
  (Google Docs' wrapper) is not.
- An inline wrapper around whole blocks (`<b>`, `<a href>`, a styled `<span>`)
  gives its marks and link to each block inside it; a `<div>`'s own style does
  not.
- `<dt>` and `<dd>` are paragraphs. Other block elements (`<address>`,
  `<aside>`, `<center>`) are lines of the paragraph around them.
- A heading, quote, code block, table, rule or picture inside a list item
  becomes a block nested under it. A quoted list is nested under its quote, and
  a quote of nothing but a list or a picture is that list or picture.
- A pasted `<img>` with no usable `src` takes the largest absolute candidate of
  its `srcset`, then of its `<picture>`'s sources; one with none (`cid:`,
  `file:`) is skipped.
- HTML that holds nothing (a lone `<meta>`) falls back to the plain text.

**A link's own underline is how links look, not a mark.** A
`text-decoration: underline` on or inside an `<a href>` (as Google Docs writes
every link, and as a browser copies one) is not read as underline, though a
`<u>` there still is.

**Checklists.** An `<li role="checkbox">` is a to-do too, checked when
`aria-checked="true"` (Google Docs checklists). So is an item whose text starts
with `[ ]`, `[x]`, `☐`, `☑` or `✅`, without that prefix.

- The item's own checkbox picture is no image block and is never loaded,
  wherever the item is read (in a table cell too).
- The checkbox picture is the item's leading picture when it states a size no
  larger than a bullet (24px) or an `aria-roledescription` names a checkbox, whatever its alt text says (an
  application writes that in its reader's language). Any other leading picture
  is the item's image.
- A strike-through covering all of a checked item's text is dropped.

**Word lists.** Word's list paragraphs (`mso-list:… levelN`) become list items
at their level, without the marker.

- Numbered when the marker Word wrote is a number, with or without its full
  stop (`1`, `1.1`, a legal `1.01`, a multilevel `1.1.`), or a letter or a
  roman numeral (`viii.`) with its punctuation. Bulleted otherwise, picture
  bullets included.
- A numbered list keeps the number its first item was drawn with when that
  marker is one decimal number (`3.`, `3)`, `(3)`, `3`), so a list copied from
  its middle starts at 3. A letter, a numeral, a multilevel `2.3.` or a number
  past `MAX_LIST_START` gives none, and the list is drawn from 1. A list
  directly after another at its level goes on with that one's numbers, and a
  copy that starts in a sublist and goes on to the outer list is one list,
  numbered from its first item.
- A picture in an item's text is the item's child image.
- A `List Paragraph` without `mso-list` is Word's style with no numbering, and
  stays a paragraph.

WebKit strips the `mso-` styles from a paste out of Word. Where none are left,
a `MsoListParagraph` is read as an item when its text starts with a marker and
Word's wide gap after it, and the level is then read from the indent, in
whichever unit Word wrote it (`pt`, `in`, `cm`, `mm` or `px`), at Word's 36pt
(half an inch) a level. A marker there
is:

- a bullet glyph (`·`, `•`) or a number with its punctuation (`1.`, `(2)`,
  `1.1.`);
- only with Word's spacer after it (the 7pt span WebKit keeps and real Word
  lists always carry): a bare number (`1`, `1.1`), a letter or roman numeral
  with its punctuation (`a)`, `(iv)`, `viii.`), a character that stands in for
  a Wingdings or Courier New bullet (`o`, `§`, `Ø`, `ü`, `v`, `q`, `n`, `*`,
  `-`), or a picture no larger than 24px.

So `2024   Annual results`, `o  clock`, `Yes.  We agree.`, `Dr.  Smith`,
`(c)  2024 Acme` and an icon a note starts with stay text, and a screenshot
first in the paragraph stays a picture. Any other first word (`Caution:`,
`Results.`) is text.

### Whitespace

Whitespace is read as a browser draws it.

- **In a block that does not say otherwise** (a paragraph, a heading, a
  `<div>`, a table cell), each run of spaces, tabs and source line breaks is
  one space, and none stands at the start or end of a line. So a page's
  line-wrapped, indented `<p>` source, which Firefox copies as it is, pastes as
  one line.
- **Text styled `white-space: pre`, `pre-wrap` or `break-spaces` keeps its
  whitespace exactly, and `pre-line` its line breaks**, element by element: one
  such `<span>` keeps its own spaces, while the source indentation around it
  still collapses.
- **A block itself styled `pre-line` is read as it stands**, its spaces kept
  along with its line breaks, since keeping a space a browser would have
  collapsed loses nothing. So is one a stylesheet makes `pre-line`, a paragraph
  after a blank line in a table cell or a bare list item included: Firefox
  writes its plain text as preformatted, byte for byte as its `pre-wrap`
  twin's, and the two cannot be told apart. (A known limit: the source spaces
  `pre-line` never drew are pasted.)
- **`<pre>` and `<textarea>` keep their whitespace** unless the element itself
  says `white-space: normal`. (A `<pre>` read as a block of its own is a code
  block whatever it says; the exception is for one inside another block's
  text.) `<code>`, `<kbd>` and `<samp>` are drawn `normal`
  by default, like the paragraph around them.
- **A block's last newline** (or a vertical tab or form feed, read as one) ends
  its last line and adds none, a code block's included.
- **The first and last text of a paste land mid-line**, so one space there
  stays: `<p>Hello </p><p>World </p>` reads `Hello` and `World `.

**A lone no-break space.** A block, list item, table cell, toggle title, figure
or table caption, or a container (`<div>`, `<dd>`) whose whole content is one
no-break space (Word's blank line, its empty cell, webmail's
`<div>&nbsp;</div>`) reads as empty, unless a style preserves whitespace there.
A container's is a blank line, which is trimmed at either end of the paste. A
no-break space beside any other character is kept.

**WebKit's no-break spaces.** A space WebKit converted to a no-break space at
an element boundary (its `Apple-converted-space` span) is read back as an
ordinary space. A run of them, or one
beside another space, is never collapsed away. A lone one collapses like any
space (WebKit writes the undrawn space at the end of a line or a block that way
too), except one that starts the copy: that is the space a drag began at (after
`Sentence.` in `Sentence.  Next`), and stays, as the same space in Chromium's
copy does.

#### Firefox: the plain text decides

Firefox copies a page's classes rather than its styles. So for a block whose
HTML does not say how its whitespace is drawn (no inline `white-space` on it or
around it, as Chromium and WebKit always write), the clipboard's `text/plain`,
which Firefox writes as the text was drawn, decides. Each block is matched
where it stands in the plain text, and each run of whitespace in it is kept as
written where the plain text holds exactly that run there. A paragraph or a
chat message a stylesheet made `pre-wrap`, ASCII art in a `pre`-styled one and
GitHub's space-preserving `code` keep their lines and spaces, while the source
wrapping beside them still collapses.

**A lone space at a start.** Firefox writes no leading space it did not draw
(`<p> lead</p>` copies as `lead`), so:

- a lone space a block starts with is asked about too: the indented line of a
  `pre-wrap` verse keeps it, and in a table cell it counts as the start of a
  line, since Firefox writes a tab between cells;
- a space that starts a line inside a block (after a `<br>`, or at a paragraph
  within it) is asked about the same way: `one<br> two` in a `pre-wrap`
  paragraph keeps it, and Firefox leaves it out where it was not drawn;
- known limit, the very start of a copy: a drag begun on the first letter of a
  block whose source starts with spaces (`<p>  Hello</p>`, `<li>  Hello</li>`)
  copies them collapsed to one, though none was drawn, and that one space is
  pasted, because the two cannot be told apart: a drag begun after `Sentence.`
  in `Sentence.  Next` copies the space it drew and selected in exactly the
  same HTML and the same plain text.

**Firefox's indentation.** Firefox's plain text indents every line by four
spaces for each `<ul>`, `<ol>`, `<dd>` and `<blockquote>` the text is in,
counted for the element the text stands in, so a quote in a quote or a list in
a table cell is indented further than its block. Where a line starts with
exactly that indentation it is Firefox's, not the block's:

- a quote's or a list item's drawn leading space is the one after it;
- a line break in a `pre-wrap` quote or item is matched with it after the
  break. An empty line has none, and two paragraphs in one item or quote stand
  a blank line apart, as they do with no indentation at all (in a table cell,
  or in the bare `<li>`s of a drag begun inside a list, where the second one's
  drawn leading spaces are kept too);
- a `<li>    item`, or a `normal` `<li>one<br>    two`, whose spaces were never
  drawn pastes without them, even when there are exactly as many as Firefox's
  indentation;
- in a block with no indentation of its own (a table cell, a bare `<li>`) each
  line is matched past the indentation of the element it starts in, so a list,
  quote or definition inside a cell reads the same way;
- known limit: Firefox starts each line of a `<blockquote type="cite">` (a mail
  client's quoted reply) with `>` instead, which none of its text is matched
  past, so the whitespace in one is read collapsed even where a stylesheet drew
  it.

**Spaces at an end.**

- Spaces that end a line where a block ends there collapse, as any block's own
  end does, whatever the plain text holds, since Firefox writes a `<dd>`'s
  trailing space drawn or not (a `pre-wrap` definition's drawn one included).
  The exception is where the gap to the next line matched whole, as it did
  before each line was matched on its own. Within one block they stand where
  the plain text holds exactly them.
- A lone space a block ends with is asked about only in a table cell, and
  counts only at the end of its row, since before the tab Firefox writes a
  cell's trailing space whether it was drawn or not. Any other block's
  collapses, because Firefox writes the one a pretty-printed
  `<li>first <code>x</code> </li>` ends with whether it was drawn or not. The
  paste's last block is the exception above: its last space stays.

**A block the plain text spells differently** (an image's alt text, a `<q>`'s
quote marks) or leaves out is read collapsed, and costs the blocks after it
nothing. A table cell after it in its row is looked for once more right after
the next tab on the row's line. A row whose first cell is empty, holds only a
picture or is spelled differently is placed at the start of the first line
after the last block matched, since Firefox writes each row on a line of its
own.

### The edges of a selection

A selection begun just past the end of a line (or ended at the start of one)
crosses a line break the reader did not select, and browsers write it into the
copy. Neither form opens or closes the paste with an empty line, nor splits the
paragraph it is pasted into.

- **Chromium and WebKit** write a `<br class="Apple-interchange-newline">` that
  is the fragment's first or last leaf: at its top level, or inside the first
  block, list item or link. Such a break is dropped wherever it is that first
  or last leaf, together with every element that held nothing else (WebKit
  writes the one a drag begun in a closed `<details>` crossed inside the
  `<details>`), though never a table's cell. A break of that class anywhere
  else is an ordinary line break.
- **Firefox** writes the block it left, emptied. A block whose content draws
  nothing draws no line in the page it came from, so one at either edge of the
  copy (or first or last inside the list, quote or `<details>` at that edge,
  though not inside a table's cell) is dropped, without asking the plain text,
  which on a pretty-printed page starts with the source's own newlines.
  "Draws nothing" is: no text but the source's indentation, no `<br>`, no
  picture, player or control, only empty inline elements or empty blocks inside
  it, as Firefox writes the paragraph, heading, list item, `<pre>` or
  `<details>` a drag left (`<p><a href="…"></a></p>`, `<h2><span></span></h2>`,
  `<details><summary></summary></details>`). Only one such block is dropped at
  each edge: a second empty block beside it is a line the reader selected.

Kept:

- a block element holding a `<br>` (`<p><br></p>` is a line a reader can
  select). But a `<br>` that is all a loose `<div>` holds, as Gmail and Outlook
  write an empty line (`<div><br></div>`), or one standing alone between
  blocks, is a blank line between the blocks around it, and at either end of
  the paste, with nothing to stand between, it is trimmed;
- a block that declares its own `white-space`. This editor's writer marks every
  block that way, a code block's `<pre>` and a toggle's `<details>` included,
  so an empty paragraph, code block or toggle it wrote is pasted as the empty
  block it is;
- whitespace a style or a `<pre>` keeps, and a no-break space;
- this editor's HTML from before it marked its blocks;
- a copy of nothing but empty blocks.

**ProseMirror (and so Tiptap)** says where its copy's edges are, in the
`data-pm-slice="<openStart> <openEnd> …"` its first element carries. An end it
marks closed (`0`, as a select-all copy does) is whole blocks the reader
selected, and its empty blocks are kept. An open end is a drag's, and its empty
blocks go as any other's.

**`<details>` on the start edge.** A drag begun in a `<details>`' body leaves
its `<summary>` out of the copy, and WebKit writes the start tags of every
closed `<details>` a drag crosses at the front, around everything after them.
So a `<details>` on the copy's start edge with no summary of its own (nor one
in WebKit's content slot) is read as its body, in its place and at its depth:
the answers paste as paragraphs, never as an empty toggle the reader's text is
indented into.

- "On the start edge" is the first element, its first child and so on down,
  through the page's own wrapper (a `<div class="faq">`, a `<section>`),
  Chromium's and WebKit's content slot around a nested `<details>` and an
  editor's content `<div>`.
- One with its summary, one anywhere after the start, and one a closed
  ProseMirror slice starts with are toggles as before. One that draws nothing
  is decided by the emptied-block rule above.
- A whole summary-less `<details>` at the very start of a paste cannot be told
  from a drag's, and is read as its body too.

**Known limit, Chromium.** A drag that starts before a `<details>` and ends
anywhere inside it (in its summary or in its open body, open or closed, in a
wrapper or not) can copy the rest of the page after that `<details>` as HTML:
text the reader never selected, though the plain text is only what was
selected. The paste then holds all of it. That HTML is what a copy running to
the end of the page would write, so the reader cannot tell it from one; ending
the drag outside the `<details>` takes only the selection.

### Plain text is Markdown

When the clipboard carries no HTML, the plain text is parsed as **Markdown** —
`# `, `- `, `1. `, `> `, `- [x] `, `---`, fenced code and `$$` equations, plus the
inline rules. `####` to `######` are headings of the fourth to sixth level, as
`<h4>` to `<h6>` are from HTML. An ATX
closing sequence is dropped (`## Title ##` is the heading "Title"), while
`Title#` and `Title \#` keep their hashes; seven `#`, or `#a` with no space, is
a paragraph.
So do setext headings (a line of one or more `=`, or two or more `-`, directly
under a paragraph's line), `~~~` fences, and an image inside a line, which cuts a paragraph into
text, picture and text as an inline `<img>` does (a linked badge is its
picture, with its link; inside another link's label it is the inner link, so the outer
brackets stay text), and goes inside any other block, after its text -- on
paste only: typing makes no picture, so a typed
`![a](https://a.test/b.png)` is a `!` and a link to that address (with a
destination the link rule refuses, such as a bare `b`, it stays text). Indented code,
reference links and footnotes are read as text. Indentation is nesting: a line
indented under another becomes its child, so a pasted line's leading spaces
become its depth: two columns make a level (a tab counts as two), for every
kind of block. A numbered list starts from the number its first item is
written with -- `5. five`, `<ol start="5">`, a lone `1986. A great year` --
and the items after it count on from there, as CommonMark reads them. Under a
line of prose only `1.` starts a list, so `in\n1986. A great year` stays
text. A number the model cannot start from (ten digits, a negative `start`)
or an `<ol>` straight after another, which the model draws as one list, is
read as paragraphs that keep their numbers as text. A numbered item pasted
into the middle of text keeps a number of its own (`5. `) in front of its
text.
One line becomes one block, so soft-wrapped prose arrives as several paragraphs.
A line ending in a single backslash continues into the next as a line break;
trailing double spaces do not.

- A to-do is `- [ ]` or `- [x]` (any list marker, either case) or the bare
  `[ ] ` / `[x] `; the typed shortcut `[] ` is a paragraph when pasted.
- Three or more `-`, `*` or `_` alone on a line are a divider; the spaced forms
  (`- - -`) are not read as one.
- A fence's info string is kept as the block's `language` when its first word
  passes `isCodeLanguage` (see [Code blocks](#code-blocks)). A fence closes on a
  line of the same character at least as long as its opener; one that never
  closes takes the rest of the paste, and so does a `$$` line.
- An `<img>` tag alone on a line, its attributes in double quotes, is an image
  (see [Images](#images)). Any other tag stays text.
- YAML front matter at the very top of the text (`---`, a `key:` line, and a
  later `---` or `...`, with no key of more than three words, and no blank line
  where one is of several) is one code block whose `language` is `frontmatter`,
  as it was written, and is written back between its `---` lines while it opens
  the document. TOML's `+++` is read as text.
- A title is read with its link or image (`[a](url "title")`). A link's is
  dropped; an image's becomes its caption, unless it has one.
- LaTeX's own delimiters are read, as chat assistants write them: `\(…\)` in a
  line is an inline formula, and so is `$$…$$` there, but not with a third
  dollar beside it (`$$-$$$` is a price range); `\[ … \]` is a display
  equation where each bracket has a line to itself, or where the pair fills its
  lines. That last, and `$$…$$` with a space next to either `$$`, ask for what looks like
  TeX: a command, `_{`, or a `^` or `=` with spaces inside both delimiters
  (`\[ PV = nRT \]`) or with no word of three letters. `\[note\]`,
  `\[level=info\]` and the footnote `\[^1\]` are still text.
- `> [!WARNING]` and its like are callouts, with what is quoted under them (see
  [How blocks are written](#how-blocks-are-written)).

Inline parsing replays the same rules used while typing, so pasting `**a**` and
typing it give the same result. These things differ, because a paste sees the
whole line and typing only what is before the caret: a link destination that
never closes on its line (`**see [docs](x**`, or `[a](<b and *y*` with no `>)`)
is not a link, so the formatting after it applies, where typing waits for the
`)` that may be the next key; a backslash escape is honoured when pasted
(`\*a*` is literal `*a*`; in a link destination `\$` is `$`), where a typed
backslash stays a backslash -- including one inside a code span, which a paste
reads as an escape and CommonMark does not; a numeric character reference at
the edge of a block, or at the start of a line after a soft break (`a&#32;`, how
the writer spells edge whitespace), is decoded when pasted and stays its
characters when typed; and a rule that fires inside a
formula while it is typed has already taken its delimiters out of the TeX by
the time the closing `$` arrives (`$a*b*c$` typed is `abc`, pasted `a*b*c`).
Beyond those: a destination with no scheme is a host typed and a relative path
pasted (above); an image is a picture only when pasted; a reference straight
after a formula (`$x$&#50;`) is decoded when pasted; and `<br>` in a heading or
a table cell is a line break pasted and five characters typed.

A pasted backslash escapes only the characters the writer escapes
(``\ ` * _ [ ] ~ | < > # + - . ( ) ! & = $``); before anything else it stays
a backslash, where CommonMark would drop it. In a destination it escapes any
ASCII punctuation.

### Where a paste lands

Where the paste lands depends on its shape:

- A **single paragraph** is inserted at the caret, so pasting a phrase into the
  middle of a sentence still works -- even into an empty block, or over a
  block's whole text, which keeps its type. So is the text of any other single block of prose (a heading, quote,
  list item, to-do, toggle or callout), which takes the type of the block it
  lands in, except in an empty block, which it replaces (below).
- **Several blocks** splice into the document: the first merges into the block
  you are in, and the last absorbs whatever followed the caret. They keep their
  own shape, from the depth of the block you are in. Pasted into a toggle's or a
  callout's own text, they become its children, as Enter makes them, and a
  collapsed one opens (an empty one is never replaced: it takes the first as
  its own text and the rest as its children; at the start of one with text
  they go in front: the bullets below). A collapsed toggle the
  paste brings is opened if anything of yours would end up under it.
- A **table, image, divider, code block or equation** is spliced in whole
  rather than merged -- an equation's TeX is not prose, nor prose TeX -- because
  only its text would survive the merge, and the text that followed the caret
  gets a block of its own rather than being parked in a field a divider or a
  table never draws.
- At the **very start of a block with text** (or with blocks nested under it,
  but for an empty toggle or callout, whose paste nests under it as above),
  several blocks, or one that cannot merge, go in front of it instead, and it
  stays itself -- its type, id, check, icon and children. A last pasted block
  of prose at the paste's own top level joins its text to the start of it; one
  nested in what was pasted (a `<details>` body) stays where it was pasted.
- Into an **empty block** -- or one whose whole text is selected -- with
  nothing nested under it, anything but a single paragraph replaces it rather than leaving a blank
  line above: it becomes the first pasted block, keeping only its id and
  depth.
- With **blocks selected**, the paste replaces them.
- Lines follow `Enter`. Pasted into a toggle's or a callout's own text, they
  become its children. **Plain lines** — text with no Markdown structure of its
  own and no HTML beside it — pasted into a list item or a to-do become further
  items at its depth, and the item you pasted into keeps its type and its check.
- Into a **code block**, the paste is its text, with Windows and classic Mac line
  endings read as newlines.
- Into a **table cell**, the paste is the cell's text: each block a line, a
  table as tab-separated lines, an image as its caption linked to its source,
  an equation as an inline formula. The grid never changes.
- A pasted **divider** always gets a paragraph after it, with the caret in it.
  The text after the caret, when the last pasted block cannot take it, goes
  into the block `Enter` would make there: a paragraph after a heading, an
  unchecked to-do after a to-do.

Either way it is a single undo step.

### Inserting blocks

`editor.insertBlocks(blocks, { at })` puts blocks of your own into the
document as a paste of them would, as one undo step. They go through
`normalizeDocument` first, so an unsafe link or image source is dropped as it
would be from a stored document, and each block gets a fresh id.

`at` is an `InsertPoint`, `{ blockId, offset?, cell? }`:

- **With `offset`**, the blocks go into the block's text there (a table's
  through `cell`, as `getSelectionState()` names it), landing exactly as a
  paste there lands ([above](#where-a-paste-lands)): a lone paragraph joins
  the text, an image splits the paragraph, a code block or a table cell takes
  their text. An offset past the text is its end.
- **Without one**, and in a divider or a table with no `cell`, they go after
  the block and everything nested under it, at its depth.
- **Without `at`**, they go where a paste would: at the caret, or at the end of
  a selected range; after a block selection; with neither, at the end of the
  document, in place of an empty last paragraph.

Nothing is deleted to make room, a selected range included. Afterwards the
caret is where a paste leaves it, and a block selection becomes the inserted
blocks; inserted blocks with no text to put a caret in (an image after a
block) are selected. `insertBlocks` answers `false`, changing nothing, in a
read-only or destroyed editor, for an empty list, and where `at` names a block
or cell the document does not have, or a block hidden in a collapsed toggle,
with an offset or without.

### Files

For image files, pass [`uploadImage`](#uploading) and the editor does the rest.
Otherwise only `text/html` and `text/plain` are read from a paste or a drop. The
`onFiles` option is offered the files first, with the place the paste or drop
would have put its content:

```js
const editor = createEditor({
  element: '#editor',
  onFiles(files, { at }) {
    const image = files.find((file) => file.type.startsWith('image/'));

    if (!image) return false; // the editor reads the paste as usual

    const reader = new FileReader();
    reader.onload = () => {
      editor.insertBlocks(
        [{ id: '', type: 'image', depth: 0, content: [], src: reader.result, alt: '' }],
        {
          at: at ?? undefined,
        },
      );
    };
    reader.readAsDataURL(image);

    return true; // taken: the editor inserts nothing of this paste
  },
});
```

- **Return `true`** to take them: the editor inserts nothing of that paste or
  drop. Anything else, and it carries on as if there were no hook, reading the
  HTML and plain text beside the files. A hook that throws is reported to
  `onError` and counts as `false`.
- **`context`** is `{ source: 'paste' | 'drop', at, data }`. `at` is read when
  the event happens, so an insert after an asynchronous read or upload still
  goes there; for a paste over a range it is the range's end. A drop in the
  margin, beside or below the blocks, gives the place a press there puts the
  caret: the nearest text, or below the last block, that block where it is an
  empty text block, else the end of the document. `at` is `null` for a paste
  with neither a caret nor a block selection in the editor, which the example
  passes on as no `at`. `data` is the event's `DataTransfer`: an
  image copied from a web page often arrives as a file _and_ as HTML naming the
  original, and you may prefer the HTML.
- With a hook set (or `uploadImage`), a drag carrying files is accepted anywhere over the editor,
  so a file let go of in the margin reaches the hook rather than the browser,
  which would open it in place of the page. In a read-only editor the hook is
  never called.

### Copying

Copying selected blocks writes Markdown to `text/plain` and HTML to `text/html`,
with genuinely nested `<ul>`/`<ol>` so depth survives a round trip through
another application. In the HTML a line break made with `Shift`+`Enter` is a
`<br>` and every element holding text is marked `white-space: pre-wrap`, so a
soft break, a run of spaces or a tab survives a paste into Gmail, Google Docs or
any other rich-text field -- and back into this editor when the browser drops
its private clipboard flag, as WebKit does between origins.

Copying (or cutting) **text** selected inside one block writes the characters
you selected to `text/plain` — not Markdown — and the runs as HTML, with each
line break a `<br>` and the phrase in a `white-space: pre-wrap` span, so its
spaces, tabs and indentation survive in other applications too. A range copied
out of a code block is written as a code block, a `<pre>`. It is written from the model rather than left to the
browser, whose copy carries the editor's computed styles: a link's underline
and a checked to-do's line-through read back as formatting. A paste into any
neditor reads the runs from an `application/x-neditor` entry beside them instead
of the HTML, so they merge in at the caret exactly as they were; that entry is
treated as untrusted, like a loaded document. (A block copy writes only a
marker there; anything else in that entry is ignored and the HTML is read.) A
cut is one undo step. With nothing selected, the copy is the browser's.

A browser's own copy of the editor's rendered view -- a page range drawn across
an editor, or select-all in a read-only one -- pastes the blocks the range
covers whole as the blocks they are: type, depth, to-do state, a toggle open or
closed, code, a callout's icon, and a display equation once, from its TeX. The
block a range starts or ends inside is whatever the browser copied of it, which
differs by engine: an equation cut down to its picture pastes as the picture's
text, and an empty text, code or equation block that is the first or last of
the view's blocks in the copy can be dropped, because a browser writes the
block a drag ended at the start of the same way, emptied (a divider, table or
image never is). Markup that carries the view's class and type but holds
other content beside the block's own parts is read as ordinary HTML. Three
things do not survive even a whole copy: a collapsed
toggle's children are not in the view, an image with no source has no alt text,
and a numbered list copied from its middle renumbers from 1.

### How blocks are written

Callouts are written as GitHub's alerts are, and toggles, which have no Markdown
of their own, degrade to something readable. Both still parse back:

| Block                    | Markdown                                         | HTML                                                         |
| ------------------------ | ------------------------------------------------ | ------------------------------------------------------------ |
| Callout                  | `> [!TIP]`, then `> text`                        | `<blockquote data-neditor-callout="💡">`                     |
| Callout, any other icon  | `> [!🎉] text` — the icon is bracketed           | the same                                                     |
| Toggle                   | `- ▸ text` collapsed, `- ▾ text` open            | `<details>` / `<details open>` with a `<summary>`            |
| Image                    | `![alt](src)`, then a hard break and the caption | `<figure><img><figcaption>`                                  |
| Image with a link        | `[![alt](src)](href)`                            | the same, the `<img>` in an `<a href>`                       |
| Image with a width       | `<img src alt width="50%" />`, then the same     | the same, with `style="width: 50%"` and `data-neditor-width` |
| Image with no source yet | `![alt]()`                                       | `<figure data-neditor-image>` (no broken `<img>`)            |
| Table                    | a GFM table                                      | `<table>` with `<thead>` / `<tbody>`                         |
| To-do                    | `- [ ] text` / `- [x] text`                      | `☐ ` / `☑ ` and the text, state in `data-neditor-checked`    |
| Depth outside a list     | indentation                                      | `data-neditor-depth` (a margin is drawn too)                 |

List items that follow one another are written on consecutive lines (a tight
list); every other block is separated by a blank line. A blank line also stays
before a list item wherever another Markdown reader would otherwise run it into
the block above: after a paragraph, quote or picture nested under an item,
before an empty item, and before a numbered list that opens at a number other
than 1, which CommonMark lets interrupt nothing. Both forms read back the same.

Elsewhere a callout still reads as a quote and a toggle as a list item; a
`<details>` pasted from anywhere else becomes a toggle, open when it says
`open`, with its body nested one level under it. The callout's icon is bracketed rather than merely leading so
that the two directions agree: an emoji-led quote you wrote by hand stays a
quote, and an icon that is not an emoji still names a callout.

**Callout types.** A word in the brackets is a type GitHub or Obsidian names, in
any case, and each has an icon: `NOTE` ℹ️, `TIP` 💡, `IMPORTANT` ❗, `WARNING` ⚠️,
`CAUTION` 🛑, and Obsidian's `abstract` 📋, `todo` ☑️, `success` ✅, `question` ❓,
`failure` ❌, `danger` ⛔, `bug` 🐛, `example` 📝 and `quote` 💬, with their
aliases. Any other word is a note. A callout with one of those icons is written
as the type; one character is an icon itself. The callout's text is what follows
the brackets (Obsidian's title; its fold sign is dropped), or the first
paragraph line under them; every other quoted line is a block inside the
callout, and blocks inside a callout are written in its quote.

Tables are faithful in both formats — a GFM table pasted as plain text becomes a
real table, cell formatting included, and a ragged one is squared off rather
than rejected. An image keeps its source, alt text, width and caption in both. `colspan` and `rowspan` are
read: a merged cell is read in the column and row it starts in, and a column is
one of the table's only where some cell starts in it, so a title or "no
results" row with `colspan="100"` over two real columns pastes as two columns,
and a cell after a wide span keeps its place; the first 64 such columns are
kept. A `rowspan` runs as far as its own row group has rows, as HTML has it (a
`<thead>`, `<tbody>` or `<tfoot>`, or the rows written directly in the table up
to the next of those), and `rowspan="0"` to the end of that group.
A table of more than 1,000 rows, pasted as
Markdown or HTML, becomes consecutive table blocks of at most 1,000 rows each,
at the same depth: no row is lost, no header row is made up for the later
ones, and a cell spanning rows across the cut still holds its column in the next
table; columns past 64 are dropped. The delimiter row is read as GFM defines it, so `| - | - |`
works as well as `| --- | --- |`, with or without alignment colons, which are
kept as the column's `align`. In HTML a column's alignment is its first body
cell's `text-align` (or `align` attribute), else its header cell's. `\|` is a literal pipe and `<br>` a line break inside a cell. In
HTML, a `<caption>` becomes a paragraph above the table; a cell holds text, so
its paragraphs and list items become lines, a table nested in it its text, and
its pictures image blocks after the table.

One GFM allowance is not implemented: a row must keep its leading pipe (the
trailing one is optional). Deciding
that `a | b` starts a table means looking ahead to the next line for a delimiter
row, and this reader works a line at a time — so the stricter rule stands rather
than risk turning a sentence containing a pipe into a table.

### The Markdown writer

The Markdown writer is defensive wherever the format is ambiguous, so what it
writes is what `blocksFromMarkdown` reads back:

- A code fence is at least three backticks, and one longer than the longest run
  inside the block, so
  a snippet that itself contains ` ``` ` comes back as one code block rather
  than three.
- A nested block is indented to its parent's content column: two spaces under
  a bullet, three under `1. `, four under `10. `. A nested code block's body is
  indented as far as its fence, which the reader strips again. (Nesting under a
  quote or a paragraph has no CommonMark spelling: other readers
  read those children as top-level blocks, or past two levels as indented
  code; this reader reads them at their depth.)
- A line break inside a heading or a table cell is written `<br>`, which every
  reader renders as one, since neither may span lines. Markdown written by
  earlier versions (`\` + newline in a heading) still reads back.
- A bare `http://` or `https://` URL is written as an autolink, `<https://…>`,
  because GFM links a bare URL up to the next space and took in whatever was
  written against it -- an escape's backslash, a line break's, a trailing
  space's reference. GFM's trailing punctuation stays outside it. A URL
  holding `*`, a backtick, a bracket or `~~` (or a `~` in struck text, or a
  `$` when a formula, a code span, a link destination or another URL holding a
  `$` follows it in the block) keeps the escaped spelling, as does a URL too
  long for a rule to reach, because an autolink's text is plain once it closes;
  so does a `www.` URL, which has no autolink spelling. GFM readers still link
  those with the backslashes in.
- A link or image destination holding a paren, a space or an angle bracket is
  written in the `<…>` form, where a paren needs no escape. In either form a
  backslash is doubled and a `|`, a backtick, the `]` of a `](` and an `&` that
  begins a reference are backslash-escaped: the pipe would end a table cell,
  two backticks would close a code span, a `](` reads as a link of its own
  inside the URL, and other readers decode the reference. A relative URL holding a space or an angle
  bracket, or a link's holding U+FFFC, comes back percent-encoded (`/a b` as
  `/a%20b`, U+FFFC as `%EF%BF%BC`).
- In an alt text or a callout icon, `[`, `]`, `\`, a backtick, `<`, `*`, `_`, `~`
  and `&` are escaped, and unescaped on the way back: a `]` would close the label early and
  leak the rest of the line into the document as markup, and other readers
  pair a backtick or a `<` with one in the caption and lose the image. A line
  break in one (an alt attribute pasted from wrapped HTML) is written as a
  space, because a label is a single line.
- Whitespace and newlines at either edge of a block's text are written as
  numeric character references (`&#32;`, `&#10;`), because leading spaces are
  indentation and every reader trims the rest. Splitting "Alpha one" with
  `Enter` leaves " one", and `Shift`+`Enter` at the end of a block leaves a
  trailing newline; without this a Markdown copy or save lost both.
- Whitespace at the edge of a formatted run keeps its formatting. `**`, `*`
  and `~~` cannot open or close against whitespace, and CommonMark trims a
  code span's edge spaces, so such a run is written as HTML --
  `a<strong>bold </strong>b`, `<em>`, `<s>`, `<code>`, `<u>` (and always for
  `<sub>`, `<sup>` and `<mark>`, which have no other spelling) -- which this
  reader reads back and any reader that allows inline HTML renders as written
  (one that escapes raw HTML, as markdown-it does by default, shows the tags). Link text holds the
  whitespace as it is. The same HTML spelling is used where `**`, `*` or `~~`
  would not open or close in CommonMark for another reason: against punctuation
  with a letter on the outside (`word<strong>(x)</strong>w`), or where two
  runs' delimiters would touch and pair wrongly.
- A formatted run or a link that contains a line break is written whole
  (`**one\` + newline + `two**`) and read back whole, as CommonMark allows --
  in a heading or a table cell too, with the break as `<br>`.
- CommonMark shows a backtick code span's content literally, backslashes
  included, so a code run that needs any escaping (`snake_case`, `a<b`) or holds
  a line break is written as `<code>…</code>`, where escapes are honoured.
- A line after a soft break (or an image's caption) that opens with `#`, `-`,
  `>`, `+`, `=`, `:-` or `1.` has the marker escaped, so other readers do not
  start a heading, a list or a table there, and a `!` straight before a link is escaped so the
  two are not read as an image.
- References are read back only where the writer puts them: at the edges of a
  block's text, at the start of a line after a soft break, and straight after
  an inline formula. Anywhere else, including code spans and link destinations,
  `&#…;` stays the text it is, and a literal one at an edge is escaped, so it
  comes back as typed.

## Headless use

The model and both serializers are pure and import-safe with no DOM, so a server
can read and write documents without a browser, through
[the DOM-free entry](#the-dom-free-entry).

`toMarkdown`, `blocksFromMarkdown`, `normalizeDocument` and the whole
`model/rich-text` surface need nothing but JavaScript. `blocksToHtml` and
`blocksFromHtml` take a `Document`, so on the server they need a DOM shim
(`happy-dom`, `jsdom`) passed in as the first argument.

Every runtime export, by group. `@neditor/core/model` and the two editor entries
(`@neditor/core`, `@neditor/core/unstyled`) export them unless marked _editor
entries only_; `NEDITOR_STYLES` and `injectStyles` are `@neditor/core` only.
Signatures and doc comments are in the bundled type declarations.

- Editor (editor entries only): `createEditor`, `NEditor`.
- Structural operations: `createBlock`, `createEmptyDocument`, `cloneBlock`,
  `cloneDocument`, `normalizeDocument`, `normalizeDepths`, `sameBlocks`,
  `blockText`, `blockIdRange`, `acceptsChildren`, `isLiteralType`,
  `isCodeLanguage`, `isImageWidth`, `headingOutline`, `isTableType`, `DEFAULT_CALLOUT_ICON`, `computeListNumbers`, `descendantsOf`,
  `hiddenBlockIds`, `visibleBlocks`, `withHiddenDescendants`, `duplicateBlocks`,
  `indentBlocks`, `moveBlocks`, `moveVisibleBlocks`, `removeBlocks`,
  `sliceDocument`.
- Rich text: `MARKS`, `MATH_ATOM`, `isMathRun`, `isRichEmpty`, `normalizeRuns`,
  `richActiveLink`, `richActiveMarks`, `richConcat`, `richDelete`, `richEquals`,
  `richFromPlainText`, `richInsert`, `richLength`, `richMath`, `richSetLink`,
  `richSetMark`, `richSlice`, `richSplit`, `richToPlainText`,
  `richToSourceText`, `richToggleMark`.
- Tables: `MAX_TABLE_ROWS`, `MAX_TABLE_COLUMNS`, `createTableRows`,
  `isTableAlign`, `normalizeTableRows`, `tableAlignAfter`, `tableCell`,
  `tableDeleteColumn`, `tableDeleteRow`, `tableInsertColumn`, `tableInsertRow`,
  `tableSetCell`, `tableSize`, `tableStep`.
- Markdown and input rules: `toMarkdown`, `richToMarkdown`,
  `blocksFromMarkdown`, `parseInlineMarkdown`, `INPUT_RULES`, `matchInputRule`,
  `matchInlineRule`.
- Rendering and clipboard (editor entries only): `renderRichText`,
  `parseRichText`, `parseRichTextFromHtml`, `blocksToHtml`, `blocksFromHtml`;
  `NEDITOR_STYLES` and `injectStyles` (`@neditor/core` only).
- Labels and commands (editor entries only): `DEFAULT_LABELS`, `resolveLabels`,
  `SLASH_COMMANDS`, `filterCommands`, `DEFAULT_CODE_LANGUAGES`.
- URL sanitisers: `sanitizeUrl`, `sanitizeImageUrl`.
- Validation: `validateDocument`, and the limits it checks, `MAX_DEPTH`,
  `MAX_LIST_START`, `MAX_CODE_LANGUAGE_LENGTH`, `MAX_TABLE_ROWS`, `MAX_TABLE_COLUMNS`.

Types, every entry: `Block`, `BlockType`, `NEditorDocument`, `HistoryEntry`,
`HistoryState`, `SelectionSnapshot`, `TableAlign`, `TableAlignment`,
`TableRows`, `TableSize`, `Mark`,
`RichText`, `TextRun`, `InputRule`, `InputRuleMatch`, `InlineRuleMatch`,
`DocumentError`, `DocumentErrorCode`, `DocumentValidation`, `OutlineEntry`. Editor
entries only: `NEditorOptions`, `NEditorEvents`, `NEditorLabels`,
`SlashCommandLabel`, `NEditorTheme`, `SelectionState`, `OffsetRange`,
`CellCoords`, `SlashCommand`, `MathRenderOptions`, `MathRenderer`,
`RenderOptions`, `HtmlReadOptions`, `InsertPoint`, `InsertBlocksOptions`,
`FilesContext`, `KeyContext`, `HtmlWriteOptions`, `CodeHighlighter`, `CodeToken`,
`CodeLanguageOption`, `ImageUploader`, `UploadedImage`, `ImageValue`.

`blocksFromHtml` returns the blocks as the HTML states them: a depth may exceed
the limit or skip a level. Pass them through `normalizeDocument` (as
`setDocument` and a paste do) before treating them as a document.

`blocksFromHtml(doc, html, options)` takes an optional `HtmlReadOptions`:

| Option       | Type                   | Default  | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------ | ---------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `whitespace` | `'auto' \| 'preserve'` | `'auto'` | `'auto'` reads whitespace as a browser draws it. `'preserve'` reads every block's text as it stands: pass it for HTML stored from `blocksToHtml` in 0.1.3 or earlier, which wrote a soft line break as a raw newline and spaces as they stood. Only such HTML with a nested or checked block, a list or a callout is recognised on its own (and only with no `white-space: pre-wrap` anywhere in it); a document of plain paragraphs is not. With `'preserve'`, `plain` is ignored and empty blocks at the edges are kept. |
| `plain`      | `string`               | none     | The `text/plain` the HTML came with. For a block with no inline `white-space` on it or around it, each run of whitespace the plain text holds exactly as written, where the block stands in it, is kept (see [Copying and pasting](#copying-and-pasting)).                                                                                                                                                                                                                                                                 |

```js
import { blocksFromHtml } from '@neditor/core';

// HTML a 0.1.3 or earlier `blocksToHtml` wrote, read back as it was written.
const blocks = blocksFromHtml(document, stored, { whitespace: 'preserve' });
```

Importing the package on a server is safe: nothing touches `document` or
`window` at module scope, so SSR frameworks can import it freely.

## Theming

All colours are CSS custom properties on `.neditor`, so you can restyle without
touching the injected stylesheet:

```css
.neditor {
  --neditor-text: #1a1a1a;
  --neditor-accent: #d4380d;
  --neditor-font: 'Inter', sans-serif;
  --neditor-indent: 2rem;
}
```

An override like this holds in every theme: the dark token blocks have the same
specificity as `.neditor` itself, and your stylesheet comes after the injected
one. So a colour tuned for a light page applies in dark mode too. To give dark
mode values of its own, match the editor's own conditions after the rule above:

```css
@media (prefers-color-scheme: dark) {
  .neditor:not([data-neditor-theme='light']) {
    --neditor-accent: #ff8a5c;
  }
}

.neditor[data-neditor-theme='dark'] {
  --neditor-accent: #ff8a5c;
}
```

The tokens, all on `.neditor` and `.neditor-portal`:

| Token                                                                            | What it colours or sizes                                                  |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `--neditor-font`, `--neditor-font-mono`                                          | Text, and code and TeX.                                                   |
| `--neditor-text`, `--neditor-text-muted`                                         | Ink, and captions, completed to-dos and quiet controls.                   |
| `--neditor-placeholder`                                                          | Placeholders in empty blocks.                                             |
| `--neditor-surface`, `--neditor-surface-raised`                                  | The editor's ground (transparent in light, opaque in dark), and portals'. |
| `--neditor-border`, `--neditor-hover`                                            | Dividers and edges, and the tint under a hovered control.                 |
| `--neditor-accent`, `--neditor-on-accent`                                        | Active glyphs, focus rings, primary buttons, a checked box, and its tick. |
| `--neditor-selection`                                                            | The tint of a selected block.                                             |
| `--neditor-code-bg`, `--neditor-code-text`                                       | Code and equation grounds, and inline code.                               |
| `--neditor-code-comment`, `-keyword`, `-string`, `-number`, `-function`, `-type` | What a highlighter's tokens are drawn in.                                 |
| `--neditor-highlight-bg`                                                         | The ground of highlighted text.                                           |
| `--neditor-danger`                                                               | Error text: an invalid URL or TeX.                                        |
| `--neditor-callout-bg`                                                           | A callout's ground.                                                       |
| `--neditor-table-border`, `--neditor-table-header-bg`                            | Table rules, and the header row's ground.                                 |
| `--neditor-shadow`                                                               | The portals' shadow.                                                      |
| `--neditor-indent`, `--neditor-gutter-width`                                     | One level of nesting, and the room reserved for the gutter.               |

A colour you change in either half of a pair (`--neditor-accent` and
`--neditor-on-accent`, the text and the surfaces) has to keep its contrast with
the other: the defaults are measured against each other, in both themes.

- `theme` is written once, at mount, as `data-neditor-theme` on the editor and
  on each floating panel. To switch theme later, set that attribute yourself on
  both, or remount.
- The editor's type size is pinned at 16px; set `font-size` on `.neditor` to
  change it.
- The stylesheet is injected once per document or shadow root, ahead of the
  page's own styles, in a `<style data-neditor-styles>`. A later editor's
  `styleNonce` is not applied to one that already exists.

### Floating panels

The floating toolbar, slash menu and popovers render outside the editor element
so they are never clipped. They carry the `.neditor-portal` class and read the
same tokens, so set custom properties on both selectors if you override them
globally. They are `position: fixed` at `z-index: 1000`, 8px from what they
belong to and kept 8px inside the viewport's edges. The command menu and the
dialogs open below their anchor and the two toolbars above; each flips when
only the other side fits.

**Where they go.** They are appended to the mount point's own root node:
`document.body` for an ordinary mount, the shadow root for an editor inside a
custom element. (A shadow tree does not inherit the document's stylesheets, so
a portal in the body would render with none of this.) Pass `portalContainer` to
put them somewhere else; the stylesheet is injected into that tree as well as
the editor's.

- **An editor inside the top layer needs it.** A modal `<dialog>`, an open
  `popover` or a fullscreen element paints above any z-index, so portals left
  in the body are drawn under it. Pass that dialog, popover or fullscreen
  element itself; the default is not changed for you.
- **For an editor in a same-origin iframe it can be the page around the
  frame.** The portals are placed against the text through the frame's offset
  and scale (a `transform: scale()` or CSS `zoom` on the frame or around it),
  and a press or focus on them is still the editor's own. They are placed as
  they open and as the frame's own document or a page around the frame scrolls.
  Drawn in that page, they are not cut by the frame or by a scrolling pane of
  that page the frame sits in: they choose their side by that page's window
  (and by the pages around it, if it is a frame itself).
- **Known limit, WebKit.** WebKit lays a frame under a CSS `zoom` out at the
  zoomed width, clips it, and reports the rects inside it in units of neither
  window, so there a portal in the outer page is not placed against the text (a
  `transform` is).

**What "on screen" means.** The screen is what every scrolling container that
clips the editor leaves visible, the shadow pane of a web component the editor
is slotted into included.

- A pane does not clip what is behind a `position: fixed` sheet, a modal dialog
  or a popover, unless an ancestor between them makes the sheet its containing
  block (a `transform`, `filter`, `perspective`, `will-change`, `contain` and
  the like), so that the sheet scrolls with it. Nor does a scrolling pane
  around a `position: absolute` panel that is not its containing block, nor a
  scrolling `<body>` under a panel placed against the page.
- For an editor in a same-origin iframe it is also what the windows of the
  pages around the frame, and any scrolling pane there the frame sits in, leave
  visible, at the scale the frame is drawn at (a `transform: scale()` or `zoom`
  on it or around it).
- Every floating panel goes on the side of what it belongs to that more of that
  part shows, not by the frame's whole window.
- An editor reads the tree it is drawn in (the components it is slotted into)
  when it is mounted. One moved into a component later is not heard scrolling
  there until it is mounted again.

**When the page scrolls.**

- The slash menu and the format toolbar follow the caret, and close once the
  caret or range itself has left the screen (not its block, which can be taller
  than the window).
- The table toolbar sits against the table, or against the caret's row when the
  table is not wholly on screen or has no room for the toolbar above or below
  it (against the caret's line when the row is taller than the screen too). It
  goes with the caret's cell when that leaves the screen, and comes back with
  it.
- A table toolbar `F10` gave focus keeps following the cell instead.
- With a range in a cell the format toolbar is drawn and the table toolbar is
  not; `F10` reaches it.

**What `F10` and typing scroll.**

- `F10` on a cell not wholly on screen first brings it to the middle of its own
  scroller, moving nothing around it. A cell in a fixed panel that does not
  scroll itself is not scrolled at all.
- In a cell taller than that scroller, the caret (or any part of a range) is
  what has to be on screen, and the caret or the range's focus end is what is
  brought to the middle, an empty line included. A caret at a line's wrap is
  judged by the line it is drawn on.
- `Escape` back to the cell moves nothing that is already on screen.
- `Enter` in a cell taller than the screen (and `Shift`+`Enter`, or `Enter` in
  a code block, in a block that is) scrolls the least that shows the new line,
  never the whole block.

### Direction

The layout uses logical properties throughout, so `dir="rtl"` on the editor
mirrors indentation, list markers, the quote bar and the drag handle correctly.
The floating UI takes the editor's direction too, and the table toolbar's
"insert column left/right" mean the reader's left and right. Code blocks stay
left to right, since code is. The drag handle's mirroring keys off the editor's
own direction, so an LTR editor inside an RTL page is left alone rather than
mirrored twice.

The direction is the container's, though: the renderer writes no `dir` on
individual blocks, so a document mixing Hebrew and English paragraphs renders
every one of them in the editor's direction. A paragraph whose text runs the
other way will have its punctuation placed at the wrong end. Set `dir` on the
editor to match the document you are showing; per-block direction is not
implemented.

### Content Security Policy

Under a strict `style-src` policy an injected `<style>` is blocked, so either
pass `styleNonce`, or skip injection and use the stylesheet the package ships:

```js
import '@neditor/core/styles.css';
```

To take over completely, pass `injectStyles: false` and import `NEDITOR_STYLES`
as a starting point.

Under Trusted Types (`require-trusted-types-for 'script'`) the editor assigns
none of its own markup as a string. Pasted and dropped HTML is parsed, in a
document with no browsing context, through a policy of the editor's own named
`neditor`: a page that lists its allowed policies (`trusted-types …`) adds
`neditor` to the list, or a paste fails. A page that may load the library
twice (an ESM and a CommonJS copy, or two bundles) adds `'allow-duplicates'`
as well: each copy creates its own `neditor` policy, and without it the
second copy's pastes fail. A `renderMath` that returns a string
is assigned as HTML, which such a page refuses, and the formula is drawn as its
TeX source; return a `Node` instead.

Chromium reports a `style-src-attr` violation for every `style` attribute in
pasted HTML when `style-src` does not allow `'unsafe-inline'`, though the HTML
is parsed inertly and its formatting is still read: a page that collects
reports gets one per styled element of a paste (a Google Docs paste styles
every span). Firefox and WebKit report none. No way of parsing HTML in Chromium
avoids it.

## Roadmap

Implemented: the block model, every block type above, rich text (bold,
italic, underline, strikethrough, code, subscript, superscript, highlight,
links), the selection toolbar, the slash menu, inline and block Markdown input rules, undo/redo with run coalescing,
block selection with drag handles, callouts, collapsible toggles, images (with
upload and width), code blocks (with a highlighter the host passes in), heading
ids and an outline, tables, math (inline formulas and display equations, drawn by a renderer the
host passes in), nesting, block splitting and merging, block movement, a sanitized
multi-block clipboard (HTML and Markdown, both ways), light/dark theming, and
touch support for the gutter, long-press selection and handle dragging.

Known gaps, deliberately out of scope for now:

- **Lists are not real list elements.** A bullet or number is rendered as text
  rather than as `<ul>`/`<ol>` structure, so it is not announced as a list.
- **No IME-aware input rules.** Composition is handled — typing CJK works — but
  Markdown shortcuts do not fire on composed text.
- **Empty paragraphs are dropped by the Markdown round trip.** Markdown has no
  way to express one; the HTML path keeps them.

## License

MIT.
