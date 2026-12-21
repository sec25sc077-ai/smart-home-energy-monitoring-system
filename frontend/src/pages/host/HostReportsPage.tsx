import { Download, FileSpreadsheet, FileText, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import DateFilter, { rangeParams, type RangeState } from "../../components/DateFilter";
import { Alert, Button, Field, PageHeader, SectionCard, Select } from "../../components/ui";
import { downloadFile, useFetch } from "../../hooks/useApi";
import type { HouseholdRow } from "../../lib/types";

export default function HostReportsPage() {
  const [range, setRange] = useState<RangeState>({ range: "30d" });
  const [householdId, setHouseholdId] = useState("");
  const [downloading, setDownloading] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data } = useFetch<{ households: HouseholdRow[] }>("/host/households");
  const households = data?.households || [];
  const params = useMemo(() => rangeParams(range), [range]);

  const exportReport = async (format: "csv" | "pdf") => {
    setError(null); setFeedback(null); setDownloading(format);
    try {
      const query: Record<string, string | undefined> = { format, ...params };
      if (householdId) query.household_id = householdId;
      const scope = householdId ? households.find((h) => String(h.id) === householdId)?.name || `household-${householdId}` : "all households";
      await downloadFile("/host/reports", query, `energy-report.${format}`);
      setFeedback(`${format.toUpperCase()} report generated for ${scope}. The export was recorded in the audit log.`);
    } catch (err) {
      setError((err as Error).message || "Could not generate the report.");
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Reports"
        subtitle="Generate evidence-ready CSV and PDF reports for one household or every household on the platform. Every export is audited."
      />

      {feedback && <Alert tone="ok" title="Report downloaded">{feedback}</Alert>}
      {error && <Alert tone="crit" title="Report failed">{error}</Alert>}

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <SectionCard title="Generate a report" subtitle="Choose the scope and period, then download CSV (for spreadsheets) or PDF (for printing and submission).">
          <div className="space-y-5">
            <Field label="Scope" htmlFor="rep-household" hint="Leave as “All households” for a multi-household report with one summary row per household plus per-room readings.">
              <Select id="rep-household" value={householdId} onChange={(e) => setHouseholdId(e.target.value)}>
                <option value="">All households ({households.length})</option>
                {households.map((h) => <option key={h.id} value={h.id}>{h.name}{h.is_active ? "" : " (inactive)"}</option>)}
              </Select>
            </Field>

            <div>
              <p className="label">Period</p>
              <DateFilter value={range} onChange={setRange} />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button icon={FileSpreadsheet} loading={downloading === "csv"} onClick={() => void exportReport("csv")}>{downloading === "csv" ? "Generating CSV…" : "Download CSV report"}</Button>
              <Button variant="secondary" icon={FileText} loading={downloading === "pdf"} onClick={() => void exportReport("pdf")}>{downloading === "pdf" ? "Generating PDF…" : "Download PDF report"}</Button>
            </div>
          </div>
        </SectionCard>

        <SectionCard title="What is inside a report" subtitle="No fabricated values: empty ranges produce a report that says so.">
          <ul className="space-y-2.5 text-sm text-paper/90">
            {[
              "Report header with scope, selected period and generation timestamp.",
              "Per-household summary: room-level energy (kWh), estimated cost, main meter energy and the measurement difference.",
              "Per-room breakdown: energy, cost, share of household total, today and month values.",
              "Wastage events in the period: room, severity, trigger, reason, estimated wasted kWh and cost, status.",
              "Forecast summary: next-day and next-30-day predictions with model method and holdout metrics where available.",
              "DEMO DATA markers so simulated readings are never mistaken for hardware measurements.",
            ].map((line) => (
              <li key={line} className="flex items-start gap-2.5"><ShieldCheck size={15} className="mt-0.5 shrink-0 text-cyan" /> {line}</li>
            ))}
          </ul>
          <div className="mt-4 rounded-xl border border-ice/10 bg-void/40 p-3.5 text-[11px] leading-relaxed text-muted">
            <Download size={14} className="mb-1 text-ice" /> Files are generated on the server from stored readings, streamed to your browser with an authenticated request, and never stored on a public URL.
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
