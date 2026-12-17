import type { Block, BlockType } from './document.ts';
import { isMathRun } from './rich-text.ts';

/**
 * The headings of a document, as a table of contents lists them.
 *
 * Pure, like the rest of the model: a server builds the same outline from a
 * stored document that the editor jumps by.
 */

/** One heading of a document. */
export interface OutlineEntry {
  /** The heading's block id. */
  readonly id: string;
  /** 1 to 6. */
  readonly level: number;
  /** Its text, on one line, without formatting; a formula is its TeX. */
  readonly text: string;
  /**
   * The fragment that names it, unique in the document: the target of
   * `#slug`, and the `id` `blocksToHtml` writes with `headingIds`.
   */
  readonly slug: string;
}

const HEADING_LEVELS: Partial<Record<BlockType, number>> = {
  heading1: 1,
  heading2: 2,
  heading3: 3,
  heading4: 4,
  heading5: 5,
  heading6: 6,
};

/** What a heading with no letter, digit or symbol GitHub keeps is called. */
const UNNAMED = 'section';

/**
 * A heading's text as a fragment, by GitHub's rule: lower case, everything but
 * letters, marks, digits, `_`, `-` and spaces taken out (a `₂` or a `½` is no
 * digit there), each space a `-`. The
 * static site generators and Markdown hosts follow the same one, so a link
 * written against this editor's HTML works against theirs.
 */
function slugOf(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{Nd}\p{Nl}\p{Pc}\- ]/gu, '')
    .replaceAll(' ', '-');

  return slug === '' ? UNNAMED : slug;
}

/**
 * The document's headings, in order, each with a slug no other has: a second
 * "Install" is `install-1`, a third `install-2`, and a number that is already
 * another heading's own slug is passed over.
 *
 * Headings under a collapsed toggle are included: they are in the document.
 */
export function headingOutline(blocks: readonly Block[]): OutlineEntry[] {
  const used = new Set<string>();
  // Where the count for a repeated slug stands, so a page of identical
  // headings does not count from 1 for each.
  const counts = new Map<string, number>();
  const outline: OutlineEntry[] = [];

  for (const block of blocks) {
    const level = HEADING_LEVELS[block.type];

    if (level === undefined) {
      continue;
    }

    const text = block.content
      .map((run) => (isMathRun(run) ? (run.math ?? '') : run.text))
      .join('')
      .replace(/\s/g, ' ')
      .trim();
    const base = slugOf(text);
    let slug = base;

    if (used.has(slug)) {
      let count = counts.get(base) ?? 0;

      do {
        count += 1;
        slug = `${base}-${count}`;
      } while (used.has(slug));

      counts.set(base, count);
    }

    used.add(slug);
    outline.push({ id: block.id, level, text, slug });
  }

  return outline;
}

/**
 * The slug an in-page destination (`#install`) names, or null for any other
 * destination. Percent-encoding is undone, since a link's is stored encoded
 * where it holds letters outside ASCII; a malformed escape is read as it is.
 */
export function fragmentOf(href: string): string | null {
  if (!href.startsWith('#') || href.length === 1) {
    return null;
  }

  const fragment = href.slice(1);

  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}
