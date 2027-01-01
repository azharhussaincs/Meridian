"""PDF assessment report built from stored values only."""

import io
from datetime import timedelta
from html import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.ml.features import UNITS, display
from app.models import Assessment, LLMSummary, Patient, utcnow

NAVY, LINE, MUTED = colors.HexColor("#12263f"), colors.HexColor("#d5dce4"), colors.HexColor("#5b6875")


def assessment_pdf(a: Assessment, patient: Patient, summary: LLMSummary | None) -> bytes:
    base = getSampleStyleSheet()
    body = ParagraphStyle("b", parent=base["BodyText"], fontSize=9, leading=13)
    small = ParagraphStyle("s", parent=body, fontSize=7.5, leading=10, textColor=MUTED)
    h1 = ParagraphStyle("h1", parent=body, fontName="Helvetica-Bold", fontSize=16, leading=20, textColor=NAVY)
    h2 = ParagraphStyle("h2", parent=h1, fontSize=11, leading=15, spaceBefore=10, spaceAfter=4)

    def para(text: object, style: ParagraphStyle = body) -> Paragraph:
        # The built-in PDF fonts lack a few glyphs used in the record.
        return Paragraph(escape(str(text)).replace("−", "-"), style)

    def grid(rows: list[list[object]], widths: list[float]) -> Table:
        table = Table([[para(c) for c in r] for r in rows], [w * mm for w in widths], hAlign="LEFT")
        table.setStyle(TableStyle([
            ("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ]))  # fmt: skip
        return table

    p = a.prediction
    story: list = [
        para("Clinical risk assessment", h1),
        para("Synthetic demonstration record. Research prototype for decision support. Not a medical device and not clinically validated. A qualified clinician must review this assessment.", small),
        Spacer(1, 6),
        grid([
            ["Patient", f"{patient.full_name} ({patient.mrn})"],
            ["Born / sex", f"{patient.birth_date:%d %b %Y} / {patient.sex}"],
            ["Prediction window", f"{a.index_time:%d %b %Y %H:%M} to {a.index_time + timedelta(hours=48):%d %b %Y %H:%M} UTC"],
            ["Assessment run", f"{a.created_at:%d %b %Y %H:%M} UTC by {a.created_by.full_name if a.created_by else 'system'}"],
        ], [40, 130]),
        para("Model output", h2),
        grid([
            ["Predicted outcome", p.model_version.outcome],
            ["Predicted probability", f"{p.probability:.1%} (range across retrained models {p.interval_low:.1%} to {p.interval_high:.1%})"],
            ["Risk category", p.category.capitalize()],
            ["NEWS2", f"{a.news2['total']} ({a.news2['band']})" if a.news2 else "Not available: incomplete vital signs"],
            ["Data completeness", f"{a.data_completeness:.0%}"],
            ["Review priority", f"{'Higher' if a.review_priority == 'urgent' else a.review_priority.capitalize()}. {'; '.join(a.priority_reasons)}"],
            ["Model", f"{p.model_version.version} ({p.model_version.algorithm.replace('_', ' ')})"],
        ], [40, 130]),
        para("Largest contributions to this prediction", h2),
        para("Statistical associations learned from synthetic data. They do not show cause.", small),
        grid([["Factor", "Value", "Effect on estimate"]] + [
            [c["label"], "Missing" if c["value"] is None else display(c["value"], UNITS.get(c["feature"])),
             f"{'Raises' if c['contribution'] > 0 else 'Lowers'} ({c['contribution']:+.2f} {p.contribution_unit})"]
            for c in p.contributions[:8]
        ], [70, 45, 55]),
    ]  # fmt: skip
    if a.evidence:
        story += [
            para("Supporting observations", h2),
            grid([[e.title, e.excerpt] for e in a.evidence], [60, 110]),
        ]
    if a.missing_information or a.uncertainty_notes:
        story.append(para("Missing information and uncertainty", h2))
        if a.missing_information:
            story.append(para("Missing: " + ", ".join(a.missing_information)))
        story += [para(n) for n in a.uncertainty_notes]
    if summary and summary.output:
        out = summary.output
        written = "Written by" if out["generation"]["mode"] == "generative" else "Record excerpts selected by"
        story += [
            para("Summary", h2),
            para(
                f"{written} {summary.provider} / {summary.model}. Labels refer to the source list below.",
                small,
            ),
            *[
                para(f"{s['text']} [{', '.join(s['evidence_ids'])}]")
                for s in out["overview"] + out["identified_risk_factors"]
            ],
            para("Sources", h2),
            *[para(f"{e['label']}: {e['title']}", small) for e in out["supporting_evidence"]],
        ]
    review = "Awaiting clinical review"
    if a.reviewed_by:
        review = f"{a.review_status.replace('_', ' ').capitalize()} by {a.reviewed_by.full_name}, {a.reviewed_at:%d %b %Y %H:%M} UTC"
    story.append(KeepTogether([para("Clinical review", h2), para(review), para(a.review_note or "")]))

    def footer(canvas, doc) -> None:
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(MUTED)
        canvas.drawString(
            20 * mm,
            10 * mm,
            f"Synthetic data. Assessment {a.id}. Generated {utcnow():%Y-%m-%d %H:%M} UTC. Page {doc.page}",
        )

    buffer = io.BytesIO()
    SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        topMargin=16 * mm,
        bottomMargin=18 * mm,
        title="Clinical risk assessment",
    ).build(story, onFirstPage=footer, onLaterPages=footer)
    return buffer.getvalue()
