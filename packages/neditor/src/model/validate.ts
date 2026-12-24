import { sanitizeReadImageUrl, sanitizeReadUrl } from '../util/url.ts';
import type { BlockType, NEditorDocument } from './document.ts';
import {
  MAX_DEPTH,
  MAX_CODE_LANGUAGE_LENGTH,
  MAX_LIST_START,
  isBlockType,
  isCodeLanguage,
  isImageWidth,
  isListStart,
  normalizeDocument,
} from './document.ts';
import { MARKS } from './rich-text.ts';
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, isTableAlign } from './table.ts';

/**
 * What {@link validateDocument} found wrong.
 *
 * - `type`: a value of the wrong kind (a document that is no object, `blocks`
 *   that is no array, a `depth` that is a string, a run's `text` missing).
 * - `unknown_field`: a field the model does not have, or one this block's
 *   type does not hold (`checked` on a paragraph).
 * - `block_type`: a `type` that is not a {@link BlockType}.
 * - `mark`: a mark that is not in `MARKS`.
 * - `id`: an `id` that is not a non-empty string, or that an earlier block
 *   already has.
 * - `depth`: not a whole number from 0 to `MAX_DEPTH`.
 * - `start`: not a whole number from 0 to `MAX_LIST_START`.
 * - `language`: a code block's language that is not 1 to
 *   `MAX_CODE_LANGUAGE_LENGTH` letters, digits and `_ + # . -`.
 * - `align`: a table's `align` that is not a list of `'left'`, `'center'`,
 *   `'right'` and `null`.
 * - `width`: an image's `width` that is not a whole percentage from 1 to 100.
 * - `url`: a link or image source the editor would drop as unsafe.
 * - `table_size`: more than `MAX_TABLE_ROWS` rows, or more than
 *   `MAX_TABLE_COLUMNS` cells in a row.
 */
export type DocumentErrorCode =
  | 'type'
  | 'unknown_field'
  | 'block_type'
  | 'mark'
  | 'id'
  | 'depth'
  | 'start'
  | 'language'
  | 'align'
  | 'width'
  | 'url'
  | 'table_size';

export interface DocumentError {
  readonly code: DocumentErrorCode;
  /**
   * Where, as the keys that lead to the value from the document:
   * `['blocks', 3, 'content', 0, 'link']`. Empty for the document itself.
   */
  readonly path: readonly (string | number)[];
  /** In English, without the path. */
  readonly message: string;
}

export type DocumentValidation =
  | {
      readonly ok: true;
      /** The document as `normalizeDocument` gives it back: canonical, and a copy. */
      readonly doc: NEditorDocument;
    }
  | { readonly ok: false; readonly error: DocumentError };

/** The fields every block has. */
const BLOCK_FIELDS = new Set(['id', 'type', 'content', 'depth']);

/** The fields a block of one type holds beside those. */
const TYPE_FIELDS: Partial<Record<BlockType, ReadonlySet<string>>> = {
  todo: new Set(['checked']),
  numbered_list: new Set(['start']),
  code: new Set(['language']),
  callout: new Set(['icon']),
  toggle: new Set(['collapsed']),
  image: new Set(['src', 'alt', 'width', 'href']),
  table: new Set(['rows', 'align']),
};

const RUN_FIELDS = new Set(['text', 'marks', 'link', 'math']);
const MARK_SET = new Set<string>(MARKS);

type Path = (string | number)[];

class Invalid {
  constructor(readonly error: DocumentError) {}
}

function fail(code: DocumentErrorCode, path: Path, message: string): never {
  throw new Invalid({ code, path, message });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, path: Path, what: string): Record<string, unknown> {
  if (!isRecord(value)) {
    fail('type', path, `${what} must be an object.`);
  }

  return value;
}

function onlyFields(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: Path,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      fail('unknown_field', [...path, key], `"${key}" is not a field here.`);
    }
  }
}

function runs(value: unknown, path: Path): void {
  if (!Array.isArray(value)) {
    fail('type', path, 'Rich text must be an array of runs.');
  }

  value.forEach((raw, index) => {
    const at = [...path, index];
    const run = record(raw, at, 'A run');

    onlyFields(run, RUN_FIELDS, at);

    if (typeof run.text !== 'string') {
      fail('type', [...at, 'text'], 'A run’s text must be a string.');
    }

    if (run.math !== undefined && typeof run.math !== 'string') {
      fail('type', [...at, 'math'], 'A formula’s TeX must be a string.');
    }

    if (run.marks !== undefined) {
      if (!Array.isArray(run.marks)) {
        fail('type', [...at, 'marks'], 'Marks must be an array.');
      }

      run.marks.forEach((mark, which) => {
        if (typeof mark !== 'string' || !MARK_SET.has(mark)) {
          fail('mark', [...at, 'marks', which], `Marks are ${MARKS.join(', ')}.`);
        }
      });
    }

    if (run.link !== undefined) {
      if (typeof run.link !== 'string') {
        fail('type', [...at, 'link'], 'A link must be a string.');
      }

      if (sanitizeReadUrl(run.link) === null) {
        fail('url', [...at, 'link'], 'The editor does not allow this link.');
      }
    }
  });
}

function block(raw: unknown, index: number, ids: Set<string>): void {
  const path: Path = ['blocks', index];
  const value = record(raw, path, 'A block');

  if (!isBlockType(value.type)) {
    fail('block_type', [...path, 'type'], 'Not a block type this editor has.');
  }

  const type = value.type;
  const own = TYPE_FIELDS[type];

  for (const key of Object.keys(value)) {
    if (!BLOCK_FIELDS.has(key) && !own?.has(key)) {
      fail(
        'unknown_field',
        [...path, key],
        Object.values(TYPE_FIELDS).some((fields) => fields?.has(key))
          ? `A ${type} block has no "${key}".`
          : `"${key}" is not a field of a block.`,
      );
    }
  }

  if (typeof value.id !== 'string' || value.id.length === 0) {
    fail('id', [...path, 'id'], 'An id must be a non-empty string.');
  }

  if (ids.has(value.id)) {
    fail('id', [...path, 'id'], 'An earlier block has the same id.');
  }

  ids.add(value.id);

  if (
    !Number.isInteger(value.depth) ||
    (value.depth as number) < 0 ||
    (value.depth as number) > MAX_DEPTH
  ) {
    fail('depth', [...path, 'depth'], `Depth must be a whole number from 0 to ${MAX_DEPTH}.`);
  }

  runs(value.content, [...path, 'content']);

  for (const flag of ['checked', 'collapsed'] as const) {
    if (value[flag] !== undefined && typeof value[flag] !== 'boolean') {
      fail('type', [...path, flag], `"${flag}" must be true or false.`);
    }
  }

  if (value.start !== undefined && !isListStart(value.start)) {
    fail(
      'start',
      [...path, 'start'],
      `A list starts from a whole number from 0 to ${MAX_LIST_START}.`,
    );
  }

  if (value.language !== undefined && !isCodeLanguage(value.language)) {
    fail(
      'language',
      [...path, 'language'],
      `A language is 1 to ${MAX_CODE_LANGUAGE_LENGTH} letters, digits and "_ + # . -".`,
    );
  }

  if (
    value.align !== undefined &&
    !(
      Array.isArray(value.align) &&
      value.align.every((entry: unknown) => entry === null || isTableAlign(entry))
    )
  ) {
    fail('align', [...path, 'align'], 'A column is aligned "left", "center", "right" or null.');
  }

  if (value.width !== undefined && !isImageWidth(value.width)) {
    fail('width', [...path, 'width'], 'An image’s width is a whole percentage from 1 to 100.');
  }

  for (const text of ['icon', 'alt', 'src', 'href'] as const) {
    if (value[text] !== undefined && typeof value[text] !== 'string') {
      fail('type', [...path, text], `"${text}" must be a string.`);
    }
  }

  if (
    typeof value.src === 'string' &&
    value.src !== '' &&
    sanitizeReadImageUrl(value.src) === null
  ) {
    fail('url', [...path, 'src'], 'The editor does not allow this image source.');
  }

  if (typeof value.href === 'string' && sanitizeReadUrl(value.href) === null) {
    fail('url', [...path, 'href'], 'The editor does not allow this link.');
  }

  if (value.rows !== undefined) {
    if (!Array.isArray(value.rows)) {
      fail('type', [...path, 'rows'], 'A table’s rows must be an array.');
    }

    if (value.rows.length > MAX_TABLE_ROWS) {
      fail('table_size', [...path, 'rows'], `A table holds at most ${MAX_TABLE_ROWS} rows.`);
    }

    value.rows.forEach((row: unknown, which: number) => {
      const at = [...path, 'rows', which];

      if (!Array.isArray(row)) {
        fail('type', at, 'A row must be an array of cells.');
      }

      if (row.length > MAX_TABLE_COLUMNS) {
        fail('table_size', at, `A row holds at most ${MAX_TABLE_COLUMNS} cells.`);
      }

      row.forEach((cell, column) => runs(cell, [...at, column]));
    });
  }
}

/**
 * Checks an untrusted value -- a request body, a stored row -- against the
 * document format, and gives it back normalized.
 *
 * It rejects what is not a document of this version of the model, and
 * nothing the editor itself can produce: every document `normalizeDocument`
 * returns passes, and so does every document the editor makes. The Markdown
 * and HTML readers' blocks pass once `normalizeDocument` has clamped their
 * depths: raw, one nested past `MAX_DEPTH` is refused for its `depth`. What
 * it rejects, with the first problem's path:
 *
 * - a value of the wrong kind, a missing `id`, `type`, `content` or `depth`,
 *   and any field the model or the block's type does not have;
 * - a block type, or a mark, this version does not have;
 * - an empty id, or one an earlier block has;
 * - a link or image source the editor would drop as unsafe (`javascript:`, a
 *   bare host);
 * - a `depth` past `MAX_DEPTH`, a `start` past `MAX_LIST_START`, a code
 *   block's `language` that `isCodeLanguage` refuses, a table past
 *   `MAX_TABLE_ROWS` rows or `MAX_TABLE_COLUMNS` cells in a row, a table's
 *   `align` that is not a list of `left`, `center`, `right` and `null`.
 *
 * Everything else `normalizeDocument` tidies, and the document returned is
 * tidied: marks sorted, runs merged, control characters and `\r` taken out of
 * text, depths re-clamped so no block is more than one level below the one
 * above it, a ragged table squared, a callout icon cut to one character, a
 * `start` no list begins with dropped, a table's `align` cut or padded to its
 * width, marks or a link on a formula dropped (a formula takes neither, and a
 * safe link there is no `url` error). An empty `blocks` comes back as one
 * empty paragraph.
 *
 * It sets no size limit of its own: how much text or how many blocks a host
 * stores is the host's to bound.
 */
export function validateDocument(value: unknown): DocumentValidation {
  try {
    const doc = record(value, [], 'A document');

    onlyFields(doc, new Set(['blocks']), []);

    if (!Array.isArray(doc.blocks)) {
      fail('type', ['blocks'], '"blocks" must be an array.');
    }

    const ids = new Set<string>();

    doc.blocks.forEach((raw: unknown, index: number) => block(raw, index, ids));

    return { ok: true, doc: normalizeDocument(doc as Partial<NEditorDocument>) };
  } catch (thrown) {
    if (thrown instanceof Invalid) {
      return { ok: false, error: thrown.error };
    }

    throw thrown;
  }
}
