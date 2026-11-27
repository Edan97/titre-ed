"""Write tests/fixtures/example_export.xlsx: a made-up run laid out like a Biacore Insight
Evaluation export (Properties and Plot 1 sheets). Needs openpyxl. Numbers are invented.

    python tools/make_example.py
"""
from pathlib import Path

import openpyxl

OUT = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "example_export.xlsx"

# (solution, concentration or None, binding late, stability late)
ROWS = [
    ("Buffer", 0, -0.6, -0.2),
    ("Standard IgG", 0, 1.2, -0.1),
    ("Standard IgG", 0.25, 33.0, 30.5),
    ("Standard IgG", 0.5, 66.1, 63.9),
    ("Standard IgG", 1, 128.4, 131.2),
    ("Standard IgG", 2, 250.3, 268.0),
    ("Standard IgG", 3, 361.9, 399.6),
    ("Standard IgG", 4, 455.0, 541.3),
    ("mAb-01_1:50", None, 300.2, 322.4),
    ("mAb-01_1:100", None, 158.8, 165.0),
    ("mAb-02_1:50", None, 92.7, 88.1),
    ("mAb-02_1:100", None, 51.0, 44.9),
    ("mAb-03_1:50", None, 60.4, 41.7),
    ("mAb-03_1:100", None, 36.9, 20.8),
    ("mAb-04_1:50", None, 12.3, 0.4),
    ("mAb-04_1:100", None, 11.8, 0.2),
    ("Fab-ctrl_1:50", None, 498.0, 560.9),
    ("Fab-ctrl_1:100", None, 262.5, 281.3),
]

wb = openpyxl.Workbook()
props = wb.active
props.title = "Properties"
props["A1"] = "Properties"
for cell, value in {
    "A15": "Chip type", "B15": "Protein A", "D15": "Name", "E15": "example_titre_check",
    "K15": "Start", "L15": "1/01/2026 9:00:00 AM",
    "D18": "Instrument type", "E18": "Biacore 1S+",
}.items():
    props[cell] = value

plot = wb.create_sheet("Plot 1")
plot["A1"] = "Plot 1"
plot.append([])
plot.append(["Data grouping", "Flow cell"])
for _ in range(4):
    plot.append([])
plot.append(["", "", "", "", "", "", "", "Analyte 1", "Analyte 1", "Analyte 1", "Analyte binding late_1", "Analyte stability late_1"])
plot.append(["Cycle", "Flow cell", "Sensorgram type", "Analysis step purpose", "Analysis step name", "Excluded", "Curve markers",
             "Solution", "Control type", "Concentration (µg/ml)", "Relative (RU)", "Relative (RU)"])
for i, (solution, conc, late_binding, late_stability) in enumerate(ROWS, start=2):
    plot.append([i, "2-1", "Reference subtracted", "Analysis", "Analysis", "", "", solution, "Not a control", conc, late_binding, late_stability])
plot.append([])
plot.append(["Curve analysis", "No"])

OUT.parent.mkdir(parents=True, exist_ok=True)
wb.save(OUT)
print(OUT)
