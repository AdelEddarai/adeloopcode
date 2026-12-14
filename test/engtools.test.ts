// The engineering launch choices (engtools.ts) and the spreadsheet model (sheet.ts): pure deciding and parsing,
// exercised here without uvx, KiCad or Excel. The runner ops are smoke-tested live where the tools exist.
import assert from "node:assert/strict";
import test from "node:test";
import { isPcbPath, isSchematicPath, isSheetPath, kicadExportArgs, launchFor, type EngPresence } from "../src/engtools.js";
import { cellRef, changedRefs, colIndex, colName, csvWorkbook, gridExtent, parseCsv, parseRef, serializeCsv, valueMap, workbookCsv } from "../src/sheet.js";

const none: EngPresence = { uvx: false, npx: false, docker: false, pip: false, app: false };

test("launch choice: uvx first for python servers, pip command when installed, npx for Arduino", () => {
  assert.equal(launchFor("excel", none), null);
  assert.deepEqual(launchFor("excel", { ...none, uvx: true }), { command: "uvx", args: ["excel-mcp-server", "stdio"], env: {} });
  assert.equal(launchFor("excel", { ...none, pip: true })?.command, "excel-mcp-server");
  assert.equal(launchFor("kicad", { ...none, uvx: true })?.args[0], "kicad-mcp-server");
  assert.equal(launchFor("kicad", { ...none, pip: true })?.command, "kicad-mcp-server");
  assert.equal(launchFor("spice", { ...none, pip: true })?.command, "spicebridge");
  assert.equal(launchFor("spice", { ...none, uvx: true })?.command, "uvx");
  assert.equal(launchFor("spice", none), null);
  assert.deepEqual(launchFor("arduino", { ...none, npx: true }), { command: "npx", args: ["-y", "arduino-mcp"], env: {} });
  assert.equal(launchFor("arduino", { ...none, uvx: true }), null, "Arduino has no uvx path");
});

test("kicad export args and path kinds", () => {
  assert.deepEqual(kicadExportArgs("sch", "out.svg", "a.kicad_sch"), ["sch", "export", "svg", "--output", "out.svg", "a.kicad_sch"]);
  assert.deepEqual(kicadExportArgs("pcb", "o.svg", "b.kicad_pcb")[0], "pcb");
  assert.ok(isSchematicPath("x/y.kicad_sch") && isPcbPath("y.kicad_pcb") && isSheetPath("a.XLSX") && isSheetPath("a.tsv"));
  assert.ok(!isSchematicPath("a.kicad_pcb") && !isSheetPath("a.py"));
});

test("A1 addressing round trips past Z", () => {
  assert.equal(colName(0), "A");
  assert.equal(colName(25), "Z");
  assert.equal(colName(26), "AA");
  assert.equal(colIndex("AA"), 26);
  assert.equal(colIndex("a1"), -1);
  assert.deepEqual(parseRef("B3"), { row: 2, col: 1 });
  assert.deepEqual(parseRef("$AA$10"), { row: 9, col: 26 });
  assert.equal(parseRef("nope"), null);
  assert.equal(cellRef(2, 1), "B3");
});

test("CSV: quotes, embedded commas/newlines, ragged rows, round trip", () => {
  const text = 'a,"b,c","say ""hi"""\r\n1,2,"line1\nline2"\n3';
  const rows = parseCsv(text);
  assert.deepEqual(rows, [["a", "b,c", 'say "hi"'], ["1", "2", "line1\nline2"], ["3"]]);
  assert.deepEqual(parseCsv(serializeCsv(rows)), rows);
  assert.equal(serializeCsv([["a,b", 'x"y']]), '"a,b","x""y"\n');
});

test("workbook model: csv in, extent and values, csv back with formulas", () => {
  const wb = csvWorkbook("name,qty\napple,3\n");
  assert.equal(wb.sheets[0]!.cells.B2!.v, "3");
  assert.deepEqual(gridExtent(wb.sheets[0]!), { rows: 2, cols: 2 });
  wb.sheets[0]!.cells.C1 = { v: "6", f: "=B2*2" };
  assert.equal(workbookCsv(wb), "name,qty,=B2*2\napple,3,\n");
  const before = valueMap(wb.sheets[0]!);
  wb.sheets[0]!.cells.B2 = { v: "4" };
  wb.sheets[0]!.cells.A1 = { v: "name", f: "=X" };
  delete wb.sheets[0]!.cells.A2;
  assert.deepEqual(changedRefs(before, valueMap(wb.sheets[0]!)).sort(), ["A1", "A2", "B2"]);
});
