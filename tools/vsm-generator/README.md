# VSM Generator

Fill in an Excel sheet, run one command, and get a finished **Value Stream Map** as a
normal, editable **draw.io** file. Every map is drawn in the same standard template:
factories, office/information flow, process boxes with data rows, inventory triangles,
striped push arrows, kaizen bursts, the timeline ladder, and the VA/NVA/lead-time summary.
It also writes the **improvement report** workbook (before / after / savings).

![Example output](examples/PEPL_220V_DC_Motor_preview.png)

## Quick start

1. Install Python 3.9 or newer, then install the one library it needs:
   ```bash
   pip install openpyxl
   ```
2. Make a blank input workbook (or copy `VSM_Input_Template.xlsx`):
   ```bash
   python vsm.py template My_VSM.xlsx
   ```
3. Fill in the sheets: **Settings**, **Processes**, **InfoFlow** and, if you have them, **Actions**.
   Every column header has a comment that explains it, and the **Help** sheet covers the rest.
4. Build the map:
   ```bash
   python vsm.py build My_VSM.xlsx
   ```
   This writes `My_VSM.drawio`, plus `My_VSM_report.xlsx` when there are future-state values
   or actions.
5. Open the `.drawio` file in draw.io (desktop app or https://app.diagrams.net) and export it
   to PDF or PNG. If draw.io desktop is installed, `--pdf` / `--png` exports it for you:
   ```bash
   python vsm.py build My_VSM.xlsx --pdf
   ```

**Windows without the command line:** double-click `run_vsm.bat` to get a blank
`My_VSM_Input.xlsx`. When it is filled in, drag the workbook onto `run_vsm.bat`.

## What goes where

| Sheet | One row per | Drives |
|---|---|---|
| Settings | setting | Title, customer and supplier factories, order arrows, notes box, procurement time, hours/day, overrides, row labels, box/gap size |
| Processes | process box | Box title, note, data rows, inventory triangle and text, timeline VA and waiting, flow, kaizen, remark, future-state times |
| InfoFlow | office box | Order receipt, MRP, PO approval (chained right to left), PPC (`Position = Below`) |
| Actions | improvement | The action table in the improvement report |

### Flow and layout (automatic)
- `Row` 1 is the top production row; use 2, 3 … for parallel sub-assembly lines.
- Each process flows to the next process **with the same Row** further down the sheet.
- `Feeds Into` overrides that, which is how you split or merge lines. In the example,
  Material Issue feeds `P3, P13` (both lines) and Stack Painting feeds `P26` (Final Assembly).
- Columns come from the flow, so boxes always line up and merges land in the right place.

### Timeline and totals (calculated)
- Bottom of each step = `VA Time` (blank uses the cycle time). Top step after a box = `Wait After`.
- Totals add up processes with `In Totals = Y`. Set parallel, non-critical lines to `N`.
- Lead time = Material Procurement Time + (VA + NVA), converted to days with `Hours Per Day`.
- Any total can be replaced with an `Override …` setting if you need to match a hand calculation.

### Future state
Fill `Future VA Time` / `Future Wait After` only where an improvement changes the time, and
`Future Material Procurement Time` in Settings. The map gets a second *After improvement*
summary, and the report gets its Before/After/Savings columns.

## Exceptions (the template stays standard, one box changes)

| Need | Do this |
|---|---|
| "Engineers" instead of "Operators" | `Operator Label` = Engineers |
| Drop a data row | `Hide Rows` = `Uptime, Processing Type` (or `All`) |
| Add a data row | `Extra Rows` = `Cleaning time – 30 mins \| Temp – 120 C` |
| Machine name, sub-steps or bullets inside the box | `Box Note` (Alt+Enter for new lines) |
| No inventory triangle after a step | `Inventory` = N |
| Kaizen over the waiting gap instead of the box | `Kaizen Position` = After |
| Highlight the bottleneck | `Box Colour` = `#FFF2CC` |
| Rename a row for the whole map | `Label …` settings |
| Wider boxes or gaps | `Box Width` / `Gap Width` settings |
| Anything else | Edit the `.drawio` by hand. Boxes are grouped and arrows are real connectors, so they follow when you move a box. |

## Example

`examples/PEPL_220V_DC_Motor.xlsx` re-creates the PEPL 220V DC motor improvement VSM
(32 processes on two lines, with info flow, kaizens, future state and actions). Build it with:

```bash
python vsm.py build examples/PEPL_220V_DC_Motor.xlsx
```

The `.drawio`, report and preview PNG next to it are the output of that command.
