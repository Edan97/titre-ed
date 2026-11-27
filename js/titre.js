// Pure functions: no DOM, so tests/run.mjs can import them under node.
//
// The assay: supernatants over a Protein A (or G) chip on a Biacore, with a purified antibody as the
// standard. A report point's relative response (RU) is linear in concentration
// over the standards; each diluted supernatant is read off that line and multiplied back up.

const str = (c) => (c == null ? "" : String(c).trim());

/** A cell as a number, or null when it is blank or not a plain number. */
export function toNumber(cell) {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  const s = str(cell).replace(/\s/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  return Number(s);
}

/** Pasted or loaded text as rows of cells. Tabs (a paste from Excel) win over commas. */
export function parseTable(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const first = lines.find((l) => l.trim() !== "") ?? "";
  const delim = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ",";
  return lines.map((l) => splitLine(l, delim));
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

/**
 * The run table in a sheet: the row naming a Solution column and RU columns, and the rows under it.
 * Biacore Insight's "Plot" sheet splits each heading over two rows ("Analyte stability late_1" above
 * "Relative (RU)"); a hand-made sheet has them in one. Returns null when the sheet holds no such table.
 */
export function findRunTable(rows) {
  const isHead = (r) => r && r.some((c) => /solution/i.test(str(c))) && r.some((c) => /\(RU\)|concentration/i.test(str(c)));
  const h = rows.findIndex(isHead);
  if (h < 0) return null;
  const head = rows[h];
  const above = h > 0 ? rows[h - 1] ?? [] : [];
  const grouped = above.some((c) => str(c)) && !above.some((c) => typeof c === "number");
  const labels = Array.from(head, (c, i) => {
    const a = str(c), g = grouped ? str(above[i]) : "";
    return g && a && !a.toLowerCase().includes(g.toLowerCase()) ? `${g} ${a}` : a;
  });
  const find = (re) => labels.findIndex((l) => re.test(l));
  const col = { solution: find(/solution/i), conc: find(/concentration/i), cycle: find(/^cycle$/i), excluded: find(/^excluded$/i) };
  const responses = labels
    .map((label, i) => ({ i, name: label.replace(/\s*Relative\s*\(RU\)\s*$/i, "").replace(/\s*\(RU\)\s*$/i, "") }))
    .filter((r) => /\(RU\)/i.test(labels[r.i]));
  if (!responses.length) return null;
  const records = [];
  for (let r = h + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const solution = str(row[col.solution]);
    if (!solution) break;
    const ru = {};
    for (const p of responses) ru[p.name] = toNumber(row[p.i]);
    records.push({
      id: records.length,
      cycle: col.cycle >= 0 ? toNumber(row[col.cycle]) : null,
      solution,
      conc: col.conc >= 0 ? toNumber(row[col.conc]) : null,
      excluded: col.excluded >= 0 && str(row[col.excluded]) !== "",
      ru,
    });
  }
  if (!records.length) return null;
  const unit = /\(([^)]*)\)/.exec(labels[col.conc] ?? "")?.[1] ?? "µg/mL";
  return { records, responses: responses.map((r) => r.name), unit: unit.replace(/ml$/i, "mL").replace(/^ug/i, "µg") };
}

/** "mAb-01_1:50" is mAb-01 diluted 50-fold. Anything without a 1:n ending is taken as it stands. */
export function parseSolution(solution) {
  const m = /^(.*?)(?:[\s_-]+|^)1\s*:\s*(\d+(?:\.\d+)?)$/.exec(solution);
  if (!m) return { name: solution, dilution: 1, diluted: false };
  return { name: m[1].trim() || solution, dilution: Number(m[2]), diluted: true };
}

/** Solutions that could be the standard: no 1:n ending and at least two different concentrations above 0. Best first. */
export function standardCandidates(records) {
  const concs = new Map();
  for (const r of records) {
    if (parseSolution(r.solution).diluted || r.conc == null) continue;
    if (!concs.has(r.solution)) concs.set(r.solution, new Set());
    if (r.conc > 0) concs.get(r.solution).add(r.conc);
  }
  return [...concs].filter(([, s]) => s.size >= 2).sort((a, b) => b[1].size - a[1].size).map(([name]) => name);
}

/** The report point the lab reads titres from, if the run has it. */
export const defaultResponse = (responses) => responses.find((r) => /stability late/i.test(r)) ?? responses[responses.length - 1];

/** Least-squares line through {x, y} points, or null with fewer than two different x. */
export function fitLine(points) {
  const n = points.length;
  if (new Set(points.map((p) => p.x)).size < 2) return null;
  const mx = points.reduce((a, p) => a + p.x, 0) / n;
  const my = points.reduce((a, p) => a + p.y, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of points) { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); syy += (p.y - my) ** 2; }
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy), n };
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/**
 * Standards, the fitted line, every sample reading and one result per sample.
 *
 * opts.response  which report point to read
 * opts.standard  which solution is the standard
 * opts.fitted    {record id: true/false} overriding which standards are fitted (default: all above 0)
 * opts.used      {record id: true/false} overriding which readings go into a sample's mean
 *
 * A reading counts when its response lies between the responses of the lowest and highest fitted
 * standards. Below that the line is not trusted: the sample is reported as less than the lowest
 * standard times the dilution (0.25 µg/mL at 1:50 is "<12.5").
 */
export function analyse(records, opts) {
  const { response, standard } = opts;
  const fittedOver = opts.fitted ?? {}, usedOver = opts.used ?? {};
  const standards = [], blanks = [], raw = [];
  for (const r of records) {
    const ru = r.ru[response];
    if (ru == null) continue;
    const p = parseSolution(r.solution);
    if (r.solution === standard) {
      if (r.conc != null) standards.push({ id: r.id, cycle: r.cycle, conc: r.conc, ru, fitted: fittedOver[r.id] ?? (r.conc > 0 && !r.excluded) });
    } else if (!p.diluted && r.conc === 0) blanks.push({ id: r.id, cycle: r.cycle, solution: r.solution, ru });
    else raw.push({ id: r.id, cycle: r.cycle, name: p.name, dilution: p.dilution, ru, excluded: r.excluded });
  }
  const fitted = standards.filter((s) => s.fitted);
  const fit = fitLine(fitted.map((s) => ({ x: s.conc, y: s.ru })));
  const usable = fit && fit.slope > 0 ? fit : null;
  const positive = fitted.filter((s) => s.conc > 0);
  let range = null;
  if (usable && positive.length) {
    const lo = Math.min(...positive.map((s) => s.conc)), hi = Math.max(...positive.map((s) => s.conc));
    range = {
      loConc: lo, hiConc: hi,
      loRu: mean(positive.filter((s) => s.conc === lo).map((s) => s.ru)),
      hiRu: mean(positive.filter((s) => s.conc === hi).map((s) => s.ru)),
    };
  }
  const readings = raw.map((r) => {
    if (!range) return { ...r, conc: null, titre: null, status: "nofit", used: false };
    const conc = (r.ru - usable.intercept) / usable.slope;
    const status = r.ru < range.loRu ? "below" : r.ru > range.hiRu ? "above" : "ok";
    return { ...r, conc, titre: conc * r.dilution, status, used: usedOver[r.id] ?? (status === "ok" && !r.excluded) };
  });
  const groups = new Map();
  for (const r of readings) {
    if (!groups.has(r.name)) groups.set(r.name, []);
    groups.get(r.name).push(r);
  }
  const samples = [...groups].map(([name, rs]) => {
    const titres = rs.filter((r) => r.used).map((r) => r.titre);
    const n = titres.length;
    const m = n ? mean(titres) : null;
    const sd = n > 1 ? Math.sqrt(titres.reduce((a, t) => a + (t - m) ** 2, 0) / (n - 1)) : null;
    let limit = null;
    if (!n && range) {
      if (rs.every((r) => r.status === "below")) limit = { sign: "<", value: range.loConc * Math.min(...rs.map((r) => r.dilution)) };
      else if (rs.every((r) => r.status === "above")) limit = { sign: ">", value: range.hiConc * Math.max(...rs.map((r) => r.dilution)) };
    }
    return { name, readings: rs, n, mean: m, sd, cv: sd != null && m ? (100 * sd) / m : null, limit };
  });
  return { standards, blanks, fit, range, readings, samples };
}

/** Three significant figures, without exponent notation for ordinary lab values. */
export function fmt(x, sig = 3) {
  if (x == null || !Number.isFinite(x)) return "";
  if (x === 0) return "0";
  const digits = Math.max(0, sig - 1 - Math.floor(Math.log10(Math.abs(x))));
  return x.toFixed(Math.min(digits, 8));
}

/** A number as typed: 0.25, not 0.250. */
export const plain = (x) => (x == null ? "" : String(Number(x.toPrecision(6))));

/** A sample's reported titre: its mean, or "<12.5" when every reading fell off the curve. */
export const titreText = (s) => (s.n ? fmt(s.mean) : s.limit ? `${s.limit.sign}${fmt(s.limit.value)}` : "");

/** "y = 142.4x − 16.58" */
export function equation(fit) {
  if (!fit) return "";
  const b = fit.intercept;
  return `y = ${fmt(fit.slope, 4)}x ${b < 0 ? "−" : "+"} ${fmt(Math.abs(b), 4)}`;
}

/** The titre table as the notebook has it: one row per reading, the sample and its average on the first. */
export function tableRows(result) {
  const rows = [];
  for (const s of result.samples) {
    s.readings.forEach((r, i) => {
      rows.push({
        id: r.id,
        first: i === 0, span: s.readings.length,
        sample: s.name, dilution: `1:${r.dilution}`, ru: r.ru.toFixed(1),
        conc: r.used ? fmt(r.conc) : "", titre: r.used ? fmt(r.titre) : "",
        average: titreText(s), status: r.status, used: r.used,
        note: r.status === "below" ? "below curve" : r.status === "above" ? "above curve" : r.used ? "" : "left out",
      });
    });
  }
  return rows;
}

export function toTsv(result, unit) {
  const head = ["Sample", "Dilution", "Relative response (RU)", `Calculated titre (${unit})`, `Titre corrected for dilution (${unit})`, `Average titre (${unit})`, "Note"];
  const body = tableRows(result).map((r) => [r.first ? r.sample : "", r.dilution, r.ru, r.conc, r.titre, r.first ? r.average : "", r.note]);
  return [head, ...body].map((r) => r.join("\t")).join("\n");
}

/** Run details from the export's Properties sheet: the cell after each label. */
export function readProperties(rows) {
  const after = (label, sameRowAs) => {
    for (const row of rows) {
      if (!row) continue;
      if (sameRowAs && !row.some((c) => str(c) === sameRowAs)) continue;
      const i = row.findIndex((c) => str(c) === label);
      if (i >= 0) return str(row.slice(i + 1).find((c) => str(c)));
    }
    return "";
  };
  return {
    run: after("Name", "Chip type"),
    chip: after("Chip type"),
    instrument: after("Instrument type"),
    start: after("Start", "Chip type"),
  };
}

/** Sentences for the notebook entry, in the wording the lab's titre entries use. */
export function notebookText(result, { standard, response, unit, chip }) {
  const { fit, range, samples } = result;
  if (!fit || !range) return "";
  const surface = chip ? `the ${chip.replace(/^Protein/, "protein")} chip` : "the chip";
  const below = samples.filter((s) => s.limit?.sign === "<");
  const limits = [...new Set(below.map((s) => `<${fmt(s.limit.value)} ${unit}`))].join(" or ");
  return [
    `A standard curve was calculated using purified ${standard} (${plain(range.loConc)}–${plain(range.hiConc)} ${unit}) (Figure 1). ` +
      `The relative response of the antibody binding ${surface} (${response}, relative RU) was used for the standard curve and to calculate the titre of each sample. ` +
      `Linear fit: ${equation(fit)}, R² = ${fit.r2.toFixed(4)} (${fit.n} points).`,
    "Figure 1 - Standard curve for antibody titre assessment.",
    "Table 1 - Titre calculations for dilutions of supernatant. Readings highlighted in orange had responses outside the standard curve, where titre could not be accurately determined." +
      (below.length ? ` Samples with every reading below the curve are reported as ${limits}.` : ""),
  ].join("\n\n");
}
