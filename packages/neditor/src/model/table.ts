import type { RichText, TextRun } from './rich-text.ts';
import { cloneRichText, normalizeRuns, richFromPlainText } from './rich-text.ts';

/**
 * Table geometry.
 *
 * A table is one block holding a rectangular grid of rich text, rather than a
 * container of blocks. Cells hold text, not arbitrary structure, so the flat
 * block list stays flat and every other feature — undo, selection, the
 * clipboard — keeps working on the table as a single unit.
 *
 * Every operation returns a new grid and guarantees the result is rectangular
 * and non-empty, so the renderer never has to reason about ragged rows.
 */

export type TableRows = RichText[][];

export const MIN_TABLE_SIZE = 1;

/**
 * The largest grid a table may hold.
 *
 * A grid is the one place in the model where a small document expands into a
 * large one. {@link normalizeTableRows} squares off ragged rows, so a stored
 * table declaring one row of 5,000 cells and 5,000 rows of one cell is a few
 * hundred kilobytes of JSON that becomes 25 million cells — and the renderer
 * builds an element and its own contenteditable host per cell, so the page is
 * gone long before the last one is created.
 *
 * Depth has `MAX_DEPTH` for exactly this reason; a grid multiplies where depth
 * only adds, so it needs the bound more. Like that one it binds edits too, not
 * just loads: a cap enforced only on the way in would truncate on reload a
 * table the editor had been happy to grow.
 */
export const MAX_TABLE_ROWS = 1000;
export const MAX_TABLE_COLUMNS = 64;

export interface TableSize {
  readonly rows: number;
  readonly columns: number;
}

export function tableSize(rows: TableRows): TableSize {
  return { rows: rows.length, columns: rows[0]?.length ?? 0 };
}

/** A dimension inside `[MIN_TABLE_SIZE, max]`. NaN falls back to the minimum. */
function clamp(value: number, max: number): number {
  return Math.min(max, Math.max(MIN_TABLE_SIZE, Math.trunc(value) || MIN_TABLE_SIZE));
}

export function createTableRows(rowCount = 3, columnCount = 3): TableRows {
  // Public API, so the counts are arguments rather than facts. Bounded the same
  // way a stored grid is: `Array.from({ length: 1e9 })` is not a table.
  const rows = clamp(rowCount, MAX_TABLE_ROWS);
  const columns = clamp(columnCount, MAX_TABLE_COLUMNS);

  return Array.from({ length: rows }, () => Array.from({ length: columns }, (): RichText => []));
}

/**
 * Coerces anything grid-shaped into a rectangular, non-empty table.
 *
 * Rows past {@link MAX_TABLE_ROWS} and columns past {@link MAX_TABLE_COLUMNS}
 * are cut. That is right for a stored grid, which is one block and has to
 * stay one; a reader of pasted content asks {@link splitTableRows} instead,
 * which keeps every row.
 */
export function normalizeTableRows(value: unknown): TableRows {
  const rows = rowsOf(value).slice(0, MAX_TABLE_ROWS);

  return rows.length === 0 ? createTableRows() : squareRows(rows);
}

/**
 * Every row of a grid, as tables of at most {@link MAX_TABLE_ROWS} rows each:
 * what a reader of foreign content (pasted Markdown, pasted HTML) makes its
 * table blocks from, one block per grid returned, in order.
 *
 * {@link normalizeTableRows} cut a pasted table at 1,000 rows and the rest was
 * in no block, with no sign of it. Here the rows past the cap go on in a
 * further table: each row is in exactly one grid, none is repeated and no
 * header row is made up for the later ones. All the grids are squared off to
 * one width, the widest row's, as the single table would have been; columns
 * past {@link MAX_TABLE_COLUMNS} are still cut, since a column has nowhere
 * else to go. Always at least one grid, as `normalizeTableRows` always
 * answers a table.
 */
export function splitTableRows(value: unknown): TableRows[] {
  const rows = rowsOf(value);

  if (rows.length === 0) {
    return [createTableRows()];
  }

  const squared = squareRows(rows);
  const tables: TableRows[] = [];

  for (let from = 0; from < squared.length; from += MAX_TABLE_ROWS) {
    tables.push(squared.slice(from, from + MAX_TABLE_ROWS));
  }

  return tables;
}

/** The rows of anything grid-shaped: what is not a row is dropped. */
function rowsOf(value: unknown): unknown[][] {
  return Array.isArray(value) ? (value.filter(Array.isArray) as unknown[][]) : [];
}

/** `rows`, at least one, as a rectangle of canonical cells no wider than the cap. */
function squareRows(rows: readonly unknown[][]): TableRows {
  // The widest row sets the width; short rows are padded rather than dropped.
  //
  // Folded rather than spread. `Math.max(...rows.map(…))` passes one argument
  // per row and overflows the call stack somewhere north of 100,000 of them,
  // which is a RangeError out of `setDocument` for a document that merely has a
  // lot of rows -- and `splitTableRows` hands this every row there is.
  const columns = Math.min(
    MAX_TABLE_COLUMNS,
    rows.reduce((widest, row) => Math.max(widest, row.length), MIN_TABLE_SIZE),
  );

  return rows.map((row) =>
    Array.from({ length: columns }, (_, index) => {
      const cell = row[index];

      // A cell stored as a string is its text, as a block's string `content`
      // is (`normalizeDocument`): `rows: [['a', 'b']]` came back as two empty
      // cells where `content: 'a'` was migrated.
      if (typeof cell === 'string') {
        return richFromPlainText(cell);
      }

      // A cell that is not a list of runs is read as a single run, which
      // `normalizeRuns` then keeps or drops on its own terms. Passing it
      // straight through threw `runs is not iterable` out of `normalizeDocument`
      // -- the one function documented as the untrusted-input boundary -- so a
      // stored table whose cells were bare `{ text }` objects took down
      // `createEditor` and `setDocument` with it and left a blank page.
      return normalizeRuns(Array.isArray(cell) ? (cell as RichText) : [cell as TextRun]);
    }),
  );
}

export function cloneTableRows(rows: TableRows): TableRows {
  return rows.map((row) => row.map(cloneRichText));
}

export function tableCell(rows: TableRows, row: number, column: number): RichText | undefined {
  return rows[row]?.[column];
}

export function tableSetCell(
  rows: TableRows,
  row: number,
  column: number,
  content: RichText,
): TableRows {
  if (!rows[row] || rows[row][column] === undefined) {
    return rows.map((current) => [...current]);
  }

  return rows.map((current, rowIndex) =>
    current.map((cell, columnIndex) =>
      rowIndex === row && columnIndex === column ? normalizeRuns(content) : cell,
    ),
  );
}

/**
 * Inserts an empty row. `at` is clamped, so `length` appends.
 *
 * At 1000 rows the grid is returned unchanged, so the editor
 * cannot build a table that `normalizeTableRows` would truncate on reload.
 */
export function tableInsertRow(rows: TableRows, at: number): TableRows {
  const { columns } = tableSize(rows);

  if (rows.length >= MAX_TABLE_ROWS) {
    return rows.map((row) => [...row]);
  }

  const next = rows.map((row) => [...row]);
  next.splice(
    Math.max(0, Math.min(at, next.length)),
    0,
    Array.from({ length: Math.max(MIN_TABLE_SIZE, columns) }, (): RichText => []),
  );

  return next;
}

/**
 * Removes a row. The last remaining row is kept, emptied instead. An `at`
 * that names no row changes nothing: it used to empty a one-row table.
 */
export function tableDeleteRow(rows: TableRows, at: number): TableRows {
  if (!(Number.isInteger(at) && at >= 0 && at < rows.length)) {
    return rows.map((row) => [...row]);
  }

  if (rows.length <= MIN_TABLE_SIZE) {
    return createTableRows(MIN_TABLE_SIZE, tableSize(rows).columns);
  }

  return rows.filter((_, index) => index !== at).map((row) => [...row]);
}

/** Inserts an empty column, up to 64. */
export function tableInsertColumn(rows: TableRows, at: number): TableRows {
  if (tableSize(rows).columns >= MAX_TABLE_COLUMNS) {
    return rows.map((row) => [...row]);
  }

  return rows.map((row) => {
    const next = [...row];
    next.splice(Math.max(0, Math.min(at, next.length)), 0, []);
    return next;
  });
}

/**
 * Removes a column. The last remaining column is kept, emptied instead. An
 * `at` that names no column changes nothing, as for a row.
 */
export function tableDeleteColumn(rows: TableRows, at: number): TableRows {
  if (!(Number.isInteger(at) && at >= 0 && at < tableSize(rows).columns)) {
    return rows.map((row) => [...row]);
  }

  if (tableSize(rows).columns <= MIN_TABLE_SIZE) {
    return createTableRows(rows.length, MIN_TABLE_SIZE);
  }

  return rows.map((row) => row.filter((_, index) => index !== at));
}

/**
 * The cell reached by moving `delta` cells in reading order.
 *
 * Returns null past either end, which is what tells the caller to append a row
 * or step out of the table.
 */
export function tableStep(
  rows: TableRows,
  row: number,
  column: number,
  delta: number,
): { row: number; column: number } | null {
  const { columns } = tableSize(rows);

  if (columns === 0) {
    return null;
  }

  const index = row * columns + column + delta;

  if (index < 0 || index >= rows.length * columns) {
    return null;
  }

  return { row: Math.floor(index / columns), column: index % columns };
}

/**
 * How a column's text is aligned: the three a GFM delimiter row can say
 * (`:---`, `:---:`, `---:`). Physical, as Markdown and HTML have them: `left`
 * is left in a right-to-left table too.
 */
export type TableAlign = 'left' | 'center' | 'right';

/** A table's alignment, one entry per column; `null` is the default. */
export type TableAlignment = (TableAlign | null)[];

export function isTableAlign(value: unknown): value is TableAlign {
  return value === 'left' || value === 'center' || value === 'right';
}

/**
 * `value` as the alignment of a table `columns` wide: one entry per column,
 * anything that is not a {@link TableAlign} read as `null`, cut or padded to
 * the width. `undefined` where no column is aligned, so a table that aligns
 * nothing holds no field, and two that look the same stay deeply equal.
 */
export function normalizeTableAlign(value: unknown, columns: number): TableAlignment | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const align = Array.from({ length: columns }, (_, index): TableAlign | null =>
    isTableAlign(value[index]) ? value[index] : null,
  );

  return align.some((entry) => entry !== null) ? align : undefined;
}

/**
 * The alignment after a column command on a grid `columns` wide, as
 * {@link tableInsertColumn} and {@link tableDeleteColumn} change its columns:
 * an inserted column is not aligned, a deleted one takes its alignment with
 * it, and the last column emptied in place keeps none.
 */
export function tableAlignAfter(
  align: readonly (TableAlign | null)[] | undefined,
  columns: number,
  command: 'insert' | 'delete',
  at: number,
): TableAlignment | undefined {
  if (!align) {
    return undefined;
  }

  const next = Array.from({ length: columns }, (_, index) => align[index] ?? null);

  if (command === 'insert') {
    if (columns >= MAX_TABLE_COLUMNS) {
      return normalizeTableAlign(next, columns);
    }

    next.splice(Math.max(0, Math.min(at, next.length)), 0, null);

    return normalizeTableAlign(next, columns + 1);
  }

  if (!(Number.isInteger(at) && at >= 0 && at < columns)) {
    return normalizeTableAlign(next, columns);
  }

  if (columns <= MIN_TABLE_SIZE) {
    return undefined;
  }

  next.splice(at, 1);

  return normalizeTableAlign(next, columns - 1);
}
