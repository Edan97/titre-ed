import { openXlsx } from "./xlsx.js";
import {
  parseTable, findRunTable, standardCandidates, defaultResponse, analyse, fmt, titreText,
  equation, tableRows, toTsv, readProperties, notebookText, plain,
} from "./titre.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const state = { file: "", sheets: [], sheet: 0, props: {}, response: "", standard: "", fitted: {}, used: {} };
let result = null;
const table = () => state.sheets[state.sheet].table;

// ---------- loading

function fail(message) {
  $("error").textContent = message;
  $("error").hidden = !message;
  if (message) for (const id of ["curve-section", "titre-section", "notebook-section"]) $(id).hidden = true;
}

async function loadWorkbook(buf, name) {
  const book = await openXlsx(buf);
  const skip = /^(Properties|Report point table|Sensorgram)/i;
  const order = [...book.names.filter((n) => /^Plot/i.test(n)), ...book.names.filter((n) => !/^Plot/i.test(n) && !skip.test(n))];
  const sheets = [];
  for (const sheet of order) {
    const found = findRunTable(await book.rows(sheet));
    if (found) sheets.push({ name: sheet, table: found });
  }
  const props = book.names.includes("Properties") ? readProperties(await book.rows("Properties")) : {};
  start(sheets, props, name);
}

function start(sheets, props, name) {
  if (!sheets.length) return fail("No run table found: it needs a Solution column and at least one response column in RU.");
  fail("");
  Object.assign(state, { file: name, sheets, props, sheet: 0 });
  $("sheet").replaceChildren(...sheets.map((s, i) => new Option(s.name, i)));
  $("sheet-wrap").hidden = sheets.length < 2;
  const bits = [props.run || name, props.chip && `${props.chip} chip`, props.instrument, props.start && `started ${props.start}`];
  $("runinfo").textContent = bits.filter(Boolean).join(" · ");
  pickSheet(0);
}

function pickSheet(i) {
  state.sheet = i;
  const t = table();
  const candidates = standardCandidates(t.records);
  state.response = defaultResponse(t.responses);
  state.standard = candidates[0] ?? "";
  state.fitted = {};
  state.used = {};
  $("response").replaceChildren(...t.responses.map((r) => new Option(r, r)));
  $("response").value = state.response;
  $("standard").replaceChildren(...candidates.map((c) => new Option(c, c)));
  if (!candidates.length) return fail("No standard found in this table: it needs a solution with at least two concentrations filled in.");
  fail("");
  render();
}

async function loadFile(file) {
  try {
    if (/\.xlsx$/i.test(file.name)) await loadWorkbook(await file.arrayBuffer(), file.name);
    else loadText(await file.text(), file.name);
  } catch (e) {
    fail(`Could not read ${file.name}: ${e.message}`);
  }
}

function loadText(text, name = "pasted table") {
  const found = findRunTable(parseTable(text));
  start(found ? [{ name, table: found }] : [], {}, name);
}

// ---------- drawing

function render() {
  const t = table();
  result = analyse(t.records, state);
  for (const id of ["curve-section", "titre-section", "notebook-section"]) $(id).hidden = false;
  renderStandards(t);
  $("curve").innerHTML = curveSvg(t);
  renderTitres(t);
  renderBars(t);
  $("notebook").value = notebookText(result, { standard: state.standard, response: state.response, unit: t.unit, chip: state.props.chip });
}

function checkbox(checked, onChange, label) {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  box.setAttribute("aria-label", label);
  box.addEventListener("change", () => onChange(box.checked));
  return box;
}

function cell(content, cls) {
  const td = document.createElement("td");
  if (cls) td.className = cls;
  td.append(content);
  return td;
}

function renderStandards(t) {
  const { fit, standards, blanks } = result;
  $("std-conc-head").textContent = `Conc. (${t.unit})`;
  $("standards").tBodies[0].replaceChildren(...standards.map((s) => {
    const tr = document.createElement("tr");
    if (!s.fitted) tr.className = "off";
    const back = fit ? (s.ru - fit.intercept) / fit.slope : null;
    tr.append(
      cell(checkbox(s.fitted, (on) => { state.fitted[s.id] = on; render(); }, `Fit the ${s.conc} ${t.unit} standard`)),
      cell(plain(s.conc), "num"), cell(s.ru.toFixed(1), "num"), cell(fmt(back), "num"));
    return tr;
  }));
  const blankNote = blanks.length ? ` Blanks (${[...new Set(blanks.map((b) => b.solution))].join(", ")}): ${blanks.map((b) => b.ru.toFixed(1)).join(", ")} RU.` : "";
  $("fitnote").textContent = fit
    ? `${equation(fit)}, R² = ${fit.r2.toFixed(4)}, ${fit.n} points. The 0 standard is fitted only when ticked.${blankNote}`
    : "Tick at least two standards of different concentration to fit the line.";
}

function ticks(min, max, n = 6) {
  const span = max - min || 1;
  const mag = 10 ** Math.floor(Math.log10(span / n));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n);
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

// Fixed colours on white, so the downloaded figure is the one on the page.
const INK = "#1f2328", GREY = "#8a9099", BLUE = "#2f6f8f", FONT = "Helvetica, Arial, sans-serif";

function curveSvg(t) {
  const { fit, standards, readings, range } = result;
  const W = 640, H = 420, L = 74, R = 18, T = 18, B = 52;
  const xMax = Math.max(...standards.map((s) => s.conc), 1e-9) * 1.06;
  const ys = standards.map((s) => s.ru).concat(fit ? [fit.intercept, fit.intercept + fit.slope * xMax] : []);
  const yMin = Math.min(0, ...ys), yMax = Math.max(...ys, 1e-9) * 1.06;
  const x = (v) => L + ((W - L - R) * v) / xMax;
  const y = (v) => H - B - ((H - T - B) * (v - yMin)) / (yMax - yMin);
  const txt = (px, py, s, extra = "") => `<text x="${px.toFixed(1)}" y="${py.toFixed(1)}" font-family="${FONT}" font-size="13" fill="${INK}" ${extra}>${esc(s)}</text>`;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`, `<rect width="${W}" height="${H}" fill="#fff"/>`];
  for (const v of ticks(0, xMax / 1.06)) {
    out.push(`<line x1="${x(v)}" x2="${x(v)}" y1="${H - B}" y2="${H - B + 5}" stroke="${INK}"/>`, txt(x(v), H - B + 20, String(v), 'text-anchor="middle"'));
  }
  for (const v of ticks(yMin, yMax)) {
    out.push(`<line x1="${L - 5}" x2="${L}" y1="${y(v)}" y2="${y(v)}" stroke="${INK}"/>`, txt(L - 9, y(v) + 4, String(v), 'text-anchor="end"'));
  }
  out.push(`<path d="M${L} ${T}V${H - B}H${W - R}" fill="none" stroke="${INK}"/>`);
  out.push(txt((L + W - R) / 2, H - 12, `${state.standard} (${t.unit})`, 'text-anchor="middle"'));
  out.push(txt(18, (T + H - B) / 2, `${state.response}, relative response (RU)`, `text-anchor="middle" transform="rotate(-90 18 ${(T + H - B) / 2})"`));
  if (fit) {
    out.push(`<line x1="${x(0)}" y1="${y(fit.intercept)}" x2="${x(xMax)}" y2="${y(fit.intercept + fit.slope * xMax)}" stroke="${BLUE}" stroke-width="1.5" stroke-dasharray="5 4"/>`);
    out.push(txt(L + 14, T + 18, equation(fit)), txt(L + 14, T + 36, `R² = ${fit.r2.toFixed(4)}`));
  }
  if (range) {
    for (const r of readings) {
      if (r.conc < 0 || r.conc > xMax || r.ru < yMin || r.ru > yMax) continue;
      out.push(`<circle cx="${x(r.conc).toFixed(1)}" cy="${y(r.ru).toFixed(1)}" r="3.5" fill="none" stroke="${r.status === "ok" ? GREY : "#d9822b"}"/>`);
    }
  }
  for (const s of standards) {
    out.push(`<circle cx="${x(s.conc).toFixed(1)}" cy="${y(s.ru).toFixed(1)}" r="5" fill="${s.fitted ? BLUE : "#fff"}" stroke="${BLUE}" stroke-width="1.5"/>`);
  }
  const lx = W - R - 150, ly = H - B - 44;
  out.push(`<circle cx="${lx}" cy="${ly}" r="5" fill="${BLUE}"/>`, txt(lx + 12, ly + 4, "standard"));
  if (readings.length) out.push(`<circle cx="${lx}" cy="${ly + 20}" r="3.5" fill="none" stroke="${GREY}"/>`, txt(lx + 12, ly + 24, "sample reading"));
  out.push("</svg>");
  return out.join("");
}

function renderTitres(t) {
  $("conc-head").textContent = `Calculated titre (${t.unit})`;
  $("titre-head").textContent = `Corrected for dilution (${t.unit})`;
  $("avg-head").textContent = `Average titre (${t.unit})`;
  $("titres").tBodies[0].replaceChildren(...tableRows(result).map((r) => {
    const tr = document.createElement("tr");
    tr.className = [r.status !== "ok" ? "out" : "", r.used ? "" : "off", r.first ? "first" : ""].join(" ").trim();
    tr.append(cell(checkbox(r.used, (on) => { state.used[r.id] = on; render(); }, `Use ${r.sample} ${r.dilution}`)));
    if (r.first) { const td = cell(r.sample, "name"); td.rowSpan = r.span; tr.append(td); }
    tr.append(cell(r.dilution), cell(r.ru, "num"), cell(r.conc, "num"), cell(r.titre, "num"));
    if (r.first) { const td = cell(r.average, "num avg"); td.rowSpan = r.span; tr.append(td); }
    tr.append(cell(r.note, "flag"));
    return tr;
  }));
  const { samples, range } = result;
  const under = samples.filter((s) => s.limit?.sign === "<").length;
  $("titrenote").textContent = range
    ? `${samples.length} samples, ${result.readings.length} readings. Usable responses: ${range.loRu.toFixed(1)} to ${range.hiRu.toFixed(1)} RU ` +
      `(the ${plain(range.loConc)} and ${plain(range.hiConc)} ${t.unit} standards).` + (under ? ` ${under} below the curve at every dilution.` : "")
    : "No fitted line yet.";
}

function renderBars(t) {
  const svg = $("bars");
  const NS = "http://www.w3.org/2000/svg";
  const { samples } = result;
  const rowH = 24, width = 640, right = 70;
  const left = Math.min(260, 24 + 7.2 * Math.max(...samples.map((s) => s.name.length), 4));
  const max = Math.max(...samples.map((s) => (s.mean ?? 0) + (s.sd ?? 0)), 1e-9);
  const x = (v) => left + ((width - left - right) * Math.max(0, v)) / max;
  svg.setAttribute("viewBox", `0 0 ${width} ${samples.length * rowH + 8}`);
  const el = (name, attrs, text) => {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  };
  svg.replaceChildren(...samples.flatMap((s, i) => {
    const top = i * rowH + 6, mid = top + 8;
    const parts = [el("text", { x: left - 8, y: mid + 4, "text-anchor": "end", class: "lab" }, s.name)];
    if (s.n) {
      parts.push(el("rect", { x: left, y: top, width: Math.max(1, x(s.mean) - left), height: 16, rx: 2, class: "bar" }));
      if (s.sd != null) parts.push(el("line", { x1: x(s.mean - s.sd), x2: x(s.mean + s.sd), y1: mid, y2: mid, class: "err" }));
    }
    parts.push(el("text", { x: (s.n ? x(s.mean + (s.sd ?? 0)) : left) + 6, y: mid + 4, class: "val" }, titreText(s) || "–"));
    return parts;
  }));
  svg.setAttribute("aria-label", `Average titre per sample (${t.unit})`);
}

// ---------- taking it away

function tableHtml(t) {
  const b = 'style="border:1px solid #999;padding:3px 8px"';
  const out = '<td ' + 'style="border:1px solid #999;padding:3px 8px;background:#fbd9a5"';
  const head = ["Sample", "Dilution", "Relative response (RU)", `Calculated titre (${t.unit})`, `Titre corrected for dilution (${t.unit})`, `Average titre (${t.unit})`];
  const rows = tableRows(result).map((r) => {
    const td = r.status === "ok" ? `<td ${b}` : out;
    return "<tr>" + (r.first ? `<td ${b} rowspan="${r.span}">${esc(r.sample)}</td>` : "") +
      `${td}>${r.dilution}</td>${td}>${r.ru}</td>${td}>${r.conc}</td>${td}>${r.titre}</td>` +
      (r.first ? `<td ${b} rowspan="${r.span}">${esc(r.average)}</td>` : "") + "</tr>";
  });
  return `<table style="border-collapse:collapse"><tr>${head.map((h) => `<th ${b}>${esc(h)}</th>`).join("")}</tr>${rows.join("")}</table>`;
}

async function copy(button, text, html) {
  try {
    if (html && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([text], { type: "text/plain" }),
      })]);
    } else await navigator.clipboard.writeText(text);
    flash(button, "Copied");
  } catch {
    flash(button, "Copy blocked");
  }
}

function flash(button, message) {
  const was = button.dataset.label ?? (button.dataset.label = button.textContent);
  button.textContent = message;
  setTimeout(() => (button.textContent = was), 1200);
}

function save(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const stem = () => (state.props.run || state.file || "titres").replace(/\.[a-z]+$/i, "").replace(/[^\w.-]+/g, "_");

function curvePng() {
  const svg = curveSvg(table());
  const img = new Image();
  img.onload = () => {
    const scale = 3, canvas = document.createElement("canvas");
    canvas.width = img.width * scale;
    canvas.height = img.height * scale;
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => save(blob, `${stem()}_standard_curve.png`), "image/png");
  };
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

// ---------- wiring

$("file").addEventListener("change", (e) => e.target.files[0] && loadFile(e.target.files[0]));
$("paste").addEventListener("input", () => $("paste").value.trim() && loadText($("paste").value));
$("example").addEventListener("click", async () => {
  try {
    const res = await fetch("tests/fixtures/example_export.xlsx");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await loadWorkbook(await res.arrayBuffer(), "example_export.xlsx");
  } catch (e) {
    fail(`Could not load the example: ${e.message}`);
  }
});
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f) loadFile(f);
});
$("sheet").addEventListener("change", () => pickSheet(Number($("sheet").value)));
$("standard").addEventListener("change", () => { state.standard = $("standard").value; state.fitted = {}; state.used = {}; render(); });
$("response").addEventListener("change", () => { state.response = $("response").value; state.used = {}; render(); });
$("curve-png").addEventListener("click", curvePng);
$("copy-table").addEventListener("click", (e) => copy(e.target, toTsv(result, table().unit), tableHtml(table())));
$("copy-averages").addEventListener("click", (e) =>
  copy(e.target, [`Sample\tTitre (${table().unit})`, ...result.samples.map((s) => `${s.name}\t${titreText(s)}`)].join("\n")));
$("download").addEventListener("click", () => save(new Blob([toTsv(result, table().unit)], { type: "text/tab-separated-values" }), `${stem()}_titres.tsv`));
$("copy-notebook").addEventListener("click", (e) => copy(e.target, $("notebook").value));
