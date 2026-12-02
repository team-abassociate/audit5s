#!/usr/bin/env python3
"""
VSM Generator - turn an Excel data sheet into a draw.io Value Stream Map.

    python vsm.py template  my_vsm.xlsx          # create a blank input workbook
    python vsm.py build     my_vsm.xlsx          # -> my_vsm.drawio (+ my_vsm_report.xlsx)
    python vsm.py build     my_vsm.xlsx --pdf    # also export PDF/PNG if draw.io desktop is installed

The workbook has four sheets you fill in:
    Settings   - title, customer, supplier, procurement time, labels, layout knobs
    Processes  - one row per process box (data box, inventory, waiting, kaizen ...)
    InfoFlow   - order receipt / MRP / PO approval / PPC boxes on the top
    Actions    - improvement actions for the improvement report (optional)

Everything is laid out on a fixed, standard grid so every VSM looks the same.
Exceptions are handled per process (extra rows, hidden rows, renamed labels,
custom flow, colours, kaizen position) and anything left over can be adjusted by
hand in draw.io, because the output is a normal editable draw.io file.

Only dependency: openpyxl  (pip install openpyxl)
"""
from __future__ import annotations

import argparse
import base64
import html
import math
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import zlib
from dataclasses import dataclass, field
from xml.sax.saxutils import quoteattr

try:
    import openpyxl
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.worksheet.datavalidation import DataValidation
except ImportError:  # pragma: no cover
    sys.exit("openpyxl is missing. Install it with:  pip install openpyxl")


# ----------------------------------------------------------------------------
# Time parsing / formatting
# ----------------------------------------------------------------------------

_UNIT_MIN = {
    "s": 1 / 60, "sec": 1 / 60, "secs": 1 / 60, "second": 1 / 60, "seconds": 1 / 60,
    "m": 1, "min": 1, "mins": 1, "minute": 1, "minutes": 1,
    "h": 60, "hr": 60, "hrs": 60, "hour": 60, "hours": 60,
    "d": None, "day": None, "days": None,            # resolved with hours/day
    "w": None, "wk": None, "wks": None, "week": None, "weeks": None,
}
_TOKEN = re.compile(r"(\d+(?:\.\d+)?)\s*([a-zA-Z]+)?")


class TimeParser:
    def __init__(self, hours_per_day: float = 24.0):
        self.hpd = hours_per_day
        self.warnings: list[str] = []

    def minutes(self, text, where: str = "", default_unit: str = "min") -> float:
        """'1 hr 40 mins' -> 100.0, '0.5 min' -> 0.5, '48 days' -> 69120.0.
        A bare number uses default_unit. Unparseable text -> 0 with a warning."""
        if text is None:
            return 0.0
        if isinstance(text, (int, float)):
            return float(text) * self._unit(default_unit)
        s = str(text).strip().lower()
        if not s or s in {"-", "na", "n/a", "nil", "none", "no waiting", "0"}:
            return 0.0
        # Only look at the part before an explanatory bracket, e.g. "14 hrs (30 in 2.5 hrs)"
        s = s.split("(")[0]
        total, found = 0.0, False
        for num, unit in _TOKEN.findall(s):
            u = (unit or default_unit).lower()
            if u in ("no", "nos", "x"):   # "1 min/No" -> stop at the per-piece unit
                continue
            if u not in _UNIT_MIN:
                continue
            total += float(num) * self._unit(u)
            found = True
        if not found:
            self.warnings.append(f"Could not read a time from '{text}' ({where}); counted as 0.")
        return total

    def _unit(self, u: str) -> float:
        u = u.lower()
        if u in ("d", "day", "days"):
            return self.hpd * 60
        if u in ("w", "wk", "wks", "week", "weeks"):
            return 7 * self.hpd * 60
        return _UNIT_MIN.get(u, 1)


def _num(x: float) -> str:
    return f"{x:.2f}".rstrip("0").rstrip(".") if abs(x - round(x)) > 1e-9 else str(int(round(x)))


def fmt_min(m: float) -> str:
    if m < 60:
        return f"{_num(m)} mins"
    return f"{_num(m / 60)} hrs"


# ----------------------------------------------------------------------------
# Input model
# ----------------------------------------------------------------------------

SETTINGS_SPEC = [
    # key, default, description
    ("Company Name", "Company Pvt. Ltd.", "First line of the title"),
    ("VSM Title", "Current State VSM - Product", "Second line of the title"),
    ("Unit Name", "", "Report: unit name (defaults to Company Name)"),
    ("Product Family", "", "Report: product family"),
    ("Product", "", "Report: product"),
    ("Customer Name", "Customer", "Text inside the customer factory (top right)"),
    ("Customer Details", "Product\nDemand - 300 Nos", "More lines in the customer factory (Alt+Enter for new line)"),
    ("Customer Order Label", "PO by mail", "Label on the order arrow from customer"),
    ("Customer Order Type", "Electronic", "Electronic (zig-zag arrow) or Manual (straight arrow)"),
    ("Customer Shipment", "Truck", "Truck or None - shipment arrow to the customer"),
    ("Ship From", "", "Process ID that ships to the customer (blank = last process with no next step)"),
    ("Supplier Name", "Supplier", "Heading inside the supplier factory (top left)"),
    ("Supplier Details", "Item A - 15 days\nItem B - 30 days", "Supplier lines / lead times (Alt+Enter for new line)"),
    ("Supplier Order Label", "Material receipt - 45 days", "Label on the order arrow to the supplier"),
    ("Supplier Order Type", "Electronic", "Electronic or Manual"),
    ("Supplier Shipment", "Truck", "Truck or None - shipment arrow from the supplier"),
    ("Receive At", "", "Process ID that receives supplier material (blank = first process)"),
    ("Notes", "", "Blue note box at the top left (blank = none)"),
    ("Material Procurement Time", "48 days", "Order-to-material-receipt time; also shown at the start of the timeline"),
    ("Future Material Procurement Time", "", "Proposed procurement time (blank = no future-state calculation for it)"),
    ("Hours Per Day", 24, "Hours in a day used for converting hrs <-> days"),
    ("Batch Quantity Label", "", "Shown on the NVA box, e.g. 'for 100 Nos'"),
    ("Orders Lead Time (Before)", "", "Actual lead time as per orders, e.g. 83 days (optional)"),
    ("Orders Lead Time (After)", "", "Target lead time as per orders after improvement (optional)"),
    ("Target Improvement %", 8, "Report: target lead-time improvement in %"),
    ("Show Future State", "Auto", "Auto / Yes / No - draw the 'after improvement' summary box"),
    ("Override VA", "", "Type a value here to replace the calculated VA (e.g. 287.5 mins)"),
    ("Override NVA", "", "Replace the calculated process NVA (e.g. 291.14 hrs)"),
    ("Override Future VA", "", "Replace the calculated future VA"),
    ("Override Future NVA", "", "Replace the calculated future NVA"),
    ("Override Lead Time", "", "Replace the calculated lead time (e.g. 60.7 days)"),
    ("Override Future Lead Time", "", "Replace the calculated future lead time"),
    ("Label Operators", "Operators", "Label of data row 1"),
    ("Label Cycle Time", "Cycle Time", "Label of data row 2"),
    ("Label CO Time", "CO Time", "Label of data row 3"),
    ("Label Uptime", "Reliability/ Uptime", "Label of data row 4"),
    ("Label Avl Time", "Avl. Time", "Label of data row 5"),
    ("Label Processing Type", "Processing Type", "Label of data row 6"),
    ("Default Avl Time", "540 mins", "Used when a process leaves Avl. Time blank"),
    ("Box Width", 220, "Width of a process box (px)"),
    ("Gap Width", 200, "Space between process boxes (px)"),
    ("Font", "Calibri", "Font family"),
]

PROCESS_COLUMNS = [
    # header, width, help
    ("ID", 7, "Short unique id, e.g. P1. Used in 'Feeds Into'."),
    ("Row", 6, "1 = top production row, 2 = row below it, ..."),
    ("Process Name", 26, "Title of the process box"),
    ("Box Note", 28, "Text inside the box under the title (machine, steps ...). Alt+Enter for new lines"),
    ("Operator Label", 12, "Rename the first data row for this box only (e.g. Engineers)"),
    ("Operators", 10, ""),
    ("Cycle Time", 13, "e.g. 1 min/No, 30 sec, 45 mins"),
    ("CO Time", 12, ""),
    ("Uptime", 10, "Reliability / uptime, e.g. 95%"),
    ("Avl. Time", 11, "Blank = Default Avl Time from Settings"),
    ("Processing Type", 14, "Sequential / Parallel / Sample / ..."),
    ("Extra Rows", 30, "Extra data rows for this box: 'Cleaning time - 30 mins | Temp - 120 C'"),
    ("Hide Rows", 18, "Data rows to drop: 'Uptime, Processing Type' or 'All'"),
    ("VA Time", 11, "Value-added time on the timeline (blank = Cycle Time)"),
    ("Inventory", 10, "Y/N - inventory triangle after this process (default Y)"),
    ("Inventory Text", 30, "Text under the arrow after this process (qty, reason for waiting ...)"),
    ("Wait After", 12, "Waiting time (NVA) after this process on the timeline, e.g. 24 hrs"),
    ("Feeds Into", 14, "Next process ID(s), comma separated. Blank = next row-mate in this sheet"),
    ("In Totals", 9, "Y/N - count this process in VA/NVA totals (default Y)"),
    ("Kaizen", 34, "Kaizen burst text (improvement idea)"),
    ("Kaizen Position", 12, "Box (above this box) or After (above the gap after it)"),
    ("Remark", 26, "Blue remark box placed near the kaizen burst"),
    ("Future VA Time", 12, "VA after improvement (blank = same as now)"),
    ("Future Wait After", 13, "Waiting after improvement (blank = same as now)"),
    ("Box Colour", 11, "Optional fill colour, e.g. #FFF2CC"),
]

INFOFLOW_COLUMNS = [
    ("Order", 7, "1 = box closest to the customer, then 2, 3 ... towards the supplier"),
    ("Name", 26, "Box title, e.g. Order receipt and entry in ERP"),
    ("Detail", 34, "Small text inside the box"),
    ("Cycle Time", 18, "e.g. 1 day (shown as 'Cycle time = 1 day')"),
    ("Position", 10, "Main (in the chain) or Below (hangs under the previous main box, e.g. PPC)"),
]

ACTION_COLUMNS = [
    ("Sr. No", 7, ""),
    ("Action", 70, "Improvement action (Alt+Enter for new line)"),
    ("Old Time", 14, "e.g. 4 days"),
    ("Proposed Time", 14, "e.g. 2 days"),
]


@dataclass
class Process:
    pid: str
    row: int
    name: str
    note: str = ""
    op_label: str = ""
    operators: str = ""
    cycle: str = ""
    co: str = ""
    uptime: str = ""
    avl: str = ""
    ptype: str = ""
    extra_rows: list = field(default_factory=list)
    hide_rows: set = field(default_factory=set)
    va: str = ""
    inventory: bool = True
    inv_text: str = ""
    wait_after: str = ""
    feeds: list = field(default_factory=list)
    in_totals: bool = True
    kaizen: str = ""
    kaizen_pos: str = "box"
    remark: str = ""
    future_va: str = ""
    future_wait: str = ""
    colour: str = ""
    order: int = 0
    # layout
    col: int = 0
    succ: list = field(default_factory=list)
    preds: list = field(default_factory=list)


@dataclass
class InfoBox:
    order: float
    name: str
    detail: str = ""
    cycle: str = ""
    below: bool = False


def _s(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def _yes(v, default=True) -> bool:
    s = _s(v).lower()
    if not s:
        return default
    return s in ("y", "yes", "true", "1", "x")


def _norm(h: str) -> str:
    return re.sub(r"[^a-z0-9]", "", h.lower())


def _read_table(ws):
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return []
    headers = [_norm(_s(h)) for h in rows[0]]
    out = []
    for r in rows[1:]:
        if r is None or all(_s(c) == "" for c in r):
            continue
        out.append({headers[i]: r[i] for i in range(min(len(headers), len(r))) if headers[i]})
    return out


def _sheet(wb, name):
    for ws in wb.worksheets:
        if _norm(ws.title) == _norm(name):
            return ws
    return None


class VSMInput:
    def __init__(self, path: str):
        wb = openpyxl.load_workbook(path, data_only=True)
        self.settings = {k: d for k, d, _ in SETTINGS_SPEC}
        ws = _sheet(wb, "Settings")
        if ws is None:
            raise SystemExit("The workbook has no 'Settings' sheet. Create one with: python vsm.py template")
        known = {_norm(k): k for k, _, _ in SETTINGS_SPEC}
        for r in ws.iter_rows(min_row=2, values_only=True):
            if not r or _s(r[0]) == "":
                continue
            key = known.get(_norm(_s(r[0])), _s(r[0]))
            self.settings[key] = r[1] if len(r) > 1 and r[1] is not None else ""

        self.tp = TimeParser(float(self.settings.get("Hours Per Day") or 24))

        ws = _sheet(wb, "Processes")
        if ws is None:
            raise SystemExit("The workbook has no 'Processes' sheet.")
        self.processes: list[Process] = []
        for i, r in enumerate(_read_table(ws)):
            g = lambda h: r.get(_norm(h))  # noqa: E731
            name = _s(g("Process Name"))
            if not name:
                continue
            pid = _s(g("ID")) or f"P{i + 1}"
            try:
                row = int(float(_s(g("Row")) or 1))
            except ValueError:
                raise SystemExit(f"Process '{name}': Row must be a number, got '{g('Row')}'")
            extra = [e.strip() for e in re.split(r"\||\n", _s(g("Extra Rows"))) if e.strip()]
            hide = {_norm(h) for h in re.split(r"[,;|\n]", _s(g("Hide Rows"))) if h.strip()}
            pos = _s(g("Kaizen Position")).lower() or "box"
            self.processes.append(Process(
                pid=pid, row=row, name=name, note=_s(g("Box Note")), op_label=_s(g("Operator Label")),
                operators=_s(g("Operators")), cycle=_s(g("Cycle Time")), co=_s(g("CO Time")),
                uptime=_fmt_pct(g("Uptime")), avl=_s(g("Avl. Time")), ptype=_s(g("Processing Type")),
                extra_rows=extra, hide_rows=hide, va=_s(g("VA Time")),
                inventory=_yes(g("Inventory")), inv_text=_s(g("Inventory Text")),
                wait_after=_s(g("Wait After")),
                feeds=[f.strip() for f in re.split(r"[,;\n]", _s(g("Feeds Into"))) if f.strip()],
                in_totals=_yes(g("In Totals")), kaizen=_s(g("Kaizen")),
                kaizen_pos="after" if pos.startswith("a") or pos.startswith("g") else "box",
                remark=_s(g("Remark")), future_va=_s(g("Future VA Time")),
                future_wait=_s(g("Future Wait After")), colour=_s(g("Box Colour")), order=i,
            ))
        if not self.processes:
            raise SystemExit("The 'Processes' sheet has no processes.")
        ids = [p.pid for p in self.processes]
        dup = {x for x in ids if ids.count(x) > 1}
        if dup:
            raise SystemExit(f"Duplicate process IDs: {', '.join(sorted(dup))}")

        self.info: list[InfoBox] = []
        ws = _sheet(wb, "InfoFlow")
        if ws is not None:
            for i, r in enumerate(_read_table(ws)):
                g = lambda h: r.get(_norm(h))  # noqa: E731
                if not _s(g("Name")):
                    continue
                try:
                    order = float(_s(g("Order")) or i + 1)
                except ValueError:
                    order = i + 1
                self.info.append(InfoBox(order, _s(g("Name")), _s(g("Detail")), _s(g("Cycle Time")),
                                         _s(g("Position")).lower().startswith("b")))
            self.info.sort(key=lambda b: b.order)

        self.actions = []
        ws = _sheet(wb, "Actions")
        if ws is not None:
            for r in _read_table(ws):
                g = lambda h: r.get(_norm(h))  # noqa: E731
                if _s(g("Action")):
                    self.actions.append((_s(g("Sr. No")), _s(g("Action")), _s(g("Old Time")), _s(g("Proposed Time"))))

    def get(self, key, default=""):
        v = self.settings.get(key, default)
        return default if v is None else v


def _fmt_pct(v) -> str:
    if isinstance(v, float) and 0 < v <= 1:
        return f"{_num(v * 100)}%"
    return _s(v)


# ----------------------------------------------------------------------------
# Flow graph + metrics
# ----------------------------------------------------------------------------

def build_graph(inp: VSMInput):
    procs = inp.processes
    by_id = {p.pid.lower(): p for p in procs}
    by_name = {p.name.lower(): p for p in procs}

    def find(ref: str, who: Process) -> Process:
        p = by_id.get(ref.lower()) or by_name.get(ref.lower())
        if p is None:
            raise SystemExit(f"Process '{who.name}' feeds into '{ref}', which is not an ID or name in the sheet.")
        return p

    for i, p in enumerate(procs):
        if p.feeds:
            if any(f.lower() in ("none", "-", "end") for f in p.feeds):
                continue
            p.succ = [find(f, p) for f in p.feeds]
        else:
            nxt = next((q for q in procs[i + 1:] if q.row == p.row), None)
            p.succ = [nxt] if nxt else []
        for q in p.succ:
            q.preds.append(p)

    # column = longest path from a start node (topological order, detects loops)
    state: dict[str, int] = {}

    def col(p: Process) -> int:
        if state.get(p.pid) == 1:
            raise SystemExit(f"The flow loops back on itself at '{p.name}'. Check 'Feeds Into'.")
        if state.get(p.pid) == 2:
            return p.col
        state[p.pid] = 1
        p.col = max((col(q) + 1 for q in p.preds), default=0)
        state[p.pid] = 2
        return p.col

    for p in procs:
        col(p)
    # Same row and same column would overlap: push later ones right.
    taken: dict[tuple, Process] = {}
    for p in sorted(procs, key=lambda p: (p.col, p.order)):
        while (p.row, p.col) in taken:
            p.col += 1
        taken[(p.row, p.col)] = p
        for q in p.succ:  # keep successors to the right
            if q.col <= p.col:
                q.col = p.col + 1
    return procs


@dataclass
class Metrics:
    va: float
    nva: float
    proc: float
    hpd: float

    @property
    def ratio(self):
        return self.va / (self.va + self.nva) * 100 if (self.va + self.nva) else 0.0

    @property
    def throughput_days(self):
        return (self.va + self.nva) / (self.hpd * 60)

    @property
    def lead_days(self):
        return self.proc / (self.hpd * 60) + self.throughput_days


def compute(inp: VSMInput, future: bool, lead_override_days: float | None = None):
    tp = inp.tp
    va = nva = 0.0
    for p in inp.processes:
        if not p.in_totals:
            continue
        va_txt = (p.future_va or p.va) if future else p.va
        w_txt = (p.future_wait or p.wait_after) if future else p.wait_after
        va += tp.minutes(va_txt or p.cycle, f"{p.name} VA") if (va_txt or p.cycle) else 0
        nva += tp.minutes(w_txt, f"{p.name} wait") if w_txt else 0
    proc_txt = inp.get("Material Procurement Time")
    if future and inp.get("Future Material Procurement Time"):
        proc_txt = inp.get("Future Material Procurement Time")
    proc = tp.minutes(proc_txt, "Material Procurement Time", "day") if proc_txt != "" else 0
    ov_va = inp.get("Override Future VA" if future else "Override VA")
    ov_nva = inp.get("Override Future NVA" if future else "Override NVA")
    if _s(ov_va):
        va = tp.minutes(ov_va, "Override VA")
    if _s(ov_nva):
        nva = tp.minutes(ov_nva, "Override NVA", "hr")
    m = Metrics(va, nva, proc, tp.hpd)
    ov_lead = inp.get("Override Future Lead Time" if future else "Override Lead Time")
    m.lead_override = tp.minutes(ov_lead, "Override Lead Time", "day") / (tp.hpd * 60) if _s(ov_lead) else None
    return m


def has_future(inp: VSMInput) -> bool:
    flag = _s(inp.get("Show Future State")).lower()
    if flag.startswith("y"):
        return True
    if flag.startswith("n"):
        return False
    return bool(_s(inp.get("Future Material Procurement Time"))) or any(
        p.future_va or p.future_wait for p in inp.processes)


# ----------------------------------------------------------------------------
# draw.io writer
# ----------------------------------------------------------------------------

def _stencil(xml: str) -> str:
    """Inline stencil as draw.io stores it: base64(deflateRaw(encodeURIComponent(xml)))."""
    enc = urllib.parse.quote(xml, safe="-_.!~*'()")
    co = zlib.compressobj(9, zlib.DEFLATED, -15)
    raw = co.compress(enc.encode("ascii")) + co.flush()
    return "stencil(" + base64.b64encode(raw).decode("ascii") + ")"


def _burst_xml() -> str:
    pts, n = [], 18
    radii = [1.0, 0.62, 0.92, 0.6, 0.97, 0.66]
    for i in range(n * 2):
        a = math.pi * i / n - math.pi / 2
        r = 1.0 if i % 2 == 0 else 0.62
        r *= radii[i % len(radii)] if i % 2 == 0 else 1
        pts.append((50 + 50 * r * math.cos(a), 50 + 50 * r * math.sin(a)))
    path = "".join(("<move" if i == 0 else "<line") + f' x="{x:.1f}" y="{y:.1f}"/>' for i, (x, y) in enumerate(pts))
    return (f'<shape name="kaizen" w="100" h="100" aspect="variable" strokewidth="inherit">'
            f"<background><path>{path}<close/></path></background><foreground><fillstroke/></foreground></shape>")


OPERATOR_XML = (
    '<shape name="operator" w="40" h="30" aspect="fixed" strokewidth="inherit"><foreground>'
    '<fillcolor color="#000000"/><strokecolor color="none"/>'
    '<path><move x="0" y="6"/><arc rx="20" ry="20" x-axis-rotation="0" large-arc-flag="0" sweep-flag="0" x="40" y="6"/>'
    '<line x="33" y="6"/><arc rx="13" ry="15" x-axis-rotation="0" large-arc-flag="0" sweep-flag="1" x="7" y="6"/><close/></path><fill/>'
    '<ellipse x="11" y="0" w="18" h="18"/><fill/>'
    '<fillcolor color="#ffffff"/><ellipse x="16" y="5" w="8" h="8"/><fill/>'
    '</foreground></shape>')

TRUCK_XML = (
    '<shape name="truck" w="140" h="80" aspect="fixed" strokewidth="inherit"><foreground>'
    '<fillcolor color="#000000"/><strokecolor color="#bfbfbf"/><strokewidth width="4"/>'
    '<rect x="38" y="2" w="100" h="62"/><fillstroke/>'
    '<fillcolor color="#ffffff"/><path><move x="4" y="64"/><line x="4" y="34"/><line x="14" y="16"/><line x="38" y="16"/>'
    '<line x="38" y="64"/><close/></path><fillstroke/>'
    '<fillcolor color="#000000"/><rect x="6" y="40" w="30" h="24"/><fill/>'
    '<fillcolor color="#ffffff"/><rect x="18" y="21" w="13" h="13"/><fill/>'
    '<fillcolor color="#000000"/><strokecolor color="#bfbfbf"/><strokewidth width="3"/>'
    '<ellipse x="12" y="60" w="18" h="18"/><fillstroke/><ellipse x="106" y="60" w="18" h="18"/><fillstroke/>'
    '</foreground></shape>')


def _html(text: str) -> str:
    return "<br>".join(html.escape(line) for line in str(text).split("\n"))


class Drawio:
    def __init__(self, font: str):
        self.cells: list[str] = []
        self.n = 1
        self.font = font

    def _id(self) -> str:
        self.n += 1
        return f"c{self.n}"

    def vertex(self, value, x, y, w, h, style, parent="1") -> str:
        cid = self._id()
        st = style + (f"fontFamily={self.font};" if "fontFamily" not in style else "")
        self.cells.append(
            f'<mxCell id="{cid}" value={quoteattr(_html(value) if value else "")} style={quoteattr(st)} '
            f'vertex="1" parent="{parent}"><mxGeometry x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" '
            f'height="{h:.1f}" as="geometry"/></mxCell>')
        return cid

    def text(self, value, x, y, w, h, size=12, align="center", valign="middle", extra="") -> str:
        return self.vertex(value, x, y, w, h,
                           f"text;html=1;whiteSpace=wrap;strokeColor=none;fillColor=none;align={align};"
                           f"verticalAlign={valign};fontSize={size};{extra}")

    def edge(self, style, source=None, target=None, points=(), sp=None, tpnt=None, value="") -> str:
        cid = self._id()
        attrs = f' source="{source}"' if source else ""
        attrs += f' target="{target}"' if target else ""
        geo = ""
        if sp:
            geo += f'<mxPoint x="{sp[0]:.1f}" y="{sp[1]:.1f}" as="sourcePoint"/>'
        if tpnt:
            geo += f'<mxPoint x="{tpnt[0]:.1f}" y="{tpnt[1]:.1f}" as="targetPoint"/>'
        if points:
            geo += '<Array as="points">' + "".join(f'<mxPoint x="{x:.1f}" y="{y:.1f}"/>' for x, y in points) + "</Array>"
        self.cells.append(
            f'<mxCell id="{cid}" value={quoteattr(_html(value) if value else "")} '
            f'style={quoteattr(style + f"fontFamily={self.font};")} edge="1" parent="1"{attrs}>'
            f'<mxGeometry relative="1" as="geometry">{geo}</mxGeometry></mxCell>')
        return cid

    def xml(self, name="VSM") -> str:
        body = "".join(self.cells)
        return ('<mxfile host="vsm-generator" type="device">'
                f'<diagram id="vsm" name={quoteattr(name)}><mxGraphModel dx="1600" dy="900" grid="1" gridSize="10" '
                'guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" math="0" shadow="0">'
                '<root><mxCell id="0"/><mxCell id="1" parent="0"/>' + body + "</root></mxGraphModel></diagram></mxfile>\n")


# ----------------------------------------------------------------------------
# Layout + drawing
# ----------------------------------------------------------------------------

TITLE_LINE_H = 26
ROW_H = 26
BODY_MIN_H = 92
NOTE_LINE_H = 17
TRI_W, TRI_H = 96, 64
LADDER_STEP = 52
KAIZEN_W, KAIZEN_H = 270, 165
REMARK_W, REMARK_H = 200, 80

BLUE_BOX = ("rounded=0;whiteSpace=wrap;html=1;fillColor=#4472C4;fontColor=#FFFFFF;strokeColor=#BFBFBF;"
            "strokeWidth=4;align=left;verticalAlign=middle;spacingLeft=6;fontSize=13;")


def _wrap_lines(text: str, width_px: float, char_px: float) -> int:
    per = max(4, int(width_px / char_px))
    n = 0
    for para in str(text).split("\n"):
        words, line = para.split(), 0
        n += 1
        for w in words:
            if line and line + 1 + len(w) > per:
                n += 1
                line = len(w)
            else:
                line += (1 if line else 0) + len(w)
    return n


def data_rows(p: Process, inp: VSMInput) -> list[str]:
    lab = lambda k: _s(inp.get(f"Label {k}"))  # noqa: E731
    std = [
        ("operators", p.op_label or lab("Operators"), p.operators),
        ("cycletime", lab("Cycle Time"), p.cycle),
        ("cotime", lab("CO Time"), p.co),
        ("uptime", lab("Uptime"), p.uptime),
        ("avltime", lab("Avl Time"), p.avl or _s(inp.get("Default Avl Time"))),
        ("processingtype", lab("Processing Type"), p.ptype),
    ]
    out = []
    if "all" not in p.hide_rows:
        for key, label, val in std:
            if key in p.hide_rows or _norm(label) in p.hide_rows:
                continue
            out.append(f"{label} \u2013 {val}" if val else f"{label} \u2013")
    out.extend(p.extra_rows)
    return out


def render(inp: VSMInput) -> tuple[str, dict]:
    procs = build_graph(inp)
    font = _s(inp.get("Font")) or "Calibri"
    BW = float(inp.get("Box Width") or 220)
    GW = float(inp.get("Gap Width") or 200)
    PITCH = BW + GW
    M = 60  # left margin
    d = Drawio(font)

    rows_used = sorted({p.row for p in procs})
    by_row = {r: sorted([p for p in procs if p.row == r], key=lambda p: p.col) for r in rows_used}
    max_col = max(p.col for p in procs)
    # Short maps: spread the columns so the office boxes fit between supplier and customer.
    n_info = len([b for b in inp.info if not b.below])
    first_c = _pick(procs, _s(inp.get("Receive At")), last=False).col
    last_c = _pick(procs, _s(inp.get("Ship From")), last=True).col
    need = max(300, BW + 60) + 2 * 260 + max(0, n_info * 300 - 80)
    if last_c > first_c and (last_c - first_c) * PITCH < need:
        PITCH = need / (last_c - first_c)
        GW = PITCH - BW
    x_of = lambda c: M + c * PITCH  # noqa: E731

    # --- box geometry: one title height per row (so the push arrows line up), body sized per box
    geo = {}
    for r in rows_used:
        title_h = max(TITLE_LINE_H * _wrap_lines(p.name, BW - 10, 10.5) + 8 for p in by_row[r])
        for p in by_row[r]:
            note_h = NOTE_LINE_H * _wrap_lines(p.note, BW - 50, 6.8) + 40 if p.note else 0
            geo[p.pid] = dict(title_h=title_h, body_h=max(BODY_MIN_H, note_h), rows=data_rows(p, inp))

    # --- vertical bands
    ship_from = _pick(procs, _s(inp.get("Ship From")), last=True)
    receive_at = _pick(procs, _s(inp.get("Receive At")), last=False)
    sup_lines = [_s(inp.get("Supplier Name"))] + [l for l in _s(inp.get("Supplier Details")).split("\n") if l]
    cus_lines = [_s(inp.get("Customer Name"))] + [l for l in _s(inp.get("Customer Details")).split("\n") if l]
    fac_h = max(160, 19 * max(len(sup_lines), len(cus_lines)) + 90)

    y_title = 20
    y_info = 160
    y_line = y_info + 45                      # height of the information-flow arrows
    info_main = [b for b in inp.info if not b.below]
    info_bottom = y_info + fac_h
    info_box_h = {}
    for b in inp.info:
        info_box_h[id(b)] = (TITLE_LINE_H * _wrap_lines(b.name, 210, 10.5) + 10
                             + (50 if b.detail or not b.below else 30) + (ROW_H if b.cycle else 0))
    if inp.info:
        main_h = max([info_box_h[id(b)] for b in info_main] or [0])
        below_h = max([info_box_h[id(b)] for b in inp.info if b.below] or [0])
        info_bottom = max(info_bottom, y_line - 25 + main_h + (40 + below_h if below_h else 0))
    y = info_bottom + 150  # room for the shipment arrows + truck

    row_top, row_ladder, row_band = {}, {}, {}
    for r in rows_used:
        row_band[r] = y                        # top of the free band above this row
        if any(p.kaizen or p.remark for p in by_row[r]):
            y += KAIZEN_H + 20
        y += TRI_H + 20
        row_top[r] = y
        h = max(_box_h(geo[p.pid]) for p in by_row[r])
        for p in by_row[r]:                    # inventory text may hang below the boxes
            if p.inv_text:
                h = max(h, geo[p.pid]["title_h"] + 56 + _wrap_lines(p.inv_text, GW - 48, 6.6) * 17)
        row_ladder[r] = y + h + 70
        y = row_ladder[r] + LADDER_STEP + 70

    # --- title + notes
    total_w = x_of(max_col) + BW + 520
    d.text(f"{_s(inp.get('Company Name'))}\n{_s(inp.get('VSM Title'))}", M, y_title, total_w - M, 100, size=34,
           extra="fontStyle=1;")
    if _s(inp.get("Notes")):
        d.vertex(_s(inp.get("Notes")), M, y_title + 10, 380, 100, BLUE_BOX)

    # --- process boxes
    cell, arrow_y = {}, {}
    for p in procs:
        g = geo[p.pid]
        x, y0 = x_of(p.col), row_top[p.row]
        H = _box_h(g)
        fill = p.colour or "#FFFFFF"
        outer = d.vertex("", x, y0, BW, H,
                         f"rounded=0;whiteSpace=wrap;html=1;strokeWidth=3;fillColor={fill};container=1;"
                         "collapsible=0;recursiveResize=0;connectable=1;")
        cell[p.pid] = outer
        d.vertex(p.name, 0, 0, BW, g["title_h"],
                 "rounded=0;whiteSpace=wrap;html=1;strokeWidth=3;fillColor=none;fontSize=19;verticalAlign=middle;",
                 parent=outer)
        d.vertex("", 0, g["title_h"], BW, g["body_h"], "rounded=0;html=1;strokeWidth=3;fillColor=none;", parent=outer)
        if p.note:
            d.vertex(p.note, 34, g["title_h"] + 4, BW - 40, g["body_h"] - 8,
                     "text;html=1;whiteSpace=wrap;strokeColor=none;fillColor=none;align=center;verticalAlign=top;"
                     "fontSize=12;", parent=outer)
        d.vertex("", 8, g["title_h"] + g["body_h"] - 30, 32, 24,
                 f"shape={_stencil(OPERATOR_XML)};html=1;fillColor=#000000;strokeColor=none;", parent=outer)
        for i, txt in enumerate(g["rows"]):
            d.vertex(txt, 0, g["title_h"] + g["body_h"] + i * ROW_H, BW, ROW_H,
                     "rounded=0;whiteSpace=wrap;html=1;strokeWidth=3;fillColor=none;align=left;spacingLeft=8;"
                     "fontSize=13;verticalAlign=middle;", parent=outer)
        arrow_y[p.pid] = y0 + g["title_h"] + 34

    # --- push arrows (black flex arrow + white dashed core = striped push arrow)
    for p in procs:
        for q in p.succ:
            y1, y2 = arrow_y[p.pid], arrow_y[q.pid]
            ex = f"exitX=1;exitY={(y1 - row_top[p.row]) / _box_h(geo[p.pid]):.4f};exitDx=0;exitDy=0;"
            en = f"entryX=0;entryY={(y2 - row_top[q.row]) / _box_h(geo[q.pid]):.4f};entryDx=0;entryDy=0;"
            pts = []
            if p.row != q.row:
                vx = x_of(q.col) - 26
                pts = [(vx, y1), (vx, y2)]
            base = f"edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;{ex}{en}"
            d.edge(base + "shape=flexArrow;width=14;endWidth=26;endSize=7;fillColor=#000000;strokeColor=#000000;"
                   "strokeWidth=2;", cell[p.pid], cell[q.pid], pts)
            d.edge(base + "endArrow=none;startArrow=none;strokeColor=#FFFFFF;strokeWidth=8;dashed=1;"
                   "dashPattern=2 2;targetPerimeterSpacing=26;sourcePerimeterSpacing=8;",
                   cell[p.pid], cell[q.pid], pts)

    # --- inventory triangle + text in the gap after each process
    for p in procs:
        gx = x_of(p.col) + BW
        if p.inventory and p.succ:
            d.vertex("", gx + (GW - TRI_W) / 2, arrow_y[p.pid] - TRI_H - 22, TRI_W, TRI_H,
                     "triangle;direction=north;whiteSpace=wrap;html=1;strokeWidth=3;fillColor=#FFFFFF;")
        if p.inv_text:
            lines = _wrap_lines(p.inv_text, GW - 48, 6.6)
            d.text(p.inv_text, gx + 12, arrow_y[p.pid] + 22, GW - 48, lines * 17 + 10, size=12, valign="top")

    # --- kaizen bursts and remarks
    burst = _stencil(_burst_xml())
    for p in procs:
        if not (p.kaizen or p.remark):
            continue
        cx = x_of(p.col) + (BW + GW / 2 if p.kaizen_pos == "after" else BW / 2)
        if p.kaizen_pos != "after" and p in (receive_at, ship_from):
            cx += BW / 2 + 40                  # keep clear of the shipment arrow
        ky = row_top[p.row] - TRI_H - 20 - KAIZEN_H - 10
        if p.kaizen:
            lines = _wrap_lines(p.kaizen, KAIZEN_W * 0.55, 7.2)
            fs = 14 if lines <= 5 else 12
            d.vertex(p.kaizen, cx - KAIZEN_W / 2, ky, KAIZEN_W, KAIZEN_H,
                     f"shape={burst};html=1;whiteSpace=wrap;fillColor=#A6A6A6;strokeColor=#C0C0C0;strokeWidth=4;"
                     f"fontSize={fs};spacingLeft=55;spacingRight=55;spacingTop=20;spacingBottom=20;")
        if p.remark:
            rx = cx + (KAIZEN_W / 2 + 10 if p.kaizen else -REMARK_W / 2)
            d.vertex(p.remark, rx, ky + KAIZEN_H - REMARK_H - 10, REMARK_W, REMARK_H, BLUE_BOX)

    # --- supplier and customer factories with shipment arrows
    fac_w = max(300, BW + 60)
    sup_x = x_of(receive_at.col) + BW / 2 - fac_w / 2
    cus_x = x_of(ship_from.col) + BW / 2 - fac_w / 2
    roof = round(fac_h * 0.32)
    fac_style = ("shape=mxgraph.lean_mapping.outside_sources;whiteSpace=wrap;html=1;strokeWidth=3;"
                 f"verticalAlign=top;spacingTop={roof + 6};")
    sup = d.vertex("\n".join(sup_lines), sup_x, y_info, fac_w, fac_h,
                   fac_style + "align=left;spacingLeft=16;fontSize=14;")
    cus = d.vertex("\n".join(cus_lines), cus_x, y_info, fac_w, fac_h, fac_style + "align=center;fontSize=18;")
    _shipment(d, sup, cell[receive_at.pid], sup_x + fac_w / 2, y_info + fac_h, row_band[receive_at.row],
              _s(inp.get("Supplier Shipment")), down=True)
    _shipment(d, cell[ship_from.pid], cus, cus_x + fac_w / 2, y_info + fac_h, row_band[ship_from.row],
              _s(inp.get("Customer Shipment")), down=False)

    # --- information flow (right to left: customer -> office boxes -> supplier)
    def fy(y_abs, top, h):
        return f"{(y_abs - top) / h:.4f}"

    cus_port = (cus_x, y_line, f"exitX=0;exitY={fy(y_line, y_info, fac_h)};")
    sup_port = (sup_x + fac_w, y_line, f"entryX=1;entryY={fy(y_line, y_info, fac_h)};")
    ct = _s(inp.get("Customer Order Type")).lower()
    st = _s(inp.get("Supplier Order Type")).lower()
    if info_main:
        step = 300
        n = len(info_main)
        span_l, span_r = sup_x + fac_w + 260, cus_x - 260
        start = (span_l + span_r) / 2 + (n - 1) * step / 2 - 110
        boxes, last_main = [], None          # (cell, x, y, h) of main boxes
        for b in inp.info:
            h = info_box_h[id(b)]
            if not b.below:
                bx, by = start - info_main.index(b) * step, y_line - 25
                c = _info_box(d, b, bx, by, h)
                last_main = (c, bx, by, h)
                boxes.append(last_main)
            elif last_main is not None:
                c = _info_box(d, b, last_main[1], last_main[2] + last_main[3] + 40, h)
                d.edge("endArrow=block;endFill=1;html=1;strokeWidth=3;", last_main[0], c)
        for (a, ax, ay, ah), (b, bx, by, bh) in zip(boxes, boxes[1:]):
            d.edge(f"endArrow=block;endFill=1;html=1;strokeWidth=3;exitX=0;exitY={fy(y_line, ay, ah)};"
                   f"entryX=1;entryY={fy(y_line, by, bh)};", a, b)
        first, last = boxes[0], boxes[-1]
        _info_edge(d, cus, first[0], cus_port[0], first[1] + 220, y_line, cus_port[2] +
                   f"entryX=1;entryY={fy(y_line, first[2], first[3])};",
                   _s(inp.get("Customer Order Label")), not ct.startswith("m"))
        _info_edge(d, last[0], sup, last[1], sup_port[0], y_line,
                   f"exitX=0;exitY={fy(y_line, last[2], last[3])};" + sup_port[2],
                   _s(inp.get("Supplier Order Label")), not st.startswith("m"))
    else:
        label = " / ".join(x for x in (_s(inp.get("Customer Order Label")), _s(inp.get("Supplier Order Label"))) if x)
        _info_edge(d, cus, sup, cus_port[0], sup_port[0], y_line, cus_port[2] + sup_port[2], label,
                   not ct.startswith("m"))

    # --- timelines (one ladder per row)
    tp = inp.tp
    proc_txt = _s(inp.get("Material Procurement Time"))
    first_row = rows_used[0]
    for r in rows_used:
        items = by_row[r]
        hi, lo = row_ladder[r], row_ladder[r] + LADDER_STEP
        lead = proc_txt if (r == first_row and receive_at.row == r) else ""
        x0 = x_of(items[0].col) - (GW * 0.8 if lead else GW / 2)
        pts = [(x0, hi)]
        if lead:
            d.text(lead, x0, hi - 30, x_of(items[0].col) - x0, 26, size=13)
        for i, p in enumerate(items):
            bx = x_of(p.col)
            pts += [(bx, hi), (bx, lo), (bx + BW, lo), (bx + BW, hi)]
            va_txt = p.va or _cycle_only(p.cycle)
            if va_txt:
                d.text(va_txt, bx, hi + 6, BW, LADDER_STEP - 10, size=13)
            nxt = items[i + 1] if i + 1 < len(items) else None
            end = x_of(nxt.col) if nxt else bx + BW + GW / 2
            if p.wait_after:
                d.text(p.wait_after, bx + BW, hi - 30, end - bx - BW, 26, size=13)
        pts.append((x_of(items[-1].col) + BW + GW / 2, hi))
        d.edge("endArrow=none;html=1;strokeWidth=3;rounded=0;", sp=pts[0], tpnt=pts[-1], points=pts[1:-1])

    # --- summary box(es)
    now = compute(inp, future=False)
    fut = compute(inp, future=True) if has_future(inp) else None
    sx = x_of(max_col) + BW + GW / 2 + 60
    sy = row_ladder[first_row] - 70
    qty = _s(inp.get("Batch Quantity Label"))
    _summary(d, sx, sy, now, _s(inp.get("Orders Lead Time (Before)")), qty, "Current state")
    if fut:
        _summary(d, sx, sy + 230, fut, _s(inp.get("Orders Lead Time (After)")), qty, "After improvement")
        if inp.get("Orders Lead Time (Before)"):
            before = tp.minutes(inp.get("Orders Lead Time (Before)"), "Orders Lead Time", "day") / (tp.hpd * 60)
            saving = _lead(now) - _lead(fut)
            d.text(f"Actual lead time as per orders is {_num(before)} days.\n"
                   f"Proposed saving is {_num(round(saving, 2))} days.\n"
                   f"Hence, improved lead time is {_num(round(before - saving, 2))} days.",
                   sx + 470, sy + 300, 330, 70, size=14, align="left", extra="fontColor=#4472C4;")

    return d.xml(_s(inp.get("VSM Title")) or "VSM"), {"now": now, "future": fut}


def _lead(m: Metrics) -> float:
    return m.lead_override if getattr(m, "lead_override", None) is not None else m.lead_days


def _box_h(g) -> float:
    return g["title_h"] + g["body_h"] + ROW_H * len(g["rows"])


def _cycle_only(c: str) -> str:
    return re.split(r"/", c)[0].strip() if c else ""


def _pick(procs, ref, last):
    if ref:
        for p in procs:
            if p.pid.lower() == ref.lower() or p.name.lower() == ref.lower():
                return p
        raise SystemExit(f"Settings refers to process '{ref}', which is not in the Processes sheet.")
    if last:
        sinks = [p for p in procs if not p.succ]
        return max(sinks or procs, key=lambda p: (p.col, p.order))
    sources = [p for p in procs if not p.preds]
    return min(sources or procs, key=lambda p: (p.col, p.row, p.order))


def _shipment(d: Drawio, src, dst, x, fac_bottom, band_top, kind, down):
    """Hollow shipment arrow between a factory and a process box, with a truck between
    the factory and the free band above the process row."""
    if kind.lower().startswith("n"):
        return
    style = ("shape=flexArrow;html=1;width=16;endWidth=34;endSize=10;fillColor=#FFFFFF;strokeWidth=3;"
             "edgeStyle=none;")
    if down:
        d.edge(style + "exitX=0.5;exitY=1;entryX=0.5;entryY=0;", src, dst)
    else:
        d.edge(style + "exitX=0.5;exitY=0;entryX=0.5;entryY=1;", src, dst)
    mid = (fac_bottom + band_top) / 2
    d.vertex("", x - 70, mid - 40, 140, 80, f"shape={_stencil(TRUCK_XML)};html=1;")


def _info_edge(d: Drawio, src, dst, x1, x2, y, ports, label, electronic):
    """Information arrow from x1 to x2 (right to left) at height y. Electronic flow gets a
    lightning zig-zag in the middle, manual flow is a straight arrow."""
    style = f"endArrow=block;endFill=1;html=1;strokeWidth=3;rounded=0;{ports}"
    pts = []
    if electronic:
        mx = (x1 + x2) / 2
        pts = [(mx + 36, y), (mx + 12, y - 34), (mx - 12, y + 34), (mx - 36, y)]
    d.edge(style, src, dst, pts)
    if label:
        mx = (x1 + x2) / 2
        d.text(label, mx - 260, y - 80, 520, 36, size=20)


def _info_box(d: Drawio, b: InfoBox, x, y, h) -> str:
    w = 220
    th = TITLE_LINE_H * _wrap_lines(b.name, 210, 10.5) + 10
    outer = d.vertex("", x, y, w, h, "rounded=0;html=1;strokeWidth=3;fillColor=#FFFFFF;container=1;collapsible=0;")
    d.vertex(b.name, 0, 0, w, th, "rounded=0;whiteSpace=wrap;html=1;strokeWidth=3;fillColor=none;fontSize=17;",
             parent=outer)
    body_h = h - th - (ROW_H if b.cycle else 0)
    if b.detail:
        d.vertex(b.detail, 44, th + 2, w - 50, body_h - 4,
                 "text;html=1;whiteSpace=wrap;strokeColor=none;fillColor=none;align=left;fontSize=10;", parent=outer)
    if not b.below:
        d.vertex("", 8, th + body_h - 28, 30, 22, f"shape={_stencil(OPERATOR_XML)};html=1;", parent=outer)
    if b.cycle:
        d.vertex(f"Cycle time = {b.cycle}", 0, h - ROW_H, w, ROW_H,
                 "rounded=0;html=1;strokeWidth=3;fillColor=none;align=left;spacingLeft=8;fontSize=13;", parent=outer)
    return outer


def _summary(d: Drawio, x, y, m: Metrics, orders_lead: str, qty: str, caption: str):
    hpd = m.hpd
    if orders_lead:
        d.text(f"Orders actual lead time = {orders_lead}", x + 200, y - 36, 260, 26, size=14)
    d.text(caption, x, y - 36, 200, 26, size=14, align="left", extra="fontStyle=1;")
    d.text(f"VA/(VA+NVA) = {m.ratio:.2f}%", x, y + 10, 200, 40, size=14)
    q = f" ({qty})" if qty else ""
    d.vertex(f"Process NVA = {_num(round(m.nva / 60, 2))} hrs / {_num(round(m.nva / 60 / hpd, 2))} days{q}\n"
             f"Material Procurement Time = {_num(round(m.proc / 60 / hpd, 2))} days",
             x + 200, y, 260, 62, "rounded=0;whiteSpace=wrap;html=1;strokeWidth=3;align=left;spacingLeft=6;fontSize=12;")
    d.vertex(f"VA = {_num(round(m.va, 2))} mins ({_num(round(m.va / 60, 2))} hrs)", x + 200, y + 62, 260, 54,
             "rounded=0;whiteSpace=wrap;html=1;strokeWidth=3;align=left;spacingLeft=6;fontSize=14;")
    d.vertex(f"Lead time = {_num(round(_lead(m), 2))} days", x + 10, y + 76, 180, 36,
             BLUE_BOX.replace("align=left", "align=center") + "fontSize=15;")


# ----------------------------------------------------------------------------
# Improvement report (Excel)
# ----------------------------------------------------------------------------

def write_report(inp: VSMInput, now: Metrics, fut: Metrics | None, path: str):
    tp = inp.tp
    fut = fut or now
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Improvement Report"
    thin = Side(style="thin")
    box = Border(left=thin, right=thin, top=thin, bottom=thin)
    green = PatternFill("solid", fgColor="E2EFDA")
    yellow = PatternFill("solid", fgColor="FFFF00")
    bold = Font(bold=True)
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)

    def put(cell, v, b=True, fill=None, font=None, align=None):
        c = ws[cell]
        c.value = v
        if b:
            c.border = box
        if fill:
            c.fill = fill
        if font:
            c.font = font
        c.alignment = align or Alignment(vertical="center", wrap_text=True)
        return c

    unit = _s(inp.get("Unit Name")) or _s(inp.get("Company Name"))
    ws.merge_cells("B2:F2"); put("B2", f"Unit Name : {unit}")
    ws.merge_cells("B3:F3"); put("B3", f"VSM Product Family: {_s(inp.get('Product Family'))}")
    ws.merge_cells("B4:F4"); put("B4", f"VSM Product: {_s(inp.get('Product'))}")

    d = lambda x: round(x, 1)  # noqa: E731
    lt_b, lt_a = _lead(now), _lead(fut)
    put("B6", "VSM", align=center); put("C6", "", align=center)
    put("B7", "Lead Time (Before):"); put("C7", f"{d(lt_b)} days")
    put("B8", "Lead Time (After):"); put("C8", f"{d(lt_a)} days")
    ob = _s(inp.get("Orders Lead Time (Before)")); oa = _s(inp.get("Orders Lead Time (After)"))
    ob_d = tp.minutes(ob, "Orders Lead Time", "day") / (tp.hpd * 60) if ob else None
    oa_d = tp.minutes(oa, "Orders Lead Time", "day") / (tp.hpd * 60) if oa else None
    put("E6", "Orders", fill=yellow, align=center); put("F6", "")
    put("E7", "Lead Time (Before):"); put("F7", f"{d(ob_d)} days" if ob_d is not None else "")
    put("E8", "Lead Time (After):"); put("F8", f"{d(oa_d)} days" if oa_d is not None else "")

    target = float(inp.get("Target Improvement %") or 0)
    for c, v in zip("HIJK", ["Improvement", "in %", "VSM in days", "Orders in days"]):
        put(f"{c}6", v, align=center)
    put("H7", "Target", align=center); put("I7", f"{_num(target)}%", fill=green, align=center)
    put("J7", f"{d(lt_b * target / 100)} days", fill=green, align=center)
    put("K7", f"{d(ob_d * target / 100)} days" if ob_d else "", fill=green, align=center)
    put("H8", "Actual", align=center)
    put("I8", f"{(lt_b - lt_a) / lt_b * 100:.2f}%" if lt_b else "", fill=green, align=center)
    put("J8", f"{d(lt_b - lt_a)} days", fill=green, align=center)
    put("K8", f"{d(ob_d - oa_d)} days" if ob_d is not None and oa_d is not None else "", fill=green, align=center)

    for c, v in zip("MNOP", ["VSM Details", "Before", "After", "Savings"]):
        put(f"{c}2", v, font=bold, align=center)
    hpd = tp.hpd
    rows = [
        ("Order-material receipt", f"{d(now.proc / 60 / hpd)} days", f"{d(fut.proc / 60 / hpd)} days",
         f"{d((now.proc - fut.proc) / 60 / hpd)} days"),
        ("VA", f"{now.va / 60:.2f} hrs", f"{fut.va / 60:.2f} hrs", f"{(now.va - fut.va) / 60:.2f} hrs"),
        ("NVA", f"{now.nva / 60:.2f} hrs", f"{fut.nva / 60:.2f} hrs", f"{(now.nva - fut.nva) / 60:.2f} hrs"),
        ("VA/(VA+NVA)", f"{now.ratio:.2f}%", f"{fut.ratio:.2f}%", "-"),
        ("Throughput time", f"{d(now.throughput_days)} days", f"{d(fut.throughput_days)} days",
         f"{d(now.throughput_days - fut.throughput_days)} days"),
        ("Lead Time", f"{d(lt_b)} days", f"{d(lt_a)} days", f"{d(lt_b - lt_a)} days"),
    ]
    for i, row in enumerate(rows):
        for c, v in zip("MNOP", row):
            put(f"{c}{3 + i}", v, fill=green if c != "M" and i >= 4 else None, align=center)

    ws.merge_cells("B10:P10")
    put("B10", "Note : Following are the actions proposed for reducing the lead time.", b=False)
    hdr = 12
    for c, v in zip(["A", "B", "M", "N", "O", "P"], ["Sr. No", "Actions Taken", "Old Time", "Proposed Time",
                                                      "Saving", "% Saving"]):
        put(f"{c}{hdr}", v, align=center if c != "B" else None)
    ws.merge_cells(f"B{hdr}:L{hdr}")
    total = 0.0
    for i, (sr, act, old, new) in enumerate(inp.actions):
        r = hdr + 1 + i
        o = tp.minutes(old, "Action old time", "day") if old else 0
        n = tp.minutes(new, "Action proposed time", "day") if new else 0
        sav = o - n
        total += sav
        ws.merge_cells(f"B{r}:L{r}")
        put(f"A{r}", sr or i + 1, align=center)
        put(f"B{r}", act)
        put(f"M{r}", old, align=center)
        put(f"N{r}", new, align=center)
        put(f"O{r}", _fmt_span(sav, hpd), fill=green, align=center)
        put(f"P{r}", f"{sav / o * 100:.0f}%" if o else "", fill=green, align=center)
        ws.row_dimensions[r].height = 15 * max(2, _wrap_lines(act, 700, 7))
    if inp.actions:
        put(f"O{hdr - 1}", _fmt_span(total, hpd), b=False, align=center)

    widths = {"A": 7, "B": 22, "C": 11, "D": 3, "E": 20, "F": 11, "G": 3, "H": 12, "I": 9, "J": 11, "K": 12,
              "L": 3, "M": 22, "N": 13, "O": 12, "P": 11}
    for k, v in widths.items():
        ws.column_dimensions[k].width = v
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    wb.save(path)


def _fmt_span(m: float, hpd: float) -> str:
    if abs(m) >= hpd * 60:
        return f"{_num(round(m / 60 / hpd, 2))} days"
    return fmt_min(m)


# ----------------------------------------------------------------------------
# Template workbook
# ----------------------------------------------------------------------------

HDR_FILL = PatternFill("solid", fgColor="1F4E78")
HDR_FONT = Font(bold=True, color="FFFFFF")
HELP_FONT = Font(italic=True, color="7F7F7F", size=9)


def _header(ws, cols):
    for i, (h, w, tip) in enumerate(cols, start=1):
        c = ws.cell(row=1, column=i, value=h)
        c.fill, c.font = HDR_FILL, HDR_FONT
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        if tip:
            from openpyxl.comments import Comment
            c.comment = Comment(tip, "VSM Generator", width=260, height=90)
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w
    ws.freeze_panes = "A2"
    ws.row_dimensions[1].height = 32


def write_template(path: str, settings: dict | None = None, processes: list | None = None,
                   info: list | None = None, actions: list | None = None):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Settings"
    for i, (h, w) in enumerate([("Setting", 32), ("Value", 46), ("What it does", 80)], start=1):
        c = ws.cell(row=1, column=i, value=h)
        c.fill, c.font = HDR_FILL, HDR_FONT
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w
    ws.freeze_panes = "A2"
    settings = settings or {}
    for r, (k, default, desc) in enumerate(SETTINGS_SPEC, start=2):
        ws.cell(row=r, column=1, value=k).font = Font(bold=True)
        v = settings.get(k, default)
        c = ws.cell(row=r, column=2, value=v)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        ws.cell(row=r, column=3, value=desc).font = HELP_FONT

    ws = wb.create_sheet("Processes")
    _header(ws, PROCESS_COLUMNS)
    sample = processes or [
        {"ID": "P1", "Row": 1, "Process Name": "Material Inspection", "Operator Label": "Engineers",
         "Operators": 2, "Cycle Time": "60 mins", "Processing Type": "Sample", "VA Time": "10 hrs",
         "Inventory Text": "0", "Wait After": "24 hrs"},
        {"ID": "P2", "Row": 1, "Process Name": "Machining", "Box Note": "CNC lathe", "Operators": 1,
         "Cycle Time": "5 mins/No", "CO Time": "30 mins", "Uptime": "95%", "Processing Type": "Sequential",
         "Inventory Text": "100 Nos\n14 hrs - waiting", "Wait After": "14 hrs",
         "Kaizen": "Reduce changeover with SMED", "Future Wait After": "6 hrs"},
        {"ID": "P3", "Row": 1, "Process Name": "Dispatch", "Operators": 1, "Cycle Time": "60 mins",
         "CO Time": "NA", "Hide Rows": "Processing Type"},
    ]
    names = [h for h, _, _ in PROCESS_COLUMNS]
    for r, row in enumerate(sample, start=2):
        for c, h in enumerate(names, start=1):
            v = row.get(h)
            if v not in (None, ""):
                ws.cell(row=r, column=c, value=v).alignment = Alignment(wrap_text=True, vertical="top")
    last = max(200, len(sample) + 50)
    for col_name, opts in (("Inventory", '"Y,N"'), ("In Totals", '"Y,N"'), ("Kaizen Position", '"Box,After"')):
        letter = openpyxl.utils.get_column_letter(names.index(col_name) + 1)
        dv = DataValidation(type="list", formula1=opts, allow_blank=True)
        ws.add_data_validation(dv)
        dv.add(f"{letter}2:{letter}{last}")

    ws = wb.create_sheet("InfoFlow")
    _header(ws, INFOFLOW_COLUMNS)
    info = info or [
        {"Order": 1, "Name": "Order receipt and entry in ERP", "Cycle Time": "1 day"},
        {"Order": 2, "Name": "MRP Run and Raising P.O.", "Detail": "Material availability check, auto indent generation",
         "Cycle Time": "1 day"},
        {"Order": 3, "Name": "P.O. Approval", "Cycle Time": "1 day"},
        {"Order": 4, "Name": "Production Planning and Control", "Position": "Below"},
    ]
    inames = [h for h, _, _ in INFOFLOW_COLUMNS]
    for r, row in enumerate(info, start=2):
        for c, h in enumerate(inames, start=1):
            if row.get(h) not in (None, ""):
                ws.cell(row=r, column=c, value=row.get(h)).alignment = Alignment(wrap_text=True, vertical="top")
    dv = DataValidation(type="list", formula1='"Main,Below"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add("E2:E50")

    ws = wb.create_sheet("Actions")
    _header(ws, ACTION_COLUMNS)
    anames = [h for h, _, _ in ACTION_COLUMNS]
    for r, row in enumerate(actions or [], start=2):
        for c, h in enumerate(anames, start=1):
            if row.get(h) not in (None, ""):
                ws.cell(row=r, column=c, value=row.get(h)).alignment = Alignment(wrap_text=True, vertical="top")

    ws = wb.create_sheet("Help")
    ws.column_dimensions["A"].width = 120
    for r, line in enumerate(HELP_TEXT.strip("\n").split("\n"), start=1):
        c = ws.cell(row=r, column=1, value=line)
        if line and not line.startswith(" ") and line.isupper():
            c.font = Font(bold=True)
    wb.save(path)


HELP_TEXT = """
HOW TO USE
1. Fill the Settings sheet (title, customer, supplier, procurement time).
2. Fill one row per process in the Processes sheet, in flow order.
3. Fill the InfoFlow sheet (order receipt, MRP, PO approval, PPC ...).
4. Optional: list improvement actions in the Actions sheet.
5. Run:  python vsm.py build <this file>.xlsx   (or drag the file onto run_vsm.bat)
6. Open the .drawio file in draw.io (app.diagrams.net or draw.io desktop). Export to PDF/PNG from there.

ROWS AND FLOW
 - Row 1 is the top production row. Use Row 2, 3 ... for parallel sub-assembly lines.
 - Each process flows to the next process with the same Row lower down in the sheet.
 - Use 'Feeds Into' to split or merge lines, e.g. Material Issue -> 'P3, P13' feeds both rows,
   and the last process of row 2 -> 'P14' merges it into the assembly on row 1.
 - Type 'None' in Feeds Into to stop the flow at a process.
 - Columns are worked out automatically from the flow, so boxes always line up.

TIMELINE AND TOTALS
 - The bottom of each step on the timeline is 'VA Time' (blank = the Cycle Time).
 - The top of each step after a box is 'Wait After' (NVA).
 - Material Procurement Time from Settings is drawn at the start of the first row.
 - Totals add up VA and Wait After for every process with In Totals = Y.
   Set In Totals = N for parallel lines that are not on the critical path.
 - Lead time = Material Procurement Time + (VA + NVA) converted to days with Hours Per Day.
 - Any total can be replaced with the Override settings.

FUTURE STATE / IMPROVEMENTS
 - Fill 'Future VA Time' / 'Future Wait After' only where the improvement changes the time,
   and 'Future Material Procurement Time' in Settings.
 - A second 'After improvement' summary box and an improvement report workbook are produced.

EXCEPTIONS (the template stays standard, these change one box only)
 - Operator Label : rename the first data row (e.g. Engineers).
 - Hide Rows      : drop standard rows, e.g. 'Uptime, Processing Type' or 'All'.
 - Extra Rows     : add rows, separated by |  e.g. 'Cleaning time - 30 mins | Temp - 120 C'.
 - Box Note       : free text inside the box (machine, list of sub-steps, bullets).
 - Inventory = N  : no triangle after the process.
 - Kaizen Position: Box (over the box) or After (over the waiting gap after it).
 - Box Colour     : highlight a box, e.g. #FFF2CC for the bottleneck.
 - Labels for all six standard rows can be renamed for the whole map in Settings.
 - Anything else: open the .drawio file and move/edit it by hand. Arrows stay attached.
"""


# ----------------------------------------------------------------------------
# CLI
# ----------------------------------------------------------------------------

def _drawio_cli():
    for name in ("drawio", "draw.io"):
        p = shutil.which(name)
        if p:
            return p
    for p in (r"C:\Program Files\draw.io\draw.io.exe", "/Applications/draw.io.app/Contents/MacOS/draw.io"):
        if os.path.exists(p):
            return p
    return None


def cmd_build(args):
    inp = VSMInput(args.input)
    xml, metrics = render(inp)
    out = args.output or os.path.splitext(args.input)[0] + ".drawio"
    with open(out, "w", encoding="utf-8") as f:
        f.write(xml)
    print(f"VSM written to      {out}")
    now, fut = metrics["now"], metrics["future"]
    print(f"  VA  = {_num(round(now.va, 2))} mins   NVA = {_num(round(now.nva / 60, 2))} hrs   "
          f"VA/(VA+NVA) = {now.ratio:.2f}%   Lead time = {_lead(now):.2f} days")
    if fut:
        print(f"  After improvement: NVA = {_num(round(fut.nva / 60, 2))} hrs   "
              f"VA/(VA+NVA) = {fut.ratio:.2f}%   Lead time = {_lead(fut):.2f} days")
    if fut or inp.actions:
        rep = os.path.splitext(out)[0] + "_report.xlsx"
        write_report(inp, now, fut, rep)
        print(f"Improvement report  {rep}")
    for w in dict.fromkeys(inp.tp.warnings):
        print("  warning:", w)
    if args.pdf or args.png:
        cli = _drawio_cli()
        if not cli:
            print("draw.io desktop was not found, so no PDF/PNG was exported. Open the .drawio file and use "
                  "File > Export as.")
            return
        for fmt, on in (("pdf", args.pdf), ("png", args.png)):
            if on:
                target = os.path.splitext(out)[0] + "." + fmt
                extra = ["--scale", "2"] if fmt == "png" else ["--crop"]
                subprocess.run([cli, "-x", "-f", fmt, *extra, "-o", target, out], check=False)
                print(f"Exported            {target}")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Generate a Value Stream Map (draw.io) from an Excel data sheet.")
    sub = ap.add_subparsers(dest="cmd")
    t = sub.add_parser("template", help="create a blank input workbook")
    t.add_argument("output", nargs="?", default="vsm_input.xlsx")
    b = sub.add_parser("build", help="build the VSM from a filled workbook")
    b.add_argument("input")
    b.add_argument("-o", "--output", help="output .drawio path (default: next to the input)")
    b.add_argument("--pdf", action="store_true", help="also export PDF (needs draw.io desktop)")
    b.add_argument("--png", action="store_true", help="also export PNG (needs draw.io desktop)")
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0].lower().endswith((".xlsx", ".xlsm")):
        argv = ["build", *argv]          # allow: python vsm.py file.xlsx
    args = ap.parse_args(argv)
    if args.cmd == "template":
        write_template(args.output)
        print(f"Template written to {args.output}")
    elif args.cmd == "build":
        cmd_build(args)
    else:
        ap.print_help()


if __name__ == "__main__":
    main()
