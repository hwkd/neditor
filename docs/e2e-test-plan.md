# neditor end-to-end test suite — plan

Status: **implemented** in `apps/e2e` — see [e2e-progress.md](e2e-progress.md) for per-spec status,
the spike results and the defects the suite found. The suite runs in its own
workflow (`e2e.yml`, on pushes to `main` and pull requests into it) and does not
gate releases yet: step two of D1 has not happened. This plan was last checked
against the suite on 2026-12-02; where a line below describes a case, the test
is the authority. Decisions taken 2026-09-30:

| #   | Question                                                                 | Decision                                                                                                                                                                                                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Should e2e gate releases?                                                | **Yes, in two steps.** Until the P0 set is stable, e2e runs in its own `.github/workflows/e2e.yml` on pushes to `main` and pull requests into it, but nothing depends on it. After 20 consecutive green runs on `main` with no retries used, the job moves into `ci.yml`, and from then on `release.yml` gates every publish on it with no further change. |
| D2  | Test the README's browser floors (Chrome 92 / Firefox 90 / Safari 16.4)? | **No.** Test the current Chromium, Firefox and WebKit only. When the suite lands, the README's "Browser support" section says so plainly: the floors are derived from language features, not tested.                                                                                                                                                       |
| D3  | Clipboard where headless support is weak                                 | **The Phase 0 spike decides per engine.** Where a real Mod+C / Mod+V round trip, including `application/x-neditor`, works, the spec runs there. Where it does not, the case is tagged Chromium-only with a comment naming the engine gap. It never falls back to synthetic `ClipboardEvent`s, which the unit tests already cover.                          |

## 1. Why this suite, and what it is not

`packages/neditor` has ~20 happy-dom test files that already pin the model, the
serializers and most editor paths. They cannot see what a real browser does,
and the unit tests themselves list the gaps:

| Gap happy-dom cannot observe                                       | Where it is admitted                                                          |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Layout (every rect is zero, drop gap always "past the last block") | `commit-records.test.ts:115`, `portal-gestures.test.ts:770,884`               |
| Selection vs focus (selection kept regardless of focus)            | `view/selection.test.ts:24-27`, AGENTS.md                                     |
| The newline-after-`<pre>` parsing rule                             | `view/rich-dom.test.ts:1597,1637`                                             |
| Native drag/drop: `dataTransfer`, coordinates, caret-from-point    | `foreign-input.test.ts:69,209`                                                |
| Shadow-DOM event retargeting                                       | `portal-gestures.test.ts:521-528`                                             |
| Pointer capture and the compatibility click after a drag           | `portal-gestures.test.ts:458`                                                 |
| A genuine second realm (iframe)                                    | `util/dom.test.ts:13`                                                         |
| Real clipboard round trips                                         | every paste test hand-builds a `ClipboardEvent`                               |
| IME composition                                                    | synthetic `CompositionEvent`s in `editor.test.ts`                             |
| Cross-block pointer selection                                      | AGENTS.md: "never verify one by building that range with the Selection API"   |
| Scrolling / `scrollIntoView`, trailing `<br>` line box             | `public-surface.test.ts:305-319,605-640`                                      |
| Touch: `pointercancel`, no hover, `touch-action`                   | AGENTS.md; README ("verified with synthetic pointer events, not on hardware") |

**Scope rule:** e2e covers (a) every user-facing feature at least once through
real input, and (b) in depth, the behaviours in the table above. It does **not**
re-test pure model/serializer logic already covered by unit tests (list
numbering, `normalizeDocument` bounds, inline-rule edge cases); those appear
only as a single end-to-end smoke of the path.

## 2. Tooling decision

**Standalone `@playwright/test`** in a new private workspace package, `apps/e2e`.

Considered and rejected as the primary tool: Vitest browser mode (Vite+ ships
`@vitest/browser`; the Playwright provider is opt-in). It would reuse `vp test`,
but it runs inside an iframe the runner owns, which fights exactly the things
this suite exists for — iframe/shadow mounting, top-level CSP headers, native
drag between page regions, new-tab link opening, CDP sessions for IME and touch,
and multi-editor pages. It stays an option later for fast component-level
browser tests.

Consequences:

- `apps/e2e/package.json` (private), devDeps `@playwright/test`, `@axe-core/playwright`
  and `katex` (for the math specs) added to the pnpm catalog. `vitest` stays
  pinned and untouched.
- Browsers installed with `pnpm --filter e2e exec playwright install --with-deps <browser>`.
- Tests run against the **built package** (`packages/neditor/dist`), i.e. what
  consumers get — it also catches `exports`-map and code-split-chunk mistakes.
  An `E2E_SOURCE=1` switch may alias `@neditor/core` to `src/` for a fast local
  loop (this is a package alias, not the forbidden `vite` alias).
- Projects: `chromium`, `firefox`, `webkit` (README floor: Chrome 92 / Firefox 90
  / Safari 16.4 — Playwright only gives latest engines, so the floor itself is
  **not** tested; say so in the README). Plus `chromium-touch`
  (`hasTouch`, mobile viewport) for touch specs.
- Gating is by `test.skip` on `browserName` or platform, and by the
  `chromium-touch` project's `testMatch`, not by tags: IME and performance are
  Chromium-only, screenshot baselines are Chromium on Linux only. The one tag
  in the suite is `@slow` (`perf.spec.ts`), and nothing selects by it. Where a
  section heading below says `@cdp`, `@clipboard` or `@visual`, read it as that
  gating.
- The harness is served on `E2E_PORT` (4390) and the demo on `DEMO_PORT` (4391);
  set them when another checkout holds the defaults, since a reused server
  would be that checkout's code. The demo is started with `DEMO_NO_TOOLBAR=1`
  (Astro's dev toolbar off, §3.4); a demo started by hand, for `DEMO_URL` or
  for reuse on `DEMO_PORT`, needs it too or DS7 fails. Desktop projects use a
  1100×800 viewport; `chromium-touch` is a Pixel 7. Clipboard permissions are granted to the
  `chromium` project only.
- `Mod` key: use Playwright's `ControlOrMeta`. The editor picks Cmd on Apple
  platforms and Ctrl elsewhere, and Playwright maps `ControlOrMeta` the same way
  per host, so the suite is correct on macOS dev machines and Linux CI.

## 3. Test harness

### 3.1 Fixture pages (`apps/e2e/fixtures/`, served by `vp dev`)

One framework-free page, `index.html` + `harness.ts`, configured by query string
so every spec can mount exactly what it needs:

| Param                                                                 | Values                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doc`                                                                 | name of a seed function in `fixtures/docs.ts`: `paragraphs` (the default), `empty`, `kitchen-sink`, `lists`, `nested`, `toggle-collapsed`, `toggle-open`, `table`, `image`, `image-empty`, `links`, `formatted`, `callout`, `divider`, `code`, `math`, `five`, `long` (60 paragraphs, used with `scroll=1`), `long-2000`, `malicious` |
| `editable`                                                            | `0` / `1`                                                                                                                                                                                                                                                                                                                             |
| `theme`                                                               | `light` / `dark` / `auto`                                                                                                                                                                                                                                                                                                             |
| `mount`                                                               | `plain` (default) / `shadow` / `closed` / `nested` (an open root in a closed one) / `iframe` / `dialog` / `two` (two editors; the second gets the `empty` seed)                                                                                                                                                                       |
| `dir`                                                                 | `rtl` on the editor, or `page-rtl` on `<html>` only                                                                                                                                                                                                                                                                                   |
| `toolbar`, `dragHandles`, `historyLimit`, `injectStyles`, `autofocus` | option passthrough; also `portal=body`, `math=katex`, `highlight=1` (a small `highlightCode`) and `upload=1` (an `uploadImage` the spec ends itself, through `window.__upload`)                                                                                                                                                       |
| `labels`                                                              | `fr` (a partial override set of 12 keys, to test localisation)                                                                                                                                                                                                                                                                        |
| `scroll`                                                              | `1` pads the page above/below the editor so it scrolls                                                                                                                                                                                                                                                                                |

`trusted-types.html` + `trusted-types.ts`: the editor on a page whose CSP enforces Trusted Types and allows only the `neditor` policy; violations go to `window.__violations`.

The page also contains, outside the editor: an `<input>` before and after it
(`#before`, `#after`, to prove Tab leaves), a `draggable` **foreign source** element whose
`dragstart` sets a chosen `text/html` / `text/plain` payload (for real native
drops), and a plain `<textarea>` paste target (to read what the editor wrote to
the clipboard).

`harness.ts` exposes `window.__e2e`:

```ts
{
  editor: NEditor;                 // or editors[] for mount=two
  events: Array<{ type; payload; t }>;   // every change/focus/selection/history/blockselection
  announcements: string[];         // MutationObserver on .neditor-live-region (it blanks then sets)
  errors: unknown[];               // onError + window 'error'
  lib: typeof import('@neditor/core');  // parseRichText, normalizeDepths, toMarkdown… for invariants
  remount(options): void;
}
```

### 3.2 Page object (`apps/e2e/helpers/editor.ts`)

`EditorPage` wraps a page + editor index (and the frame, for an iframe mount):

- Reading: `block(id)`, `content(id)`, `cell(id, r, c)`, `blocks`, `doc()`,
  `markdown()`, `selected()`, `selection()` (the full `SelectionState`),
  `announcements()` and `liveRegion`, `events(type)`, `focusedBlock()`,
  `gutter`, `handle`, `addButton`, `portal(name)`.
- Arranging, which may use the API: `load(params)`, `setDocument`, `remount`,
  `placeCaret`, `caretAtEnd`.
- Real input: `clickAt(id, offset)` (a real click at the character's rect via a
  one-character `Range`), `dragText(from, to)`,
  `dragBlock(id, target, 'before' | 'after', { release })`, `hoverBlock`,
  `type`, `press`.
- Settling: `settle()` waits two animation frames and `settleScroll()` waits for
  the page to stop scrolling, because a late scroll event closes or moves a
  portal; `clickControl()` scrolls a control into view and settles before
  clicking for the same reason.

`helpers/clipboard.ts` writes and reads the system clipboard (`writeClipboard`,
`copyFromPage`, a page's own `copy` listener on a real Mod+C, since no engine
cleans that payload); `helpers/hostile.ts` holds the hostile-markup corpus.

### 3.3 Rules for writing specs (from AGENTS.md)

1. **The action under test is always real input** — `keyboard.type/press`,
   `mouse`, `dragTo`, `touchscreen`/CDP. Programmatic setup (`setDocument`,
   `focusRange`) is fine for _arranging_ state, never for the step being tested.
   The exceptions are events no input device can produce from a page, each
   with a comment: an OS file drop (D4, a hand-built `DragEvent`), a UA-made
   `pointercancel` for a mouse (G7), a `scroll` event on the menu's own list
   (PO3), and a test whose subject is the API itself.
2. **Never build a cross-block DOM range with the Selection API** to test a
   cross-block gesture. It proves nothing a mouse can reproduce.
3. **Assert on the model and the screen**: `getDocument()` _and_ the DOM/visible
   result _and_, for edits, that one undo returns exactly the previous document.
4. **The editor's own timers are driven, not waited for**: history coalescing
   (600 ms, `Date.now`) and long press (500 ms, `setTimeout`) use `page.clock`.
   A real wait (`waitForTimeout`) is for browser-owned time only, with a
   comment saying which: a held key's repeat, the browser's own navigation
   after Backspace, a peer's `setDocument` on a real timer, animation-frame
   autoscroll.
5. **Take the literal scenario** from the finding or README line being covered,
   and for every spec that pins a previously-fixed defect, **mutation-check it**:
   revert the fix locally, watch the spec fail, restore. Record it in the PR.

### 3.4 Invariant check after every test (auto fixture)

A Playwright fixture runs these after each test that passed, on every mounted
editor, so every spec is also a regression net for the core invariants
(`test.use({ invariants: false })` opts a file out, and an
`allow-console-errors` annotation the console check):

- **Mode exclusivity**: `getSelectedBlocks()` equals the `[data-selected]` set,
  and with blocks selected no DOM selection is anchored inside a content host.
  (Where focus is, is not asked: a read-only view's block selection, and one a
  host button is acting on, deliberately do not hold it.)
- **Model ↔ DOM**: visible blocks render in model order; each host's
  `parseRichText` equals the model's runs (cells against `rows`); `data-depth`
  equals `depth`; hidden descendants of collapsed toggles are absent from the DOM.
- **Depth**: `normalizeDepths(doc)` deep-equals `doc`.
- **Round trip**: with empty paragraphs set aside, the document's Markdown is a
  fixpoint: `toMarkdown(blocksFromMarkdown(md)) === md`.
- The live region is the root's last child; read-only ⇒ no portal visible.
- No `pageerror`, no `console.error`, `__e2e.errors` empty (unless expected).
  The check filters no message. A tool that logs errors of its own into the
  page under test is switched off where the server starts instead: Astro's dev
  toolbar, whose image audit logged a cancelled fetch when DS4 reloaded the
  demo (see DS7). A filter would have had to match WebKit's generic message for
  any cancelled fetch, which the page's own code can log too.

## 4. Spec catalogue

Priority: **P0** = must land before the suite gates CI; **P1** = next; **P2** =
nice-to-have. IDs are for tracking in PRs.

The catalogue is the suite as planned on 2026-09-30, corrected where a test now
pins something else. Cases added since carry the next ID in their section (a
variant takes a letter suffix, S7b) and are described by their test titles;
`docs/e2e-progress.md` records why each was added. Two spec files were added
after the plan and have no section: `math.spec.ts` (formulas typed, clicked,
stepped over and deleted, with and without a typesetter, `math=katex`; its
IDs M1-M6, K1-K4 and V1-V5 collide with sections 01, 14 and 20 and should be
renamed) and `pointer-select-trailing-space.spec.ts` (Firefox only, its own
browser with a word-selection pref). Sections 29 to 32 describe four more,
added with the `onFiles`, `onKeyDown`, `setRenderMath` and `highlightCode`
options.

### 01 · Mount & lifecycle — `mount.spec.ts` (P0)

- M1 Mount by selector and by element; a missing selector throws the documented message.
- M2 No `doc` ⇒ one empty paragraph; `autofocus` puts the caret in the first block.
- M3 Root gets `.neditor`, `tabindex=-1`, `aria-label` (or keeps an existing one), `role="group"` only on a role-less div/span/custom element.
- M4 Styles injected once per root node, as the **first** child of `<head>`; two editors ⇒ still one `<style data-neditor-styles>`.
- M5 `destroy()` removes views, gutter, live region and every portal; restores `aria-label`/`role`/`tabindex`; second `destroy()` is a no-op; typing, `setDocument`, `setEditable` afterwards change nothing and put no contenteditable back.
- M6 Two editors on one page: independent history, independent slash menus (unique listbox ids), portals do not cross-talk.

### 02 · Typing & caret — `typing.spec.ts` (P0)

- T1 Type into a paragraph: model updates, **the content element is not replaced** (same node handle before/after) and the caret stays where it was — typing mid-word keeps typing mid-word.
- T2 Placeholder shows only on the focused empty block.
- T3 Shift+Enter inserts `\n`; the block **grows by one line box** (real height check) and the next character lands _after_ the break (trailing-`<br>` rule).
- T4 Enter splits at the caret / at start / at end / over a selection (selection deleted first); caret lands at the new block start.
- T5 Lists and to-dos continue on Enter; Enter on an empty list item leaves the list.
- T6 Enter in a callout or toggle opens a **child** (depth+1); in a collapsed toggle it expands first.
- T7 Focus scrolls the target into view on a long, scrolled page (`scroll=1`).

### 03 · Structural keys — `structure-keys.spec.ts` (P0)

- S1 Backspace ladder at block start: outdent → revert to paragraph → merge upward (caret at join, marks kept).
- S2 Backspace after a divider deletes it; before an image/table selects it.
- S3 Backspace at the start of an **image caption** selects the image; `src`/`alt` survive.
- S4 Delete at end: merges next text / removes a following divider / selects a following table or image / no-op at document end.
- S5 Tab indents up to previous depth + 1; Shift+Tab outdents.
- S6 **No keyboard trap**: Tab that cannot indent and Shift+Tab at depth 0 move focus to the harness buttons after/before the editor.
- S7 Mod+Shift+↑/↓ moves the block one visible slot, keeps caret offset, steps over a collapsed toggle as a unit; at the document edge: no `change` event, `canUndo` unchanged (hold the key: 10 repeats ⇒ zero events).
- S8 ↑/↓ at a boundary move between blocks, skipping dividers and hidden children.
- S9 Mod+Enter toggles a to-do (and behaves as Enter elsewhere).

### 04 · Markdown input rules — `input-rules.spec.ts` (P0, table-driven)

- R1 Each block prefix typed into an empty paragraph: `# ` `## ` `### ` `#### ` `##### ` `###### ` `- ` `* ` `+ ` `1. ` `1) ` `> ` `[] ` `[ ] ` `[x] ` ` ``` ` `---` `***` → expected type, prefix removed, caret at 0. `[x] ` yields a **checked** to-do (current behaviour, pin it).
- R1c `#### `, `##### ` and `###### ` typed before text draw that text as an `<h4>`, `<h5>` and `<h6>` heading.
- R2 `---` makes a divider **plus** a paragraph holding the rest, with the caret there.
- R3 Rules fire only in paragraphs (`# ` in a quote stays literal) and never in table cells.
- R4 **Deletion never fires a rule**: paragraph `# word`, Backspace ×4 → still a paragraph reading `# `.
- R5 Each inline rule: `**b**` `__b__` `*i*` `_i_` `~~s~~` `` `c` `` `<u>u</u>` `[t](https://x.y)` `[t](<https://x.y/a)b>)` → mark applied, delimiters gone, next typed text is **plain**.
- R6 `2 * 3 * 4` stays literal; `[t](javascript:alert(1))` stays literal text; no inline rules inside a code block; inline rules **do** work in a table cell.
- R7 One undo after a rule restores the typed literal text.

### 05 · Slash menu — `slash-menu.spec.ts` (P0)

- SL1 Opens on `/` at block start or after a space; not after a letter, not in a table cell.
- SL2 Filters by label substring and keyword prefix (`/h1`, `/acc` → Toggle); no match closes; Backspace narrows; deleting the `/` closes.
- SL3 ↑/↓ wrap; Enter and Tab apply; Escape closes and removes the combobox attributes.
- SL4 While open the host is `role=combobox` with `aria-expanded`, `aria-controls`, and `aria-activedescendant` **equal to the highlighted option on every path**: arrows, filtering, mouse hover.
- SL5 Mouse hover + click applies.
- SL6 All 15 commands (table-driven): resulting block type and DOM structure (`h1`, `blockquote`, `pre>code`, checkbox button, chevron, icon button, figure, table, hr).
- SL7 `/divider` keeps trailing text in a new paragraph; `/image` opens the image editor focused; `/table` moves the block's text into cell 0:0; `/code` strips marks.
- SL8 Closes on outside pointerdown, on a scroll or resize that takes the caret off screen (one that leaves it on screen moves the menu), entering block selection, caret moving to another block.
- SL9 Positioning: opened on the last visible line flips **above** the caret and stays inside the viewport.

### 06 · Formatting & toolbar — `formatting.spec.ts` (P0)

- F1 A real mouse-drag selection and a Shift+Arrow selection both show the toolbar, above the selection, inside the viewport.
- F2 Each button and each shortcut (Mod+B/I/U/E, Mod+Shift+X) toggles its mark; toolbar clicks do not move focus or lose the selection.
- F3 `aria-pressed` true only when the mark covers the whole selection; on a partially bold range, Bold bolds the rest.
- F4 Armed marks: collapsed caret + Mod+B, type → bold text; moving the caret disarms.
- F5 Marks compose (bold+italic+link); DOM nesting order `a.neditor-link > em > strong`.
- F6 Hides on collapse, Escape, a scroll that takes its text off screen (until then it follows the scroll), entering block mode; `toolbar:false` never shows it.
- F7 Undoing a format restores the same selection.

### 07 · Links — `links.spec.ts` (P0)

- L1 Mod+K and the toolbar link button open the editor with the input focused; Enter applies; bare `example.com` ⇒ `https://example.com/`.
- L2 `javascript:`/`data:` rejected: `aria-invalid`, visible error, dialog stays open, document unchanged.
- L3 Empty input / Remove unlinks; Remove hidden when there is no link.
- L4 Escape cancels and restores the selection.
- L5 Plain click on a link (editable) selects it and opens the editor; Mod+click opens a **new page** with `window.opener === null`; the current page never navigates.
- L6 A document loaded with `javascript:` hrefs renders no unsafe `href` anywhere in the DOM.
- L7 Pointerdown outside the dialog closes it **without** pulling focus back (focus lands where clicked).
- LH1 A link to `#the-end`, a heading's slug, focuses that heading in the editor, at the window's top on a page that scrolls smoothly, and opens no page; `⌘`/`Ctrl`-click while editing, a plain click read-only.

### 08 · Block selection (keyboard) — `block-selection.spec.ts` (P0)

- B1 Escape in text selects the block; Escape again blurs the editor and announces "Left the editor".
- B2 Shift+↑ at block start / Shift+↓ at end extends into whole blocks.
- B3 Mod+A: first press selects the block text, second selects all blocks (empty block: straight to all).
- B4 ↑/↓ move, Shift+↑/↓ grow/shrink from the anchor, Mod+Shift+↑/↓ move blocks.
- B5 Tab/Shift+Tab indent the group; a no-op Tab lets focus leave.
- B6 Backspace/Delete: blocks gone, caret placement, "N blocks deleted"; deleting everything leaves one empty paragraph.
- B7 Mod+D duplicates below and selects the copies.
- B8 A printable key replaces the selection with a paragraph holding that character.
- B9 Enter returns to the last selected block that can hold a caret (skips a divider; all-divider selection stays selected).
- B10 Selected blocks show `data-selected` and the accent bar (computed `::before`); no `aria-selected`.
- B11 A collapsed toggle in the selection carries its hidden children through delete, move, duplicate and copy.

### 09 · Gutter & block drag — `gutter-drag.spec.ts` (P0)

- G1 Hover shows the gutter aligned to the block (`top` within 6 px of the block's text line, 8 px after a scroll) — also after page scroll, for nested blocks, and in RTL (gutter on the right).
- G1c The gutter's two controls are centred on the first line of the block's text for every block that starts with text (headings, paragraph, list item, to-do, quote, callout, code, a table's first row), on the rule for a divider, and at the block's top for a display equation and a picture.
- G2 `+` inserts an empty paragraph below at the same depth and focuses it.
- G3 Handle click selects; Shift+click extends; Mod+click toggles.
- G4 Drag a block by its handle: 4 px threshold, drop indicator visible **at the gap under the pointer** (real layout — the case happy-dom always answers "past the last block"), root `data-dragging` during, moved on release, one undo restores.
- G5 Dragging a handle inside a multi-selection moves the whole selection, and **the selection survives** the click that follows the drag.
- G6 Drop back into its own gap: no `change`, no history entry.
- G7 Escape mid-drag abandons; a synthetic `pointercancel` dispatched from the page ends the drag (a browser-made one is exercised by touch, TO4); releasing outside the viewport still ends it (pointer capture; skipped on Firefox).
- G8 Dragging a nested item to the top clamps depth to 0; dragging a collapsed toggle carries its children.
- G9 `dragHandles:false` and read-only ⇒ no gutter.

### 10 · Pointer text selection across blocks — `pointer-select.spec.ts` (P0)

- P1 Real mouse drag from mid-text of block A into block C selects blocks A–C (`data-selecting` during, cleared after); dragging back to A shrinks to A's text.
- P2 Release below the last block selects through the last block.
- P3 Works in read-only (and Mod+C then copies, see 11).
- P4 Clicking the empty area under the last block focuses an empty last block, or appends a paragraph.
- P5 Clicking into text clears a block selection.

### 11 · Clipboard — `clipboard.spec.ts` (P0, `@clipboard`)

Real copy/paste: grant `clipboard-read/write` (Chromium), press Mod+C / Mod+V,
and read the system clipboard back through a paste into the harness
`<textarea>`, never `navigator.clipboard.read()`, which hangs in Firefox and is
refused in WebKit.
Foreign payloads are written with `navigator.clipboard.write(new ClipboardItem({ 'text/html', 'text/plain' }))`
and then pasted with a **real** Mod+V.

- C1 Copy a block selection ⇒ `text/plain` is Markdown, `text/html` has nested `<ul>/<ol>`; paste into the second editor (`mount=two`) reproduces blocks with depth, marks, checked state, callout icon, toggle state, image, table.
- C2 Cut deletes the blocks; cut in read-only copies and deletes nothing.
- C3 Single paragraph pastes inline mid-sentence; multi-block paste merges first/last with the split text; paste into an empty block replaces it (no blank line above).
- C4 Table / image / divider on the clipboard are spliced in whole; trailing text gets its own paragraph.
- C5 Paste over a block selection replaces it; every paste is one undo step.
- C6 Foreign HTML corpus (`fixtures/clipboard/`: Google Docs with the `font-weight:normal` `<b>` wrapper, Word, GitHub-rendered Markdown, a web page with `<details>`): expected structure and marks.
- C7 **Sanitisation**: `<script>`, `<style>`, `<iframe>`, `on*` attributes and `javascript:`/`data:` hrefs never reach the DOM or the model; link text is kept.
- C8 Plain-text Markdown, including a GFM table and a ragged table ⇒ real blocks.
- C9 Into a code block: our own copy ⇒ the block's text (no fences, no escape backslashes); plain text from another app ⇒ inserted verbatim.
- C10 Into a table cell ⇒ flattened text, marks kept.
- C11 **`<pre>` newline rule (real parser)**: a code block whose text starts with `\n` survives copy → paste unchanged.
- C11b **Code language**: a code block naming `ts` keeps it through copy → paste into another editor, and both corners' lists show `TypeScript`.
- C12 Native text-mode copy of a partial, formatted range pastes back with its marks.
- C13 A link copied from the editor and pasted back is a link with no underline mark (the editor writes its own text-range clipboard).
- C14 A checked to-do's text copied and pasted over itself gains no strikethrough mark.
- C15 A soft break and a double space survive a text-range copy and paste (Firefox collapsed both).
- C16 Cut of a text range takes it out as one undo step.
- C17 Windows and classic Mac line endings pasted into a code block become newlines.
- C18 Plain lines pasted into a list item become items of that list, as Enter makes them.
- C19 A Google Docs link (a styled, underlined span inside the `<a>`) pastes as a link with no underline mark.
- C20 A block copy pasted into a plain contenteditable keeps its soft breaks and runs of spaces (`<br>` and `white-space: pre-wrap` in our HTML).
- C21 A line-wrapped, indented page `<p>`, selected with a mouse drag and copied, pastes as one line (Firefox copies the source whitespace as it is).
- C22 A Word list (`mso-list` paragraphs, or WebKit's sanitized form of them) pastes as list items at their level, markers dropped.
- C22b A Word list indented in inches (US and Mac Word, kept by WebKit's sanitizer) keeps its nesting, and a roman `viii.` marker is numbered.
- C23 A text range copied from a code block keeps its indent and its double space in another rich-text field (`white-space: pre-wrap` / `<pre>` in our HTML).
- C24 A page's `<code>` styled by a stylesheet, and an inline `white-space: pre` span inside a line-wrapped paragraph, keep their own spaces when selected and copied, while the source indentation around them collapses.
- C25 Chat messages -- `<div class>` a stylesheet makes `pre-wrap` -- keep their lines and double spaces when selected and copied (Firefox copies the class, not the style; the plain text decides).
- C26 A page paragraph's source-wrapped `<code>` (default `white-space: normal`) pastes on one line, its double space collapsed.
- C27 The undrawn space at the end of a line, a heading, a bold run and a table cell stays unseen (WebKit writes each as an `Apple-converted-space`).
- C28 Pretty-printed blocks inside a `pre-wrap` region (cells, list items, quotes with a newline after a child block) keep their last letters.
- C29 A `pre-wrap` table cell keeps the spaces at its edges (Firefox, whose plain text separates cells with tabs).
- C29b A `pre-wrap` block keeps the space it starts with (Firefox writes no undrawn leading space but at the very start of a copy, so its plain text decides).
- C29c A `pre-wrap` cell after one Firefox spells differently in its plain text (an image's alt text) keeps its spaces.
- C29d A `pre-wrap` cell in a row whose first cell is empty, holds only a picture, or follows a row whose last cell Firefox spells differently keeps its spaces.
- C29e A `pre-wrap` quote or list item keeps the space it starts with and its line breaks, and an item's undrawn leading spaces stay out (Firefox indents each line of a list item, a definition and a quote in its plain text).
- C29f A `pre-wrap` item keeps a blank line, a quote in a quote and a second paragraph in an item keep the space they start with, a `pre-wrap` paragraph keeps a space after a `<br>`, and a `normal` item's undrawn spaces after a `<br>` stay out even when there are exactly as many as Firefox's indentation (Firefox writes no indentation on an empty line and a blank line between paragraphs).
- C29g A second paragraph in a `pre-wrap` table cell, or in a `pre-wrap` list item a drag began inside, keeps the spaces it starts with (Firefox writes that blank line where it indents nothing, too).
- C29h A list, quote or definition inside a table cell keeps only the spaces it drew, after a paragraph or a `<br>` (Firefox indents its lines though the cell is not indented; each line is matched past the indentation of the element it starts in).
- C30 A mouse drag begun just past the end of the line above pastes no empty line (Chromium and WebKit mark the crossed break with `Apple-interchange-newline`).
- C30b The same drag from a list item (the break written inside the item) or from a pretty-printed page (Firefox's emptied block, its plain text starting with newlines), pasted mid-paragraph, joins the paragraph it lands in.
- C30c A drag ended at the start of the line below (a heading), pasted mid-paragraph, leaves the reader's text its type (Firefox writes that heading, emptied).
- C30d The same drags from blocks holding inline markup -- a paragraph ending in a link, a heading whose text is in a `<span>`, a code block -- and from a pretty-printed page, pasted mid-paragraph, join the paragraph they land in (Firefox writes the emptied block with its inline elements, its indentation, or as an empty `<pre>`); so do drags begun past the end of a paragraph or a summary in a `<details>`, or ended at the start of a summary (Firefox and WebKit write the emptied `<details>`).
- C30e A drag begun in an open `<details>`' answer and ended past the next paragraph, pasted mid-paragraph, pastes the answers as paragraphs joined to the text around the caret (the copy starts with the `<details>` and no summary) -- and so does one whose FAQ is inside a page wrapper (`<div class="faq">`), or nested in another `<details>`, ended past the wrapper.
- C30f A drag across closed `<details>` pastes each question as a toggle at the paste's depth (WebKit writes the start tags of every closed `<details>` the drag crossed first, around the whole copy).
- C30g A drag begun at a drawn space (after `Sentence.` in `Sentence.  Next words`), pasted mid-paragraph, keeps that space (WebKit writes it as a lone converted space at the copy's start).

### 12 · Drop — `drop.spec.ts` (P0, security)

Real native DnD: `page.locator('#foreign-source').dragTo(host, …)` with the payload
set in the source's `dragstart`.

- D1 Hostile payloads — `<iframe>`, `<form><input type=password>`, a `position:fixed` full-viewport overlay, `<img onerror>` — leave **no** such element in the editor DOM or model, before and after a re-render and after undo/redo.
- D2 The safe text of the payload is inserted at the drop point (real `caretPositionFromPoint`/`caretRangeFromPoint`, per engine).
- D3 Read-only: drop changes nothing and the browser default is still cancelled.
- D4 File-only drop and empty drop: selection untouched, no `change`.
- D5 Dragging selected text within the editor copies rather than moves (documented behaviour, pinned; Firefox only, since Playwright cannot start a native selection drag in Chromium or WebKit).

### 13 · History — `history.spec.ts` (P0)

- H1 With `page.clock`: typing with gaps < 600 ms is one undo step; a 700 ms pause makes two.
- H2 Caret move, click, switching insert↔delete, and moving to another table cell each end a run.
- H3 Enter, type change, indent, paste, mark are each one step.
- H4 Undo restores the selection at the time of the edit (caret back where Enter was pressed; formatted text reselected).
- H5 Mod+Z, Mod+Shift+Z, Ctrl+Y (non-Apple) work in text and block mode; a new edit clears redo.
- H6 `historyLimit: 3` keeps only three steps.
- H7 `setDocument` clears history; the `history` event keeps the demo's buttons' `disabled` state correct.
- H8 Undo/redo close any open slash menu, popover and toolbar, and leave block selection.

### 14 · To-do, toggle, callout — `special-blocks.spec.ts` (P1)

- K1 Checkbox click toggles, caret not moved, "Checked"/"Unchecked" announced, strikethrough style, undoable.
- K2 Chevron collapses: children leave the DOM, `aria-expanded` flips; a caret inside a hidden child moves to the toggle's end.
- K3 Keyboard: Tab reaches the chevron and the callout icon; Space/Enter activate them.
- K4 Icon picker: opens below the icon; a preset sets the icon; custom input keeps the first grapheme (`⚠️` intact, a ZWJ family emoji intact); empty input dismisses; Escape returns the caret to the callout; outside click closes without refocusing.

### 15 · Images — `images.spec.ts` (P1)

- I1 `/image` → editor focused; `/sample.png` renders and actually loads (`naturalWidth > 0`).
- I2 `javascript:` and `data:image/svg+xml` rejected with a visible error; base64 `data:image/png` accepted.
- I3 Alt text is the image's accessible name (`getByRole('img', { name })`), i.e. the trigger is a sibling overlay, not a wrapper.
- I4 Remove / empty URL turns the block into a paragraph.
- I5 Caption is rich text (marks, links); Backspace at caption start selects the image.
- I6 Read-only: the image trigger is `disabled`, and an empty image draws no "Add an image" button at all.
- IU1 The popover's upload button opens the file chooser; the picture lands in its block with the popover still open, and alt text typed across the landing goes nowhere else.
- IU4 A popover whose file was chosen by its button stays open when the picture lands, focus or none (Safari gives the button none), and a press elsewhere keeps the alt text typed after.
- IU2 A failed upload shows its error, goes to `onError`, and leaves the popover open.
- IU3 A width of 50% chosen in the popover draws the picture at half its column.

### 16 · Tables — `tables.spec.ts` (P0 for navigation, P1 for the rest)

- TB1 Tab/Shift+Tab walk cells; Tab past the last cell adds a row ("Row added"); Shift+Tab from the first cell leaves the editor.
- TB2 Enter inserts a newline in the cell and the cell grows (trailing `<br>`).
- TB3 ↑/↓ move between rows and leave the table at its edges; Backspace at a cell start is swallowed.
- TB4 Table toolbar appears above the table; each of the six commands works, is announced, and focus returns to the right cell (adjusted for above/left inserts).
- TB5 F10 moves focus into the toolbar; ←/→/Home/End rove; Escape returns to the cell.
- TB6 Deleting the last row/column empties rather than removes.
- TB7 Escape in a cell selects the table; Mod+A: cell, then all blocks.
- TB8 `toolbar:false` still shows the table toolbar; a wide table scrolls horizontally without breaking the page.
- TB9 Table Markdown is a GFM table. (Typing runs per cell for undo are covered by H2.)
- TB15 The alignment buttons align the caret's column (computed `text-align`, `aria-pressed`, the announcement, the Markdown colons), give the caret back to its cell, and pressed again clear it.
- TB16 A pasted table keeps its columns' alignment, from Markdown delimiter colons and from HTML `align` / `text-align`.

### 17 · Read-only — `read-only.spec.ts` (P0)

- RO1 No host is `contenteditable=true`; typing, Backspace, paste and drop change nothing and fire no `change`.
- RO2 Checkbox, chevron, icon, image buttons: document unchanged, no `change`, `canUndo` false; the chevron still expands/collapses the **view**.
- RO3 Toolbars, gutter, popovers never appear.
- RO4 Links open in a new tab on plain click.
- RO5 (no test under this ID: block selection by pointer drag and Mod+C in a read-only view is P3, and RO6k-RO6s in depth.)
- RO6 `setEditable(false)` at runtime closes open popovers and toolbars; back to `true` restores editing and resets reader-only expansions.

### 18 · Popover ownership & viewport — `popovers.spec.ts` (P1)

- PO1 Open the link editor from block A, click into block B, press Escape: B's block is selected; the caret does **not** jump to A.
- PO2 Escape inside a table cell only dismisses a popover that cell opened.
- PO3 The slash menu and the format toolbar follow a page scroll and close once their caret or range leaves the screen; the table toolbar is **not** closed, which follows its cell; the link editor, image editor and icon picker stay open and follow their anchor while they hold focus (a dialog being typed into must not hand the rest of a URL to the document), and close only once focus has left them; scrolling _inside_ a portal closes nothing.
- PO4 Every portal is positioned inside the viewport near all four edges, and at a 375 px mobile width.

### 19 · Embedding — `embedding.spec.ts` (P1)

- E1 `mount=shadow`: stylesheet inside the shadow root; portals are appended there with computed `position: fixed` and the theme tokens resolved; outside-click dismissal works with real retargeting; drops resolve the caret through the shadow root.
- E2 `mount=iframe` (editor module from the parent realm, mounted into the iframe's document): typing, paste and popovers all work — the duck-typed `util/dom.ts` guards under a genuine second realm.
- E2b A native drop from the parent page into the iframe mount lands where the pointer let go, since the hit test asks the frame's document, not the one the editor's script runs in. Skipped in Firefox and in WebKit on Linux, so in CI it runs in Chromium alone: Playwright starts no drag there once the pointer is carried into a child frame (not even the source's `dragstart`).
- E3 `mount=dialog` with `portalContainer` = the modal `<dialog>`: the format toolbar is on top (`elementFromPoint` at its centre hits it).

### 20 · Theming & visual — `theming.spec.ts` (P2, mostly `@visual`)

- V1 `theme=auto` follows `emulateMedia({ colorScheme })`; `light`/`dark` force it; portals carry the same theme.
- V2 Dark theme on a light host page has an opaque surface (text/background contrast ≥ 4.5:1 measured from computed colours).
- V3 `forcedColors: 'active'` and `reducedMotion: 'reduce'` rules apply (no transitions).
- V4 `dir=rtl` mirrors indentation, markers, quote bar and gutter; `page-rtl` with an LTR editor is not mirrored.
- V5 Host sets `--neditor-gutter-width: 0` (unitless): nested blocks are **still indented** (custom-property whole-declaration failure).
- V6 Screenshot baselines: kitchen-sink document in light and dark, slash menu open, table toolbar open.

### 21 · Accessibility — `a11y.spec.ts` (P0 for scans and keyboard escape)

- A1 axe scan (WCAG 2.1 AA) with no violations: default, read-only, slash menu open, each popover open, block selection active.
- A2 Role assertions (`getByRole`, not an ARIA snapshot) on the kitchen-sink doc: headings keep heading roles, quotes blockquote; **no** `role=textbox`/`aria-multiline` on content; to-do checkbox `aria-labelledby` its text.
- A3 Announcement table: each trigger in README's list produces its live-region string (captured from `__e2e.announcements`).
- A4 Keyboard-only journey: Tab into the editor, build one of each block type via `/`, reach the chevron and icon by Tab, leave via Shift+Tab and via Escape×2 — no step needs a mouse.
- A5 `labels=fr`: accessible names, placeholders, announcements and slash filtering on translated keywords all use French.

### 22 · IME & composition — `ime.spec.ts` (P1, `@cdp`)

Uses CDP `Input.imeSetComposition` / `Input.insertText` for a real composition.

- IM1 Japanese and Korean compositions commit the right text; one undo step per committed word; a cancelled candidate records nothing.
- IM2 Enter while composing does not split the block.
- IM3 Undo after a composition begun with the caret in a _different_ block returns to that pre-composition caret (literal scenario from the finding).
- IM4 Armed marks apply to composed text.
- IM5 Markdown shortcuts do **not** fire on composed text (documented gap; pin current behaviour so a fix is a conscious change).
- IM8 Composed text has exactly the marks the caret had, after `Mod+\` and after `Mod+B` inside a link, which stays one link.

### 23 · Touch — `touch.spec.ts` (P1, `chromium-touch`, `@cdp`)

Raw touch via CDP `Input.dispatchTouchEvent`, time via `page.clock`.

- TO1 A tap on a block shows the gutter, and it **stays** after the finger lifts (touch `pointerleave` does not hide it).
- TO2 A 500 ms press with < 10 px drift selects the block; > 10 px drift cancels it (a scroll, not a press).
- TO3 Dragging the handle by touch moves the block (`touch-action: none` — the page does not scroll).
- TO4 A touch drag that turns into a scroll (`pointercancel`) leaves no drag live: the next tap behaves normally.

### 24 · Public API & events — `api.spec.ts` (P1)

- AP1 `change` fires once per edit and never for no-ops or read-only view changes; `focus`, `selection` (marks, link, cell), `blockselection`, `history` payloads correct.
- AP2 A throwing listener goes to `onError` and the editor keeps working.
- AP3 `getDocument()` returns a copy (mutating it changes nothing on screen).
- AP4 `setDocument(malicious)` renders no unsafe `href`/`src`; `{ silent: true }` emits no `change`.
- AP5 `focus()`/`focusRange()` return `false` for a divider, a hidden block, an unknown id — and leave the editor in a valid mode.
- AP6 `selectBlocks([])` returns the caret; `setBlockType` announces "Changed to …" and ends block selection.

### 25 · UI-built document round trip — `round-trip.spec.ts` (P1)

- RT1 Build a document of what Markdown can express (heading, formatted paragraph, nested bullets, numbered items, to-dos, quote, divider, code) using only the keyboard and input rules; `getMarkdown()` matches the golden string in the spec.
- RT2 Two reads of the golden Markdown render the same DOM (`mount=two`). The DOM RT1 built by typing is **not** compared with it: a gap.

### 26 · Packaging & consumer paths — `package.spec.ts` (P1)

Files from `packages/neditor/dist` served through `page.route`, so headers are controllable.

- PK1 CDN-style page importing `dist/index.mjs` directly: the code-split shared chunk (`<name>-<hash>.mjs`) resolves, and an inline rule typed and `getMarkdown()` both work.
- PK2 Strict CSP `style-src 'nonce-…'`: with `styleNonce` the editor is styled; without it the style is blocked; `injectStyles:false` + `dist/styles.css` renders the same as injected (computed-style comparison on a sample of elements).
- PK3 `@neditor/core/model` works inside a Web Worker (no DOM): Markdown in, Markdown out.
- PK4 `@neditor/core/unstyled` with `styles.css` linked computes the same styles as the injecting entry, puts no `<style>` in the page, never fetches `index.mjs` (the only file holding the stylesheet string), and types; `injectStyles: true` there throws before mounting.

### 27 · Demo site smoke — `demo.spec.ts` (P2)

- DS1 `apps/web` index loads with no console errors; every seed block type renders; `/sample.png` loads; KaTeX, fetched after mount, draws the seeded formulas.
- DS2 Undo/Redo buttons enable/disable and work without stealing the caret; the Markdown/JSON inspector tabs switch and update on typing.
- DS3 Undo pressed from the keyboard (Space on the focused button) until the history is empty disables it and hands focus to Redo, and back again: the next Space redoes rather than typing a space into the document.
- DS4 A reload leaves Undo and Redo disabled: Firefox's form-state restoration does not bring back the buttons enabled over a history that no longer exists.
- DS5 The lede keeps the space before every element that opens a source line (`Type **bold**`, not `Type**bold**`), which Astro's HTML compression dropped.
- DS6 The shortcuts in the copy (every `<kbd>` and the Undo/Redo hint) name the keys of the platform, for a browser with no `navigator.userAgentData` and `platform` `MacIntel`, and one whose `userAgentData.platform` is `Windows` while `platform` still says `MacIntel` (so only a page that asks `userAgentData` first passes): Apple's glyphs (`⌘Z / ⇧⌘Z`) on the one, `Ctrl+Z / Ctrl+Shift+Z` on the other, modifiers in that order, and neither spelling on the other platform.
- DS7 The demo is served without Astro's dev toolbar (`DEMO_NO_TOOLBAR`), whose own console errors would otherwise fail a test that reloads the page.
- DS8 The Contents tab lists the seeded headings and a click goes to one; the seeded TypeScript is coloured (`CSS.highlights` keyword ranges).
- DS9 The code block's language picker offers only the languages the demo can colour (bash, css, html, js, json, python, ts).
- DS10 The inspector writes only the panel on show, once a frame (five changes in one task are one write), and a `data:` URL from the demo's uploader shows as its type and size in the Markdown and the JSON, never its base64.

### 28 · Robustness & performance — `perf.spec.ts` (P2, `@slow`, Chromium only)

- PF1 `long-2000` document: typing latency p95 under a budget (from `performance.mark`s set up by the spec), measured, not guessed.
- PF2 Pasting 1 MB of HTML and a 1024-deep nested list completes within a budget, with no page crash.
- PF3 Table at 1000 rows: Tab past the last cell lets focus leave instead of adding a row.

### 29 · Files and inserted blocks — `insert-files.spec.ts` (P1)

`onFiles` and `insertBlocks` in a real engine: a drop's point is read through `caretPositionFromPoint` / `caretRangeFromPoint`, which happy-dom lacks.

- IF1 A file dropped on "Alpha one" at offset 5 is offered with `source: 'drop'` and `at: { blockId: 'p1', offset: 5 }`, and a hook that takes it inserts nothing. After the reader moves to another block, `insertBlocks` of an image at that `at` splits the paragraph there, one `Ctrl/⌘+Z` removes it.
- IF2 A file pasted with a selected range in "Bravo two" is offered with `source: 'paste'` and the end of the range, the HTML on the same clipboard is not pasted, and the text is unchanged. Skipped in Firefox, which drops the files of a constructed `ClipboardEvent`.
- IF3 A `dragover` with a file over the editor's bottom margin is not cancelled without an `onFiles`, and is with one; a file dropped in the margin, below the blocks or beside one, is offered where a press there puts the caret, and the document is unchanged.

### 30 · A host's own keys — `key-hook.spec.ts` (P1)

- KH1 `onKeyDown` takes `⌘/Ctrl+Enter` in a paragraph: the context is `{ blockId: 'p1', blockType: 'paragraph' }`, nothing is typed or split, no undo step; a plain Enter afterwards still splits.
- KH2 The same hook declines in a to-do, and the editor's own `⌘/Ctrl+Enter` toggles the check.

### 31 · A typesetter that arrives later — `set-render-math.spec.ts` (P1)

- RM1 With the `math` fixture and no renderer, formulas show TeX source. `setRenderMath(renderKatex)` with the caret at offset 9 of the first paragraph draws both inline formulas and the display equation, marks a bad equation `data-rendered="false"` with its error visible, records no undo step and leaves the caret at 9, so the next letter typed lands there.

### 32 · Code blocks — `code.spec.ts` (P1)

- CB1 A highlighter's tokens are painted in the theme's colours, counted in a screenshot's pixels, in a page, a shadow root and an iframe, light and dark; the code stays text, with no element per token.
- CB2 Typing `// why ` in front of a line keeps the caret and turns the line to a comment; undo brings its colours back.
- CB3 The picker names the language, and `⌘/Ctrl+Z` with focus on it takes it back.
- CB4 A click on the picker leaves no press behind: one Escape in a paragraph then selects it.
- CB5 Read-only, the language is a label and there is no picker.
- CB6 A code block keeps its colours when it is moved, when a peer reorders the blocks, and when the mount is taken out of the page and put back.
- CB7 The picker is 24px tall or more and clears the code at a root font of 100%, 62.5% and 50%.

### 33 · Trusted Types — `trusted-types.spec.ts` (P1)

- TT1 The page refuses a string assigned as HTML; a paste of HTML (bold, a link, a list) lands as blocks with no Trusted Types violation.

### 34 · Writing — `writing.spec.ts` (P1)

- W1 In a code block that is the first block, `Tab` indents the line and typing goes on there; `Shift+Tab` takes it off, the next one goes to the language picker, and the one after leaves the editor.
- W2 `Tab` over two selected lines indents both; one undo takes it back.
- W3 A picture that does not load and has no alt text says so, and a click on it opens its popover.
- W4 The toolbar offers Superscript only while the selection has it, and takes it off.
- W5 A linked picture opens its popover while editing; read-only, the link is what a click lands on, and it opens in a tab of its own.
- W6 `Mod+\` takes a superscript off what is typed next, and off a selection, in one undo step.
- W7 A word typed in bold inside a link, and a line break typed there, stay the link's; past its end they do not.

**Size:** planned as ~28 spec files and ~230 cases; the suite is 36 spec files and about 630 `test(` call sites.

## 5. CI

- An `e2e` job: install, `pnpm --filter @neditor/core run build`,
  `pnpm --filter e2e exec playwright install --with-deps <browser>`,
  `pnpm --filter e2e exec playwright test`, as a matrix of three browsers
  (`chromium` with `chromium-touch`, `firefox`, `webkit`; `fail-fast: false`, no
  `--shard`). Upload the HTML report and traces (`trace: 'retain-on-failure'`)
  as artifacts.
- Where it lives follows D1. It starts in a standalone `e2e.yml` that nothing
  depends on. It moves into `ci.yml` after 20 consecutive green runs on `main`,
  at which point `release.yml`, which reuses `ci.yml`, gates publishing on it.
- Retries: `retries: 1` in CI. The rule that a test needing its retry twice in
  a week is quarantined with `test.fixme` plus an issue has no mechanism yet:
  nothing records retries used, and the suite holds no `test.fixme`.
- Screenshot baselines run only on Chromium on Linux, where they are recorded.
- Root `ready` stays fast; `vp run e2e` is the separate script.

## 6. Phases

| Phase              | Content                                                                                              | Exit criterion                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 0 — Spike (≈1 day) | `apps/e2e` package, harness, `EditorPage`, invariant fixture; prove R1–R3 below in all three engines | One spec per risky mechanism green in CI                                |
| 1 — P0 core        | 01–13, 16 (navigation), 17, 21 (A1, A4), in the standalone `e2e.yml`                                 | Green on 3 engines, 20 consecutive `main` runs with no retries used     |
| 1b — Gate          | Move the job into `ci.yml`, which gates releases (D1)                                                | Next release is blocked by a deliberately broken branch, then unblocked |
| 2 — P1             | 14, 15, 16 (rest), 18, 19, 22, 23, 24, 25, 26                                                        | Each spec stable for a week before it joins the gating set              |
| 3 — P2             | 20, 27, 28, visual baselines                                                                         | Baselines reviewed and committed                                        |

## 7. Risks and open questions

- **R1 Clipboard across engines.** Chromium supports real Mod+C/Mod+V with
  permissions. Firefox and WebKit headless support is partial. Whether the custom
  `application/x-neditor` type survives the system clipboard in each engine was
  settled in Phase 0: it does in Chromium and WebKit, and Firefox's failure was
  an editor defect, since fixed (see e2e-progress.md). The fallback for engines where it does not
  survive: dispatch a trusted `paste` built from `navigator.clipboard.read()`
  output, or mark the case Chromium-only. Do not quietly switch to synthetic
  `ClipboardEvent`s, which the unit tests already cover.
- **R2 Native DnD.** Settled in the spike: `locator.dragTo` drives a real HTML5
  drag in all three engines.
- **R3 CDP-only paths.** IME and raw touch are Chromium-only, so Firefox and
  WebKit composition stay untested. Accept that gap and say so in the README.
- **R4 Long press on real hardware.** The README warns that long press competes
  with the browser's own long-press text selection. CDP touch is closer to a
  real device than synthetic pointer events, but it is still not hardware. A
  manual check on a device stays in the release checklist.
- **R5 Browser floors.** Playwright ships current engines, so Safari 16.4, Chrome
  92 and Firefox 90 are not tested. Testing them would need BrowserStack or
  similar. Out of scope unless requested.
- **R6 Where fixtures live.** The plan puts them in `apps/e2e`, not in `apps/web`,
  so that test-only pages do not ship with the demo site. The demo gets only
  the smoke spec (27).
