"""CSV and PDF report generation."""
from __future__ import annotations

import csv
import io
from datetime import datetime
from typing import Any

from fpdf import FPDF
from sqlalchemy.orm import Session

from app.models import EnergyReading, Household, WastageEvent
from app.services import analytics
from app.services.analytics import resolve_range


def _household_rows(db: Session, household: Household, start: datetime, end: datetime) -> list[dict[str, Any]]:
    tariff = household.settings.tariff_rate if household.settings else 7.5
    series = analytics.daily_series(db, household.id, start, end, include_main=True)
    day = analytics.func.date(WastageEvent.detected_at)
    w_rows = {
        str(d)[:10]: (int(c), float(cost or 0.0))
        for d, c, cost in db.query(day.label("d"), analytics.func.count(WastageEvent.id), analytics.func.coalesce(analytics.func.sum(WastageEvent.estimated_cost), 0.0))
        .filter(WastageEvent.household_id == household.id, WastageEvent.detected_at >= start, WastageEvent.detected_at <= end)
        .group_by(day)
        .all()
    }
    rows = []
    for point in series:
        count, w_cost = w_rows.get(point["date"], (0, 0.0))
        rows.append(
            {
                "household": household.name,
                "date": point["date"],
                "rooms_kwh": round(point["kwh"], 4),
                "main_meter_kwh": round(point["main_kwh"] or 0.0, 4),
                "difference_kwh": round((point["main_kwh"] or 0.0) - point["kwh"], 4) if point["main_kwh"] else 0.0,
                "estimated_cost": round(point["kwh"] * tariff, 2),
                "wastage_events": count,
                "wastage_estimated_cost": round(w_cost, 2),
            }
        )
    return rows


def build_report_rows(db: Session, households: list[Household], range_key: str | None, date_from: str | None, date_to: str | None) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    rng = resolve_range(range_key, date_from, date_to)
    rows: list[dict[str, Any]] = []
    summary: list[dict[str, Any]] = []
    for household in households:
        h_rows = _household_rows(db, household, rng["start"], rng["end"])
        rows.extend(h_rows)
        rooms_total = sum(r["rooms_kwh"] for r in h_rows)
        main_total = sum(r["main_meter_kwh"] for r in h_rows)
        events = sum(r["wastage_events"] for r in h_rows)
        wasted_cost = sum(r["wastage_estimated_cost"] for r in h_rows)
        tariff = household.settings.tariff_rate if household.settings else 7.5
        summary.append(
            {
                "household_id": household.id,
                "household": household.name,
                "address": household.address,
                "is_demo": household.is_demo,
                "rooms_kwh": round(rooms_total, 4),
                "main_meter_kwh": round(main_total, 4),
                "difference_kwh": round(main_total - rooms_total, 4),
                "estimated_cost": round(rooms_total * tariff, 2),
                "wastage_events": events,
                "wastage_estimated_cost": round(wasted_cost, 2),
                "tariff_rate": tariff,
                "currency": household.settings.currency if household.settings else "INR",
            }
        )
    meta = {
        "range": {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in rng.items()},
        "generated_at": datetime.utcnow().isoformat() + "Z",
        "summary": summary,
    }
    return rows, meta


def export_csv(db: Session, households: list[Household], range_key: str | None, date_from: str | None, date_to: str | None) -> str:
    rows, meta = build_report_rows(db, households, range_key, date_from, date_to)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["Smart Home Energy Monitoring - Energy Report"])
    writer.writerow(["Range", meta["range"]["label"], meta["range"]["date_from"], "to", meta["range"]["date_to"]])
    writer.writerow(["Generated at (UTC)", meta["generated_at"]])
    writer.writerow([])
    writer.writerow(["Household", "Date", "Rooms kWh", "Main Meter kWh", "Difference kWh", "Estimated Cost", "Wastage Events", "Wastage Est. Cost"])
    for row in rows:
        writer.writerow([row["household"], row["date"], row["rooms_kwh"], row["main_meter_kwh"], row["difference_kwh"], row["estimated_cost"], row["wastage_events"], row["wastage_estimated_cost"]])
    writer.writerow([])
    writer.writerow(["Summary"])
    writer.writerow(["Household", "Rooms kWh", "Main Meter kWh", "Difference kWh", "Estimated Cost", "Currency", "Wastage Events", "Wastage Est. Cost", "Data type"])
    for item in meta["summary"]:
        writer.writerow([item["household"], item["rooms_kwh"], item["main_meter_kwh"], item["difference_kwh"], item["estimated_cost"], item["currency"], item["wastage_events"], item["wastage_estimated_cost"], "DEMO DATA" if item["is_demo"] else "Mixed / hardware"])
    writer.writerow([])
    writer.writerow(["Note", "Simulated rows are labelled DEMO DATA. Difference = main meter minus sum of room monitors; it is shown, not hidden."])
    return buffer.getvalue()


class _ReportPDF(FPDF):
    def header(self) -> None:  # noqa: D401
        self.set_fill_color(11, 20, 38)
        self.rect(0, 0, 210, 18, style="F")
        self.set_text_color(248, 250, 252)
        self.set_font("Helvetica", "B", 12)
        self.set_xy(10, 5)
        self.cell(120, 8, "Smart Home Energy Monitoring")
        self.set_font("Helvetica", "", 8)
        self.set_text_color(115, 191, 255)
        self.cell(0, 8, "Energy Report", align="R")
        self.set_text_color(30, 41, 59)
        self.ln(14)


def _pdf_safe(text: Any) -> str:
    return str(text).encode("latin-1", "replace").decode("latin-1")


def export_pdf(db: Session, households: list[Household], range_key: str | None, date_from: str | None, date_to: str | None) -> bytes:
    rows, meta = build_report_rows(db, households, range_key, date_from, date_to)
    pdf = _ReportPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 9, "Smart Home Energy Report", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(71, 85, 105)
    pdf.cell(0, 5, _pdf_safe(f"Range: {meta['range']['label']} ({meta['range']['date_from']} to {meta['range']['date_to']})"), new_x="LMARGIN", new_y="NEXT")
    pdf.cell(0, 5, _pdf_safe(f"Generated at (UTC): {meta['generated_at']}"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(3)

    # Summary table
    pdf.set_text_color(11, 20, 38)
    pdf.set_font("Helvetica", "B", 11)
    pdf.cell(0, 7, "Household summary", new_x="LMARGIN", new_y="NEXT")
    headers = ["Household", "Rooms kWh", "Main kWh", "Diff kWh", "Cost", "Events"]
    widths = [58, 25, 25, 25, 27, 20]
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_fill_color(22, 119, 255)
    pdf.set_text_color(255, 255, 255)
    for header, width in zip(headers, widths):
        pdf.cell(width, 7, header, border=0, fill=True, align="L" if header == "Household" else "R")
    pdf.ln()
    pdf.set_font("Helvetica", "", 8.5)
    pdf.set_text_color(30, 41, 59)
    for index, item in enumerate(meta["summary"]):
        pdf.set_fill_color(241, 245, 249) if index % 2 == 0 else pdf.set_fill_color(255, 255, 255)
        values = [item["household"][:34], f"{item['rooms_kwh']:.2f}", f"{item['main_meter_kwh']:.2f}", f"{item['difference_kwh']:.2f}", f"{item['currency']} {item['estimated_cost']:.2f}", str(item["wastage_events"])]
        for value, width in zip(values, widths):
            pdf.cell(width, 6, _pdf_safe(value), border=0, fill=True, align="L" if value == values[0] else "R")
        pdf.ln()
    pdf.ln(3)

    # Per-household daily details
    for household in households:
        h_rows = [r for r in rows if r["household"] == household.name]
        pdf.set_font("Helvetica", "B", 11)
        pdf.set_text_color(11, 20, 38)
        pdf.cell(0, 7, _pdf_safe(f"Daily detail - {household.name}" + (" (DEMO DATA)" if household.is_demo else "")), new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "B", 8)
        pdf.set_fill_color(16, 31, 56)
        pdf.set_text_color(255, 255, 255)
        detail_headers = ["Date", "Rooms kWh", "Main kWh", "Diff kWh", "Est. Cost", "Waste events"]
        detail_widths = [34, 30, 30, 30, 32, 30]
        for header, width in zip(detail_headers, detail_widths):
            pdf.cell(width, 6, header, fill=True, align="L" if header == "Date" else "R")
        pdf.ln()
        pdf.set_font("Helvetica", "", 8)
        pdf.set_text_color(30, 41, 59)
        for index, row in enumerate(h_rows):
            pdf.set_fill_color(241, 245, 249) if index % 2 == 0 else pdf.set_fill_color(255, 255, 255)
            values = [row["date"], f"{row['rooms_kwh']:.2f}", f"{row['main_meter_kwh']:.2f}", f"{row['difference_kwh']:.2f}", f"{row['estimated_cost']:.2f}", str(row["wastage_events"])]
            for value, width in zip(values, detail_widths):
                pdf.cell(width, 5.5, _pdf_safe(value), fill=True, align="L" if value == values[0] else "R")
            pdf.ln()
            if pdf.get_y() > 268:
                pdf.add_page()
        pdf.ln(3)

    pdf.set_font("Helvetica", "I", 8)
    pdf.set_text_color(100, 116, 139)
    pdf.multi_cell(0, 4.5, "Notes: Simulated readings and events are labelled DEMO DATA (is_demo=True). Estimated cost = monitored kWh x household tariff. Difference = main EB meter minus the sum of room-level monitors and is shown, not hidden. Savings and forecasts are estimates, not guarantees.")
    return bytes(pdf.output())
