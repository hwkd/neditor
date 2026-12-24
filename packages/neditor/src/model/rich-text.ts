import { normalizeControlCharacters } from '../input/line-breaks.ts';
import { sanitizeReadUrl } from '../util/url.ts';

/**
 * Rich text.
 *
 * A block's content is an ordered list of runs, each a slice of text carrying a
 * set of marks and an optional link. Text is therefore a flat
 * sequence of annotated spans, not a tree of nested elements. That matters
 * because formatting is then *interval arithmetic* — bolding a selection splits
 * runs at two offsets and flips a flag — rather than DOM surgery over nested
 * `<strong>`/`<em>` elements that may only partially overlap the selection.
 *
 * Every function here is pure and offset-based. The DOM never appears; that
 * translation lives in `view/rich-dom.ts`.
 */

/** Canonical mark order, so two equal mark sets always compare equal. */
export const MARKS = [
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'code',
  'subscript',
  'superscript',
  'highlight',
] as const;

export type Mark = (typeof MARKS)[number];

export interface TextRun {
  text: string;
  /** Sorted and deduped by the model. Omitted when empty. */
  marks?: Mark[];
  /** Already sanitized by `sanitizeUrl` before it reaches the model. */
  link?: string;
  /**
   * Inline math: the TeX source of one formula.
   *
   * A formula is an *atom*: its run's `text` is always the single character
   * {@link MATH_ATOM}, whatever the TeX says, so a formula is one character of
   * offset arithmetic -- a caret stands before it or after it, and no slice,
   * mark or split can land inside it. The TeX is the whole payload; what a
   * renderer draws for it is view-only and never read back. An atom carries no
   * marks and no link, and never merges with a neighbour, even an identical
   * one: `\alpha` beside `b` is two formulas, and one `\alphab` is not TeX.
   */
  math?: string;
}

export type RichText = TextRun[];

/**
 * The character an inline formula occupies in a block's text.
 *
 * U+FFFC OBJECT REPLACEMENT CHARACTER is what it is for. It is no delimiter to
 * any inline rule, not whitespace, and not something a person types, so a rule
 * reading the text before the caret sees a formula as one opaque symbol.
 */
export const MATH_ATOM = '￼';

/** Whether a run is an inline formula. */
export function isMathRun(run: TextRun | undefined): boolean {
  return typeof run?.math === 'string';
}

/**
 * Canonical inline TeX: one line, no edge whitespace, no control character
 * but the tab, no barrier character.
 *
 * Inline math is written `$…$`, and that spelling can neither hold a line break
 * nor open or close against whitespace -- so a formula that did would be one
 * the Markdown writer could not write back. Neither means anything in TeX,
 * where a line break is a space and space at the edge of math mode is ignored.
 * Split and trimmed rather than matched with `\s*[\r\n]+\s*`, which is retried
 * from every character of a long whitespace run.
 *
 * A control character is no more TeX than it is prose, so it goes as it goes
 * from any text the model holds (`normalizeControlCharacters`, which also
 * makes every line break a `\n`, a vertical tab and a form feed included).
 * This is the one door a formula's TeX comes through -- a stored document, a
 * pasted `data-neditor-math`, the editor's own clipboard type, `richMath` --
 * and it used to let them all in: a formula was the one field of a normalized
 * document that still held a NUL, and `<\u0001script>` in it went out to
 * Markdown without the space the writer puts after a `<` that opens a tag,
 * to be a tag again wherever something later dropped the control (OUT-2).
 *
 * Neither of the formula rule's two barriers means anything in TeX: the atom
 * character, where the rule reads a finished formula, and U+FFFF, which is
 * what a code span's `$` is read as (`CODE_DOLLAR`). Inside a formula either
 * stops the rule's walk back to the opener, so it refuses to close: a
 * formula holding either was written `$a\uFFFCb$` or `$a\uFFFFb$` and came
 * back from Markdown as text. So both are dropped.
 */
export function normalizeInlineTex(tex: string): string {
  const clean = normalizeControlCharacters(tex);
  const one = clean.includes('\n') ? clean.split(/\n+/).join(' ') : clean;

  return (/[\uFFFC\uFFFF]/.test(one) ? one.replace(/[\uFFFC\uFFFF]/g, '') : one).trim();
}

/** One inline formula, or nothing when the TeX is empty. */
export function richMath(tex: string): RichText {
  return normalizeRuns([{ text: MATH_ATOM, math: tex }]);
}

const MARK_ORDER = new Map<Mark, number>(MARKS.map((mark, index) => [mark, index]));

export function isMark(value: unknown): value is Mark {
  return typeof value === 'string' && MARK_ORDER.has(value as Mark);
}

/** Dedupes and orders marks so run comparison is a plain string check. */
export function sortMarks(marks: readonly Mark[]): Mark[] {
  // Stored documents are untrusted: `marks` may be any shape at all.
  return [...new Set(Array.isArray(marks) ? marks : [])]
    .filter(isMark)
    .sort((a, b) => (MARK_ORDER.get(a) ?? 0) - (MARK_ORDER.get(b) ?? 0));
}

/** Identity of a run's formatting, ignoring its text. */
function formatKey(run: TextRun): string {
  return `${(run.marks ?? []).join(',')}|${run.link ?? ''}`;
}

function makeRun(
  text: string,
  marks: readonly Mark[] | undefined,
  link: string | undefined,
  math?: unknown,
): TextRun {
  // A formula is its TeX and nothing else: the atom character, no marks, no
  // link. Stored documents are untrusted, so a `math` that is not a string is
  // no formula, and the run is read as the text it carries.
  if (typeof math === 'string') {
    return { text: MATH_ATOM, math: normalizeInlineTex(math) };
  }

  const run: TextRun = { text };
  const sorted = sortMarks(marks ?? []);

  if (sorted.length > 0) {
    run.marks = sorted;
  }

  // Every run in the system is built here, which makes this the one place that
  // can guarantee no unsafe href ever enters the model — including runs coming
  // straight out of a database via normalizeDocument.
  const safeLink = typeof link === 'string' ? sanitizeReadUrl(link) : null;

  if (safeLink) {
    run.link = safeLink;
  }

  return run;
}

/**
 * Canonical form: no empty runs, marks sorted, adjacent runs with identical
 * formatting merged. Every operation ends with this so that structurally equal
 * content is also deeply equal.
 */
export function normalizeRuns(runs: readonly TextRun[]): RichText {
  const out: RichText = [];

  for (const raw of runs) {
    // A formula is one atom whatever its stored `text` says, and an empty one
    // is nothing: there is no TeX to keep and nothing a renderer could draw.
    if (typeof raw?.math === 'string') {
      const atom = makeRun(MATH_ATOM, undefined, undefined, raw.math);

      if (atom.math !== '') {
        out.push(atom);
      }

      continue;
    }

    if (typeof raw?.text !== 'string' || raw.text.length === 0) {
      continue;
    }

    const run = makeRun(raw.text, raw.marks, raw.link);
    const previous = out.at(-1);

    if (previous && !isMathRun(previous) && formatKey(previous) === formatKey(run)) {
      previous.text += run.text;
      continue;
    }

    out.push(run);
  }

  return out;
}

export function richFromPlainText(text: string, marks?: readonly Mark[], link?: string): RichText {
  return text.length === 0 ? [] : normalizeRuns([makeRun(text, marks, link)]);
}

/**
 * The text of the content, offset for offset: each formula is one
 * {@link MATH_ATOM}. This is what carets, input rules and slices measure.
 */
export function richToPlainText(content: readonly TextRun[]): string {
  let text = '';

  for (const run of content) {
    text += run.text;
  }

  return text;
}

/**
 * The text a person would read off the content: each formula as `$TeX$`.
 *
 * Not offset-aligned with the content, so never for measuring. It is for the
 * places that turn rich text into plain text for good -- pasting into a code
 * block, announcing a selection.
 */
export function richToSourceText(content: readonly TextRun[]): string {
  let text = '';

  for (const run of content) {
    text += isMathRun(run) ? `$${run.math}$` : run.text;
  }

  return text;
}

export function richLength(content: readonly TextRun[]): number {
  let length = 0;

  for (const run of content) {
    length += run.text.length;
  }

  return length;
}

export function isRichEmpty(content: readonly TextRun[]): boolean {
  return richLength(content) === 0;
}

/**
 * Structural equality of two canonical run lists.
 *
 * Both sides come out of {@link normalizeRuns}, so comparing runs pairwise is
 * exact — there is no other way to express the same content.
 */
export function richEquals(a: readonly TextRun[], b: readonly TextRun[]): boolean {
  if (a.length !== b.length) {
    return false;
  }

  return a.every((run, index) => {
    const other = b[index];

    return (
      other !== undefined &&
      run.text === other.text &&
      run.link === other.link &&
      run.math === other.math &&
      (run.marks ?? []).join(',') === (other.marks ?? []).join(',')
    );
  });
}

export function cloneRichText(content: readonly TextRun[]): RichText {
  return content.map((run) => makeRun(run.text, run.marks, run.link, run.math));
}

/**
 * `offset` inside `[0, total]`. One that is no number at all (NaN, or an
 * argument left out) is 0: `Math.min` and `Math.max` hand NaN straight
 * through, and every comparison with it is false, so a slice bounded by one
 * was empty and the op built on it lost text -- `richInsert(content,
 * undefined, x)` answered `x` alone.
 */
function clampOffset(offset: number, total: number): number {
  // `typeof` first: `Number.isNaN(undefined)` is false. Whole, so that the
  // two slices either side of an offset agree on where it is.
  return typeof offset !== 'number' || Number.isNaN(offset)
    ? 0
    : Math.trunc(Math.max(0, Math.min(offset, total)));
}

/** Half-open slice `[start, end)` in character offsets. Clamps out-of-range. */
export function richSlice(content: readonly TextRun[], start: number, end: number): RichText {
  const total = richLength(content);
  const from = clampOffset(start, total);
  const to = Math.max(from, clampOffset(end, total));

  if (from === to) {
    return [];
  }

  const out: TextRun[] = [];
  let cursor = 0;

  for (const run of content) {
    const runStart = cursor;
    const runEnd = cursor + run.text.length;
    cursor = runEnd;

    if (runEnd <= from) {
      continue;
    }

    if (runStart >= to) {
      break;
    }

    const sliceStart = Math.max(0, from - runStart);
    const sliceEnd = Math.min(run.text.length, to - runStart);

    if (sliceEnd > sliceStart) {
      out.push(makeRun(run.text.slice(sliceStart, sliceEnd), run.marks, run.link, run.math));
    }
  }

  return normalizeRuns(out);
}

export function richSplit(content: readonly TextRun[], offset: number): [RichText, RichText] {
  const total = richLength(content);
  return [richSlice(content, 0, offset), richSlice(content, offset, total)];
}

export function richConcat(...parts: ReadonlyArray<readonly TextRun[]>): RichText {
  return normalizeRuns(parts.flat());
}

export function richInsert(
  content: readonly TextRun[],
  offset: number,
  insert: readonly TextRun[],
): RichText {
  const [before, after] = richSplit(content, offset);
  return richConcat(before, insert, after);
}

export function richDelete(content: readonly TextRun[], start: number, end: number): RichText {
  const total = richLength(content);
  // Read as every op reads an offset, then ordered: richSlice clamps rather
  // than rejects, so a reversed range makes the two slices overlap and this
  // concatenation *duplicates* the text in between instead of deleting
  // anything. Reachable from the editor when the caret moves left while the
  // slash menu is still open. Ordered before they were read, one offset that
  // was no number made both ends NaN and nothing was deleted.
  const first = clampOffset(start, total);
  const second = clampOffset(end, total);

  return richConcat(
    richSlice(content, 0, Math.min(first, second)),
    richSlice(content, Math.max(first, second), total),
  );
}

/* -------------------------------------------------------------------------- */
/* Formatting                                                                  */
/* -------------------------------------------------------------------------- */

function withMark(run: TextRun, mark: Mark, active: boolean): TextRun {
  const current = run.marks ?? [];
  const next = active ? [...current, mark] : current.filter((existing) => existing !== mark);

  return makeRun(run.text, next, run.link, run.math);
}

/**
 * `content` with each run of `[start, end)` replaced by `change`'s, which
 * keeps the run's text: the one place a mark or a link is put on a range.
 *
 * The offsets are clamped once, here, and a range that is then empty or
 * reversed changes nothing. Compared as they were given, a NaN or missing
 * `end` passed for a range (every comparison with NaN is false) while each of
 * the three slices read it as 0 on its own, and the text before `start` was
 * written twice: "abcdefgh" marked from 2 to NaN came back "ababcdefgh".
 */
function formatRange(
  content: readonly TextRun[],
  start: number,
  end: number,
  change: (run: TextRun) => TextRun,
): RichText {
  const total = richLength(content);
  const from = clampOffset(start, total);
  const to = clampOffset(end, total);

  if (from >= to) {
    return normalizeRuns(content);
  }

  return richConcat(
    richSlice(content, 0, from),
    richSlice(content, from, to).map(change),
    richSlice(content, to, total),
  );
}

/** Adds or removes a mark across `[start, end)`. */
export function richSetMark(
  content: readonly TextRun[],
  start: number,
  end: number,
  mark: Mark,
  active: boolean,
): RichText {
  return formatRange(content, start, end, (run) => withMark(run, mark, active));
}

/**
 * Flips a mark across a range.
 *
 * The range is treated as marked only when *every* character carries the mark,
 * so a partially bold selection bolds the rest rather than unbolding — the
 * behaviour every word processor has.
 */
export function richToggleMark(
  content: readonly TextRun[],
  start: number,
  end: number,
  mark: Mark,
): RichText {
  const active = richActiveMarks(content, start, end).includes(mark);
  return richSetMark(content, start, end, mark, !active);
}

/**
 * Sets a link across `[start, end)`, or with `null` clears it.
 *
 * The href is held to the rule every run's link is (`makeRun`):
 * `sanitizeReadUrl`, a destination as content holds one, so it has a scheme or
 * is `#…`, `/…`, `//host` or an email address. One it refuses changes nothing.
 * It used to clear the link already on the range, as `null` does: a bare
 * `example.com`, which `sanitizeUrl` completes for a reader typing one, took
 * the old link away and put none in its place. Pass `sanitizeUrl`'s answer for
 * typed input, as the editor's `setLink` does.
 */
export function richSetLink(
  content: readonly TextRun[],
  start: number,
  end: number,
  href: string | null,
): RichText {
  // Only `null` clears a link. A refused string changes nothing, and neither
  // does anything that is no string at all: a caller that left the argument
  // out took the link away.
  if (href !== null && (typeof href !== 'string' || sanitizeReadUrl(href) === null)) {
    return normalizeRuns(content);
  }

  return formatRange(content, start, end, (run) =>
    makeRun(run.text, run.marks, href ?? undefined, run.math),
  );
}

/** Marks carried by every character in `[start, end)`. Empty for an empty range. */
export function richActiveMarks(content: readonly TextRun[], start: number, end: number): Mark[] {
  // A formula carries no marks, so counting one would make every range holding
  // a formula read as unformatted: bolding "a $x$ b" twice bolded it both
  // times. Formatting is the text's, and a range of formulas alone has none.
  const runs = richSlice(content, start, end).filter((run) => !isMathRun(run));
  const first = runs[0];

  if (!first) {
    return [];
  }

  let shared = new Set(first.marks ?? []);

  for (const run of runs.slice(1)) {
    const runMarks = new Set(run.marks ?? []);
    shared = new Set([...shared].filter((mark) => runMarks.has(mark)));
  }

  return sortMarks([...shared]);
}

/** The link shared by every character in `[start, end)`, if there is one. */
export function richActiveLink(
  content: readonly TextRun[],
  start: number,
  end: number,
): string | null {
  // Formulas carry no link, for the reason they carry no marks.
  const runs = richSlice(content, start, end).filter((run) => !isMathRun(run));
  const first = runs[0];

  if (!first?.link) {
    return null;
  }

  return runs.every((run) => run.link === first.link) ? first.link : null;
}

/**
 * Marks that newly typed text at `offset` should inherit.
 *
 * Formatting is continued from the character to the left, which is what makes
 * typing at the end of a bold word stay bold. A `code` mark is deliberately not
 * inherited past its end, and neither is a link — otherwise every character
 * typed after a link would silently join it.
 *
 * `code` is the one mark that needs the character to the *right* as well.
 * Bold has a delimiter the reader supplies by eye, so growing a bold word is
 * what the writer meant; a code span is a container, and there is no way to
 * type your way out of one that always extends. Inside the span both
 * neighbours are code and the mark is kept, so a caret placed mid-span still
 * reports itself as code.
 */
export function richMarksAt(content: readonly TextRun[], offset: number): Mark[] {
  if (offset <= 0) {
    return [];
  }

  const inherited = richActiveMarks(content, offset - 1, offset);

  if (!inherited.includes('code')) {
    return inherited;
  }

  // At the end of the content the slice is empty, so the span ends here too.
  return richActiveMarks(content, offset, offset + 1).includes('code')
    ? inherited
    : inherited.filter((mark) => mark !== 'code');
}

export function richLinkAt(content: readonly TextRun[], offset: number): string | null {
  // Read before the sum: an offset that is no number is 0, and one more than
  // NaN is NaN, an empty range that has no link.
  const at = clampOffset(offset, richLength(content));

  return richActiveLink(content, at, at + 1);
}
