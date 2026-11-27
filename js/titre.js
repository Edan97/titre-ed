// Pure functions: no DOM, so tests/run.mjs can import them under node.

/** Split pasted or loaded text into rows of cells. Tabs (a paste from Excel) win over commas. */
export function parseTable(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim() !== "");
  if (!lines.length) return { header: [], rows: [] };
  const delim = lines[0].includes("\t") ? "\t" : lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const cells = lines.map((l) => splitLine(l, delim));
  const header = cells[0].map((h, i) => h.trim() || `column ${i + 1}`);
  return { header, rows: cells.slice(1) };
}

function splitLine(line, delim) {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"' && cur === "") quoted = true;
    else if (c === delim) { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/** A cell as a number, or null when it is blank or not a plain number ("<LOD", "n/a"). */
export function toNumber(cell) {
  if (cell == null) return null;
  const s = String(cell).trim().replace(/\s/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  return Number(s);
}

const GUESSES = {
  sample: /construct|sample|name|clone|variant|protein|\bid\b/i,
  value: /titre|titer|conc|mg\s*\/\s*l|[µu]g\s*\/\s*ml|yield/i,
  dilution: /dilution|\bdf\b|fold/i,
  volume: /vol/i,
};

/** Which column is which, guessed from the header. -1 where nothing matches. */
export function guessColumns(header) {
  const picked = {};
  const used = new Set();
  for (const role of ["volume", "dilution", "sample", "value"]) {
    const i = header.findIndex((h, j) => !used.has(j) && GUESSES[role].test(h));
    picked[role] = i;
    if (i >= 0) used.add(i);
  }
  return picked;
}

/**
 * One result per sample name, in first-seen order.
 * titre = measured value x dilution factor (mg/L; µg/mL is the same number).
 * yield (mg) = mean titre x culture volume (mL) / 1000.
 */
export function summarise(rows, cols) {
  const groups = new Map();
  let skipped = 0;
  for (const row of rows) {
    const name = (row[cols.sample] ?? "").trim();
    const value = toNumber(row[cols.value]);
    if (!name || value == null) { skipped++; continue; }
    const dilution = cols.dilution >= 0 ? toNumber(row[cols.dilution]) ?? 1 : 1;
    const volume = cols.volume >= 0 ? toNumber(row[cols.volume]) : null;
    if (!groups.has(name)) groups.set(name, { name, titres: [], volumes: [] });
    const g = groups.get(name);
    g.titres.push(value * dilution);
    if (volume != null) g.volumes.push(volume);
  }
  const results = [...groups.values()].map((g) => {
    const n = g.titres.length;
    const mean = g.titres.reduce((a, b) => a + b, 0) / n;
    const sd = n > 1 ? Math.sqrt(g.titres.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : null;
    // Replicate rows of one culture repeat its volume; different volumes mean separate cultures, so add them.
    const distinct = [...new Set(g.volumes)];
    const volume = distinct.length ? distinct.reduce((a, b) => a + b, 0) : null;
    return {
      name: g.name, n, mean, sd,
      cv: sd != null && mean !== 0 ? (100 * sd) / mean : null,
      volume,
      yield: volume != null ? (mean * volume) / 1000 : null,
    };
  });
  return { results, skipped };
}

/** Three significant figures, without exponent notation for ordinary lab values. */
export function fmt(x) {
  if (x == null || !isFinite(x)) return "";
  if (x === 0) return "0";
  const digits = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(x))));
  return x.toFixed(Math.min(digits, 6));
}

export function toTsv(results) {
  const head = ["Sample", "n", "Titre (mg/L)", "SD", "CV (%)", "Volume (mL)", "Yield (mg)"];
  const body = results.map((r) => [r.name, r.n, fmt(r.mean), fmt(r.sd), fmt(r.cv), fmt(r.volume), fmt(r.yield)]);
  return [head, ...body].map((r) => r.join("\t")).join("\n");
}
