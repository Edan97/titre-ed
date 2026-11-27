// node tests/run.mjs
// The made-up fixture is always checked. Real runs are checked too when examples/ is there (it is
// not in the repository): examples/expected.json lists each workbook with the fit and titres worked
// out by hand, and this reproduces them.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { openXlsx } from "../js/xlsx.js";
import {
  parseTable, toNumber, findRunTable, parseSolution, standardCandidates, defaultResponse,
  fitLine, analyse, fmt, titreText, equation, tableRows, toTsv, readProperties, notebookText,
} from "../js/titre.js";

const here = new URL(".", import.meta.url);
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

async function load(url, sheet = "Plot 1") {
  const file = await readFile(url);
  const book = await openXlsx(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
  return { book, table: findRunTable(await book.rows(sheet)) };
}
const run = (table, opts = {}) =>
  analyse(table.records, { response: defaultResponse(table.responses), standard: standardCandidates(table.records)[0], ...opts });
const sample = (result, name) => result.samples.find((s) => s.name === name);

// --- small pieces
assert.deepEqual(parseSolution("mAb-01_1:50"), { name: "mAb-01", dilution: 50, diluted: true });
assert.deepEqual(parseSolution("Fab_7_LALA_1:100"), { name: "Fab_7_LALA", dilution: 100, diluted: true });
assert.deepEqual(parseSolution("scFv-3 1:400"), { name: "scFv-3", dilution: 400, diluted: true });
assert.equal(parseSolution("Standard IgG").diluted, false);
assert.equal(toNumber(" 1.2e3 "), 1200);
assert.equal(toNumber("n/a"), null);
assert.equal(fmt(12.345), "12.3");
assert.equal(fmt(0.01234), "0.0123");
const line = fitLine([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }]);
near(line.slope, 2, 1e-12); near(line.intercept, 1, 1e-12); near(line.r2, 1, 1e-12);
assert.equal(fitLine([{ x: 1, y: 1 }, { x: 1, y: 2 }]), null);

// --- the made-up export
{
  const { book, table } = await load(new URL("fixtures/example_export.xlsx", here));
  assert.deepEqual(book.names, ["Properties", "Plot 1"]);
  assert.deepEqual(table.responses, ["Analyte binding late_1", "Analyte stability late_1"]);
  assert.equal(table.unit, "µg/mL");
  assert.equal(table.records.length, 18);
  assert.deepEqual(standardCandidates(table.records), ["Standard IgG"]);
  const props = readProperties(await book.rows("Properties"));
  assert.deepEqual(props, { run: "example_titre_check", chip: "Protein A", instrument: "Biacore 1S+", start: "1/01/2026 9:00:00 AM" });

  const result = run(table);
  assert.equal(result.standards.length, 7);
  assert.equal(result.standards.filter((s) => s.fitted).length, 6); // the 0 standard is left out
  assert.equal(result.blanks.length, 1);
  assert.deepEqual(result.range, { loConc: 0.25, hiConc: 4, loRu: 30.5, hiRu: 541.3 });
  const expected = fitLine([[0.25, 30.5], [0.5, 63.9], [1, 131.2], [2, 268.0], [3, 399.6], [4, 541.3]].map(([x, y]) => ({ x, y })));
  near(result.fit.slope, expected.slope, 1e-9);

  const m1 = sample(result, "mAb-01");
  assert.equal(m1.n, 2);
  near(m1.mean, ((322.4 - expected.intercept) / expected.slope * 50 + (165.0 - expected.intercept) / expected.slope * 100) / 2, 1e-9);
  const m3 = sample(result, "mAb-03"); // 1:100 is under the lowest standard's response: only 1:50 counts
  assert.equal(m3.n, 1);
  assert.deepEqual(m3.readings.map((r) => r.status), ["ok", "below"]);
  assert.equal(titreText(sample(result, "mAb-04")), "<12.5"); // nothing there: below 0.25 x 50
  const ctrl = sample(result, "Fab-ctrl"); // 1:50 is over the top standard
  assert.deepEqual(ctrl.readings.map((r) => r.status), ["above", "ok"]);

  // Overrides: fit the 0 standard too, and count a reading the range rule left out.
  const zero = result.standards.find((s) => s.conc === 0).id;
  assert.equal(run(table, { fitted: { [zero]: true } }).fit.n, 7);
  assert.equal(sample(run(table, { used: { [m3.readings[1].id]: true } }), "mAb-03").n, 2);

  const rows = tableRows(result);
  assert.equal(rows.length, 10);
  assert.equal(rows.find((r) => r.sample === "mAb-03" && r.dilution === "1:100").titre, "");
  assert.equal(toTsv(result, table.unit).split("\n").length, 11);
  assert.match(equation(result.fit), /^y = [\d.]+x [+−] [\d.]+$/);
  assert.match(notebookText(result, { standard: "Standard IgG", response: "Analyte stability late_1", unit: table.unit, chip: "Protein A" }), /0\.25–4 µg\/mL.*protein A chip/s);
}

// --- pasted text gives the same table as the workbook
{
  const text = "Solution\tConcentration (ug/ml)\tStability late (RU)\nStd\t0.5\t50\nStd\t1\t100\nStd\t2\t200\nX_1:10\t\t150\n";
  const table = findRunTable(parseTable(text));
  assert.deepEqual(table.responses, ["Stability late"]);
  const result = run(table);
  near(sample(result, "X").mean, 15, 1e-9);
}

// --- real runs, against the hand analyses listed in examples/expected.json
const expectedUrl = new URL("../examples/expected.json", here);
if (existsSync(expectedUrl)) {
  for (const run_ of JSON.parse(await readFile(expectedUrl, "utf8"))) {
    const { table } = await load(new URL(run_.file, expectedUrl), run_.sheet ?? "Plot 1");
    const response = run_.response ?? defaultResponse(table.responses);
    const standard = standardCandidates(table.records)[0];
    const fitted = {};
    if (run_.fitZero) for (const r of table.records) if (r.solution === standard && r.conc === 0) fitted[r.id] = true;
    const result = analyse(table.records, { response, standard, fitted });
    const tol = run_.tolerance ?? 0.15;
    if (run_.slope != null) near(result.fit.slope, run_.slope, 0.05);
    if (run_.intercept != null) near(result.fit.intercept, run_.intercept, 0.1);
    for (const [name, want] of Object.entries(run_.titres ?? {})) {
      const s = sample(result, name);
      assert.ok(s, `${run_.file}: no sample ${name}`);
      if (typeof want === "string") assert.equal(titreText(s), want, `${run_.file}: ${name}`);
      else near(s.mean, want, tol);
    }
    for (const [name, n] of Object.entries(run_.used ?? {})) assert.equal(sample(result, name).n, n, `${run_.file}: ${name} readings used`);
    console.log(`ok: ${run_.file} (${response}) matches the hand analysis`);
  }
}

console.log("ok");
