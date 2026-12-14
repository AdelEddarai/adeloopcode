/**
 * The spreadsheet model (SheetPanel.tsx): a workbook as sheets of cells addressed A1-style, CSV/TSV parsing and
 * writing for the text kinds, and the value diff that marks what an agent changed between two readings.
 * Pure like notebook.ts — the .xlsx reading/writing itself happens in the runner (engtools.ts ops, openpyxl),
 * which hands this model JSON; everything about grids, refs and diffs is here and tested.
 */

export interface SheetCell {
  /** Display value (for formula cells: the last calculated value Excel/openpyxl cached, when known). */
  v: string;
  /** The formula, when the cell holds one (leading "=" kept). */
  f?: string;
}

export interface SheetGrid {
  name: string;
  /** A1 ref ("B3") -> cell. Empty cells are absent. */
  cells: Record<string, SheetCell>;
}

export interface WorkbookModel {
  sheets: SheetGrid[];
  active: string;
}

/** 0-based column index -> letters ("A", "Z", "AA"). */
export function colName(idx: number): string {
  let s = "";
  let n = idx + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Letters -> 0-based column index, or -1 when not letters. */
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    if (ch < "A" || ch > "Z") return -1;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

/** A1 ref for a 0-based row/column. */
export const cellRef = (row: number, col: number): string => `${colName(col)}${row + 1}`;

/** Parse an A1 ref ("$B$3" tolerated) to 0-based row/column, or null. */
export function parseRef(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(ref.trim());
  if (!m) return null;
  const col = colIndex(m[1]!);
  const row = parseInt(m[2]!, 10) - 1;
  return col >= 0 && row >= 0 ? { row, col } : null;
}

/** The used extent of a grid: last row/col (0-based inclusive), for sizing the rendered table. */
export function gridExtent(g: SheetGrid): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  for (const ref of Object.keys(g.cells)) {
    const p = parseRef(ref);
    if (p) {
      rows = Math.max(rows, p.row + 1);
      cols = Math.max(cols, p.col + 1);
    }
  }
  return { rows, cols };
}

/** Display values by ref, for diffing two readings (formulas alone changing count as changes too). */
export function valueMap(g: SheetGrid): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [ref, c] of Object.entries(g.cells)) out[ref] = c.f ? `${c.f} → ${c.v}` : c.v;
  return out;
}

/** Refs whose value (or formula) differs between two readings of the same sheet. */
export function changedRefs(before: Record<string, string>, after: Record<string, string>): string[] {
  const out: string[] = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (before[k] !== after[k]) out.push(k);
  return out;
}

/** CSV/TSV text -> rows of strings. Quotes, doubled quotes and newlines inside quotes handled; ragged rows kept. */
export function parseCsv(text: string, sep = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) pushField();
    else if (ch === "\n") pushRow();
    else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      pushRow();
    } else field += ch;
  }
  if (field !== "" || row.length) pushRow();
  return rows;
}

/** Rows -> CSV/TSV text: a field is quoted only when it must be (separator, quote, newline). */
export function serializeCsv(rows: string[][], sep = ","): string {
  const esc = (f: string): string => (/["\n\r]/.test(f) || f.includes(sep) ? `"${f.replace(/"/g, '""')}"` : f);
  return `${rows.map((r) => r.map(esc).join(sep)).join("\n")}\n`;
}

/** A CSV document as a one-sheet workbook model. */
export function csvWorkbook(text: string, sep = ","): WorkbookModel {
  const rows = parseCsv(text, sep);
  const cells: Record<string, SheetCell> = {};
  rows.forEach((r, ri) => r.forEach((v, ci) => {
    if (v !== "") cells[cellRef(ri, ci)] = { v };
  }));
  return { sheets: [{ name: "Sheet1", cells }], active: "Sheet1" };
}

/** A workbook model back to CSV text (its active sheet; formulas write as their formula). */
export function workbookCsv(wb: WorkbookModel, sep = ","): string {
  const g = wb.sheets.find((s) => s.name === wb.active) ?? wb.sheets[0];
  if (!g) return "";
  const { rows, cols } = gridExtent(g);
  const out: string[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: string[] = [];
    for (let c = 0; c < cols; c++) {
      const cell = g.cells[cellRef(r, c)];
      row.push(cell ? (cell.f ?? cell.v) : "");
    }
    out.push(row);
  }
  return serializeCsv(out, sep);
}
