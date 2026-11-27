# titre-ed

Antibody titres from a Biacore titre check: fits the standard curve, reads each diluted
supernatant off it and averages the dilutions.

**Use it:** https://edan97.github.io/titre-ed/ (runs in your browser; nothing is uploaded)

## The assay

Transfection supernatants over a Protein A (or G) chip, with a purified antibody as the
standard (0.25 to 4 µg/mL) and each supernatant at two to four dilutions (1:50, 1:100, …). The
relative response at a report point, usually *Analyte stability late*, is linear in
concentration over the standards.

## The web page

1. **Load** the Excel export from Biacore Insight Evaluation as it comes (drop it on the page).
   The run table is read from its *Plot 1* sheet, run details (chip, instrument, start) from
   *Properties*. A hand-made sheet with Solution, Concentration and RU columns, or the same
   pasted as text, also works.
   - Samples are the solutions named with a dilution: `mAb-01_1:50` is mAb-01 at 1 in 50.
   - The standard is the solution without a dilution that has concentrations filled in.
   - A solution at 0 that isn't the standard (Buffer) is a blank: shown, not used.
2. **Standard curve**: least-squares line through the ticked standards, with the equation and
   R². The 0 standard is unticked to start with; tick it to fit it too. Any report point in
   the export can be chosen. *Read back* is each standard read off the line.
3. **Titres**: per reading, calculated titre = (response − intercept) ÷ slope, then × dilution;
   per sample, the mean of the readings in use.
   - A reading is in use when its response lies between the responses of the lowest and
     highest fitted standards (above 0). Outside that it is shaded and left out; the tick box
     overrides either way.
   - A sample with every reading below the curve is reported as less than the lowest standard
     × its smallest dilution (0.25 µg/mL at 1:50 is `<12.5`).
4. **For the notebook**: the figure as PNG, the table copied with its shading (pastes into
   LabArchives or Excel), averages alone, TSV, and the results sentences and captions.

## Layout

- `index.html`, `css/`, `js/app.js`: the page. No build step, no dependencies.
- `js/titre.js`: finding the run table, the fit and the titres. No DOM.
- `js/xlsx.js`: a small `.xlsx` reader (cell values, one sheet at a time).
- `tests/run.mjs`: `npm test` (node, no packages).
- `tests/fixtures/example_export.xlsx`: a made-up run in the export's layout, also the page's
  example. Rebuilt by `tools/make_example.py` (needs openpyxl).
- `examples/`: real runs and notebook pages. **Not in the repository** (`.gitignore`): it is
  public. `examples/expected.json` lists each workbook with the fit and titres worked out by
  hand; `npm test` reproduces them when the folder is there.

Pages serves `main` from the root, so a push is a release.

## Checked against

Two runs analysed by hand in Excel (October and November 2026): slope, intercept, every
average titre, and every reading left out by hand, agree. One difference by design: where the
hand sheet read *stability early* responses off the *stability late* line, the page fits the
line to the report point chosen.

## Not yet

- Culture volume and expected yield (mg) per sample.
- Blank subtraction; curves other than a straight line.
- Several runs side by side, or titres over time.
