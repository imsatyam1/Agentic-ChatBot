import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

REPORTS_DIR = Path("storages/reports")
_VALID_REPORT_ID_RE = re.compile(r"^rep_[a-f0-9]{12}$")


def _set_cell_shading(cell, fill_hex: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill_hex)
    tc_pr.append(shd)


def _set_cell_margins(cell, top=90, bottom=90, left=130, right=130) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = OxmlElement("w:tcMar")
    for side, val in (("top", top), ("bottom", bottom), ("left", left), ("right", right)):
        node = OxmlElement(f"w:{side}")
        node.set(qn("w:w"), str(val))
        node.set(qn("w:type"), "dxa")
        tc_mar.append(node)
    tc_pr.append(tc_mar)


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", value.strip().lower()).strip("_")
    return slug[:48] or "analytics_report"


def _add_styled_table(
    doc: Document,
    headers: list[str],
    rows: list[list[Any]],
) -> None:
    if not headers:
        return

    table = doc.add_table(rows=1 + len(rows), cols=len(headers))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.style = "Table Grid"

    for idx, header in enumerate(headers):
        cell = table.rows[0].cells[idx]
        _set_cell_shading(cell, "1E3A8A")
        _set_cell_margins(cell)
        p = cell.paragraphs[0]
        p.paragraph_format.space_before = Pt(2)
        p.paragraph_format.space_after = Pt(2)
        run = p.add_run(str(header))
        run.bold = True
        run.font.size = Pt(9.5)
        run.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)

    for r_idx, row in enumerate(rows):
        bg = "F8FAFC" if r_idx % 2 == 1 else "FFFFFF"
        for c_idx in range(len(headers)):
            cell = table.rows[r_idx + 1].cells[c_idx]
            _set_cell_shading(cell, bg)
            _set_cell_margins(cell)
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            val = row[c_idx] if c_idx < len(row) else ""
            run = p.add_run("" if val is None else str(val))
            run.font.size = Pt(9)
            run.font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)

    doc.add_paragraph()


def create_docx_report(
    *,
    title: str,
    executive_summary: str,
    kpis: list[dict[str, Any]] | None = None,
    sections: list[dict[str, Any]] | None = None,
    tables: list[dict[str, Any]] | None = None,
    sql_queries: list[str] | None = None,
    connection_label: str = "",
    thread_id: str = "",
) -> dict[str, Any]:
    """Build a formatted .docx analytics report and return metadata + download URL."""
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    report_id = f"rep_{uuid.uuid4().hex[:12]}"
    created_at = datetime.now(timezone.utc)
    filename = f"{_slugify(title)}.docx"
    output_path = REPORTS_DIR / f"{report_id}.docx"

    doc = Document()
    for section in doc.sections:
        section.top_margin = Inches(0.8)
        section.bottom_margin = Inches(0.8)
        section.left_margin = Inches(0.85)
        section.right_margin = Inches(0.85)

    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)

    # Header block
    title_p = doc.add_paragraph()
    title_p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    title_run = title_p.add_run(title.strip() or "Business Analytics Report")
    title_run.bold = True
    title_run.font.size = Pt(20)
    title_run.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)

    meta_parts = [f"Generated: {created_at.strftime('%Y-%m-%d %H:%M UTC')}"]
    if connection_label:
        meta_parts.append(f"Data Source: {connection_label}")
    if thread_id:
        meta_parts.append(f"Thread: {thread_id}")

    meta_p = doc.add_paragraph()
    meta_run = meta_p.add_run("  |  ".join(meta_parts))
    meta_run.font.size = Pt(9.5)
    meta_run.font.color.rgb = RGBColor(0x64, 0x74, 0x8B)

    # Executive Summary
    h_exec = doc.add_heading("Executive Summary", level=1)
    for r in h_exec.runs:
        r.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
    doc.add_paragraph(executive_summary.strip())

    # KPI Summary Table
    if kpis:
        h_kpi = doc.add_heading("Key Performance Indicators", level=1)
        for r in h_kpi.runs:
            r.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
        kpi_rows = [
            [
                str(k.get("label", "")),
                str(k.get("value", "")),
                str(k.get("delta", "") or k.get("note", "")),
            ]
            for k in kpis
        ]
        _add_styled_table(doc, ["Metric", "Value", "Context / Change"], kpi_rows)

    # Narrative Sections
    if sections:
        for sec in sections:
            heading = str(sec.get("heading", "Analysis")).strip()
            body = str(sec.get("body", "")).strip()
            bullets = sec.get("bullets") or []
            h = doc.add_heading(heading, level=1)
            for r in h.runs:
                r.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
            if body:
                doc.add_paragraph(body)
            for bullet in bullets:
                bp = doc.add_paragraph(style="List Bullet")
                bp.add_run(str(bullet))

    # Data Tables
    if tables:
        for tbl in tables:
            tbl_title = str(tbl.get("title", "")).strip()
            columns = [str(c) for c in (tbl.get("columns") or [])]
            rows = tbl.get("rows") or []
            if tbl_title:
                h = doc.add_heading(tbl_title, level=2)
                for r in h.runs:
                    r.font.color.rgb = RGBColor(0x1E, 0x40, 0xAF)
            _add_styled_table(doc, columns, rows)

    # SQL Appendix
    if sql_queries:
        h_sql = doc.add_heading("SQL Methodology Appendix", level=1)
        for r in h_sql.runs:
            r.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
        for idx, query in enumerate(sql_queries, start=1):
            qp_lbl = doc.add_paragraph()
            r_lbl = qp_lbl.add_run(f"Query {idx}:")
            r_lbl.bold = True
            r_lbl.font.size = Pt(9.5)

            qp = doc.add_paragraph()
            qp.paragraph_format.left_indent = Inches(0.2)
            r_code = qp.add_run(str(query).strip())
            r_code.font.name = "Consolas"
            r_code.font.size = Pt(9)
            r_code.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)

    doc.save(str(output_path))

    return {
        "__type": "report",
        "report_id": report_id,
        "title": title,
        "filename": filename,
        "download_url": f"/api/v1/reports/{report_id}/download?filename={filename}",
        "created_at": created_at.isoformat(),
    }


def resolve_report_path(report_id: str) -> Path:
    """Validate report_id format and return path if present."""
    if not _VALID_REPORT_ID_RE.match(report_id):
        raise ValueError("Invalid report identifier.")
    path = (REPORTS_DIR / f"{report_id}.docx").resolve()
    if path.parent != REPORTS_DIR.resolve() or not path.exists():
        raise FileNotFoundError(f"Report '{report_id}' not found.")
    return path
