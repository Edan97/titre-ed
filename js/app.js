import { parseTable, guessColumns, summarise, fmt, toTsv } from "./titre.js";

const $ = (id) => document.getElementById(id);
const ROLES = [
  ["sample", "Sample / construct", true],
  ["value", "Measured titre", true],
  ["dilution", "Dilution factor", false],
  ["volume", "Culture volume (mL)", false],
];
let table = { header: [], rows: [] };
let last = [];

const EXAMPLE = `Construct\tTitre (mg/L)\tDilution\tVolume (mL)
mAb-01\t41.2\t10\t30
mAb-01\t39.8\t10\t30
mAb-01\t43.1\t10\t30
mAb-02\t12.4\t10\t30
mAb-02\t13.0\t10\t30
Fab-07\t88.5\t2\t100
Fab-07\t91.0\t2\t100
Fab-07\t<LOD\t2\t100
scFv-03\t6.1\t1\t30`;

function load(text) {
  table = parseTable(text);
  $("columns").hidden = $("results").hidden = !table.rows.length;
  if (!table.rows.length) return;
  const guess = guessColumns(table.header);
  $("roles").replaceChildren(...ROLES.map(([role, label, required]) => {
    const wrap = document.createElement("label");
    wrap.textContent = label;
    const sel = document.createElement("select");
    sel.id = `col-${role}`;
    if (!required) sel.add(new Option("(none)", -1));
    table.header.forEach((h, i) => sel.add(new Option(h, i)));
    sel.value = guess[role] >= 0 ? guess[role] : required ? 0 : -1;
    sel.addEventListener("change", render);
    wrap.append(sel);
    return wrap;
  }));
  render();
}

function render() {
  const cols = Object.fromEntries(ROLES.map(([role]) => [role, Number($(`col-${role}`).value)]));
  const { results, skipped } = summarise(table.rows, cols);
  last = results;
  $("note").textContent =
    `${table.rows.length} rows, ${results.length} samples` +
    (skipped ? `; ${skipped} row${skipped > 1 ? "s" : ""} left out (no name or no number)` : "");
  const body = $("table").tBodies[0];
  body.replaceChildren(...results.map((r) => {
    const tr = document.createElement("tr");
    [r.name, r.n, fmt(r.mean), fmt(r.sd), fmt(r.cv), fmt(r.volume), fmt(r.yield)].forEach((v, i) => {
      const td = document.createElement("td");
      td.textContent = v;
      if (i) td.className = "num";
      tr.append(td);
    });
    return tr;
  }));
  drawChart(results);
}

function drawChart(results) {
  const svg = $("chart");
  const NS = "http://www.w3.org/2000/svg";
  const rowH = 26, left = 130, right = 60, width = 640;
  const max = Math.max(...results.map((r) => r.mean + (r.sd ?? 0)), 1e-9);
  const x = (v) => left + ((width - left - right) * v) / max;
  svg.setAttribute("viewBox", `0 0 ${width} ${results.length * rowH + 8}`);
  const el = (name, attrs, text) => {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  };
  svg.replaceChildren(...results.flatMap((r, i) => {
    const y = i * rowH + 6;
    const mid = y + 8;
    const parts = [
      el("text", { x: left - 8, y: mid + 4, "text-anchor": "end", class: "lab" }, r.name),
      el("rect", { x: left, y, width: Math.max(1, x(r.mean) - left), height: 16, rx: 2, class: "bar" }),
    ];
    if (r.sd != null) {
      parts.push(el("line", { x1: x(Math.max(0, r.mean - r.sd)), x2: x(r.mean + r.sd), y1: mid, y2: mid, class: "err" }));
    }
    parts.push(el("text", { x: x(r.mean + (r.sd ?? 0)) + 6, y: mid + 4, class: "val" }, fmt(r.mean)));
    return parts;
  }));
}

$("file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (f) { $("paste").value = await f.text(); load($("paste").value); }
});
$("paste").addEventListener("input", () => load($("paste").value));
$("example").addEventListener("click", () => { $("paste").value = EXAMPLE; load(EXAMPLE); });
$("copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(toTsv(last));
  $("copy").textContent = "Copied";
  setTimeout(() => ($("copy").textContent = "Copy table"), 1200);
});
$("download").addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([toTsv(last)], { type: "text/tab-separated-values" }));
  a.download = "titres.tsv";
  a.click();
  URL.revokeObjectURL(a.href);
});
