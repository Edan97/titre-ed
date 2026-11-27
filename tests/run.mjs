// node tests/run.mjs
import assert from "node:assert/strict";
import { parseTable, toNumber, guessColumns, summarise, fmt } from "../js/titre.js";

const t = parseTable("Construct\tTitre (mg/L)\tDilution\tVolume (mL)\r\nA\t40\t10\t30\nA\t44\t10\t30\nB\t<LOD\t1\t30\nB\t5\t1\t30\n\n");
assert.deepEqual(t.header, ["Construct", "Titre (mg/L)", "Dilution", "Volume (mL)"]);
assert.equal(t.rows.length, 4);

const cols = guessColumns(t.header);
assert.deepEqual(cols, { volume: 3, dilution: 2, sample: 0, value: 1 });

const { results, skipped } = summarise(t.rows, cols);
assert.equal(skipped, 1);
const [a, b] = results;
assert.equal(a.mean, 420);
assert.ok(Math.abs(a.sd - Math.sqrt(800)) < 1e-9);
assert.ok(Math.abs(a.yield - 12.6) < 1e-9); // 420 mg/L x 30 mL
assert.equal(b.n, 1);
assert.equal(b.sd, null);

// Quoted commas, and no optional columns.
const c = parseTable('name,conc\n"mAb, lot 2",1.5\n');
assert.deepEqual(c.rows[0], ["mAb, lot 2", "1.5"]);
const r = summarise(c.rows, { sample: 0, value: 1, dilution: -1, volume: -1 }).results[0];
assert.equal(r.mean, 1.5);
assert.equal(r.yield, null);

assert.equal(toNumber(" 1.2e3 "), 1200);
assert.equal(toNumber("n/a"), null);
assert.equal(toNumber(""), null);
assert.equal(fmt(420), "420");
assert.equal(fmt(12.345), "12.3");
assert.equal(fmt(0.01234), "0.0123");

console.log("ok");
