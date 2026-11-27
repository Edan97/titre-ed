// A small .xlsx reader: cell values only, one sheet at a time. No DOM, so it runs under node too.
// An .xlsx is a zip of XML files; the browser's own DecompressionStream does the inflating.

const u16 = (v, o) => v.getUint16(o, true);
const u32 = (v, o) => v.getUint32(o, true);

function zipEntries(buf) {
  const v = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && u32(v, end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Not an .xlsx file (no zip directory found).");
  const count = u16(v, end + 10);
  let p = u32(v, end + 16);
  const entries = new Map();
  const utf8 = new TextDecoder();
  for (let i = 0; i < count && u32(v, p) === 0x02014b50; i++) {
    const nameLen = u16(v, p + 28);
    const name = utf8.decode(new Uint8Array(buf, p + 46, nameLen));
    entries.set(name, { method: u16(v, p + 10), size: u32(v, p + 20), local: u32(v, p + 42) });
    p += 46 + nameLen + u16(v, p + 30) + u16(v, p + 32);
  }
  return entries;
}

async function readEntry(buf, entry) {
  const v = new DataView(buf);
  const start = entry.local + 30 + u16(v, entry.local + 26) + u16(v, entry.local + 28);
  const bytes = new Uint8Array(buf, start, entry.size);
  if (entry.method === 0) return new TextDecoder().decode(bytes);
  if (entry.method !== 8) throw new Error("Unsupported zip compression in this .xlsx.");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m);

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = unescapeXml(m[2]);
  return out;
}

/** The text of every <t> inside a string item, joined (rich text comes in several runs). */
const textOf = (xml) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join("");

function colIndex(ref) {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

function sheetRows(xml, shared) {
  const rows = [];
  for (const rowM of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attrs(rowM[1]).r) || rows.length + 1;
    const row = [];
    let next = 0;
    for (const m of (rowM[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = attrs(m[1]);
      const col = a.r ? colIndex(a.r) : next;
      next = col + 1;
      const body = m[2] ?? "";
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = null;
      if (a.t === "inlineStr") value = textOf(body);
      else if (raw == null) value = null;
      else if (a.t === "s") value = shared[Number(raw)] ?? "";
      else if (a.t === "str") value = unescapeXml(raw);
      else if (a.t === "b") value = raw === "1";
      else if (a.t === "e") value = null;
      else value = Number(raw);
      if (value !== null && value !== "") row[col] = value;
    }
    rows[r - 1] = row;
  }
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  return rows;
}

/** Open a workbook: its sheet names, and rows(name) to read one sheet as an array of rows of cells. */
export async function openXlsx(buf) {
  const entries = zipEntries(buf);
  // Biacore's exporter prefixes every tag (<x:row>, <x:c>); Excel doesn't. Drop the prefixes.
  const read = async (path) =>
    entries.has(path) ? (await readEntry(buf, entries.get(path))).replace(/<(\/?)[A-Za-z_][\w.-]*:/g, "<$1") : null;
  const workbook = await read("xl/workbook.xml");
  if (!workbook) throw new Error("Not an .xlsx workbook.");
  const rels = (await read("xl/_rels/workbook.xml.rels")) ?? "";
  const target = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const a = attrs(m[0]);
    target[a.Id] = a.Target.startsWith("/") ? a.Target.slice(1) : "xl/" + a.Target;
  }
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const a = attrs(m[0]);
    return { name: a.name, path: target[a["r:id"]] };
  });
  let shared = null;
  return {
    names: sheets.map((s) => s.name),
    async rows(name) {
      const sheet = sheets.find((s) => s.name === name);
      if (!sheet) return [];
      if (!shared) {
        const xml = (await read("xl/sharedStrings.xml")) ?? "";
        shared = [...xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => textOf(m[1] ?? ""));
      }
      return sheetRows((await read(sheet.path)) ?? "", shared);
    },
  };
}
