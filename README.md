# titre-ed

Expression titres from a spreadsheet: mean titre per construct, spread between replicates,
and expected yield. Early sketch, waiting on real data.

**Use it:** https://edan97.github.io/titre-ed/ (runs in your browser; nothing is uploaded)

## The web page

1. **Load**: paste cells from Excel, or load a CSV/TSV. First row is the header.
2. **Columns**: sample, measured titre, dilution factor (optional), culture volume in mL
   (optional). Guessed from the header, changeable.
3. **Titres**: per sample, n, mean titre (mg/L; µg/mL is the same number), SD (n − 1), CV,
   volume and yield (mg), with a bar chart. Copy the table or download it as TSV.

Titre = measured value × dilution factor. Yield = mean titre × culture volume. Rows with no
name or no plain number (`<LOD`, blanks) are left out and counted. Replicate rows of one
sample that give different volumes are taken as separate cultures and the volumes added.

## Layout

- `index.html`, `css/`, `js/app.js`: the page. No build step, no dependencies.
- `js/titre.js`: parsing and arithmetic, no DOM.
- `tests/run.mjs`: `npm test` (node, no packages).
- `examples/`: real spreadsheets go here once they exist. Check before committing: the repo is public.

Pages serves `main` from the root, so a push is a release.

## To decide with real data

- **Input**: read `.xlsx` directly (needs a vendored reader), and whatever layout the lab's
  sheet really has (one row per reading, or a plate/grid).
- **Where the titre comes from**: already a concentration, or a raw signal (Octet binding
  rate, HPLC Protein A peak area, A280) that needs a standard curve fitted on the page.
- **Standard curve**: linear or 4PL, range flags for readings outside the standards.
- **Grouping**: by construct only, or construct × transfection date × host/condition; time
  courses (titre by day).
- **Blanks and limits**: mock subtraction; how to report below-LOD readings.
- **Output**: what the notebook entry needs (table shape, figure, method text).
