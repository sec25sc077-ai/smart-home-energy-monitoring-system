import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Filter, Search, X } from "lucide-react";
import clsx from "clsx";
import { api, ENDPOINTS } from "../lib/api";
import { dateTime, money, SCENARIO_LABELS } from "../lib/format";
import type { Assessment, DashboardSummary, Transaction } from "../lib/types";
import {
  Button,
  ErrorNote,
  Panel,
  RiskBadge,
  ScoreMeter,
  SkeletonRows,
  Spinner,
} from "../components/ui";

const PAGE_SIZE = 20;
const RISK_OPTIONS = ["", "low", "moderate", "high", "critical"];
const TX_TYPES = ["", "transfer", "wire", "card", "cash_deposit", "crypto"];

interface TransactionDetail {
  transaction: Transaction;
  assessment: {
    overall: number;
    category: string;
    behaviour_score: number;
    graph_score: number;
    temporal_score: number;
    identity_score: number;
    reasons: Assessment["reasons"];
    model_outputs: Assessment["model_outputs"];
    created_at: string;
  } | null;
}

export default function TransactionsPage() {
  const [items, setItems] = useState<Transaction[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [countries, setCountries] = useState<string[]>([]);
  const [selected, setSelected] = useState<Transaction | null>(null);
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [explanation, setExplanation] = useState<{ text: string; source: string } | null>(null);
  const [explaining, setExplaining] = useState(false);

  const [filters, setFilters] = useState({
    q: "",
    country: "",
    risk_category: "",
    tx_type: "",
    min_amount: "",
    max_amount: "",
    start: "",
    end: "",
    sort: "timestamp",
    order: "desc",
  });

  const [draftSearch, setDraftSearch] = useState("");
  const debounceRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    api<DashboardSummary>(ENDPOINTS.dashboard)
      .then((summary) => setCountries(summary.countries.map((country) => country.country).sort()))
      .catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api<{ items: Transaction[]; total: number }>(ENDPOINTS.transactions, {
        params: { ...filters, limit: PAGE_SIZE, offset: page * PAGE_SIZE },
      });
      setItems(response.items);
      setTotal(response.total);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load transactions");
    } finally {
      setLoading(false);
    }
  }, [filters, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      setPage(0);
      setFilters((previous) => ({ ...previous, q: draftSearch }));
    }, 350);
    return () => window.clearTimeout(debounceRef.current);
  }, [draftSearch]);

  const openDetail = async (transaction: Transaction) => {
    setSelected(transaction);
    setDetail(null);
    setExplanation(null);
    setDetailLoading(true);
    try {
      const response = await api<TransactionDetail>(`${ENDPOINTS.transactions}/${transaction.id}`);
      setDetail(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load transaction detail");
    } finally {
      setDetailLoading(false);
    }
  };

  const explain = async () => {
    if (!selected) return;
    setExplaining(true);
    setError(null);
    try {
      const response = await api<{ answer: string; source: string }>(ENDPOINTS.assistantExplain, {
        method: "POST",
        body: { transaction_id: selected.id, question: "Why was this transaction flagged?" },
      });
      setExplanation({ text: response.answer, source: response.source });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assistant unavailable");
    } finally {
      setExplaining(false);
    }
  };

  const update = (key: keyof typeof filters, value: string) => {
    setPage(0);
    setFilters((previous) => ({ ...previous, [key]: value }));
  };

  const exportCsv = () => {
    const header = ["id", "sender", "receiver", "amount", "currency", "risk_score", "risk_category", "timestamp"];
    const rows = items.map((tx) =>
      [tx.id, tx.sender_id, tx.receiver_id, tx.amount, tx.currency, tx.risk_score ?? "", tx.risk_category ?? "", tx.timestamp]
        .map((value) => `"${String(value).replace(/"/g, '""')}"`)
        .join(",")
    );
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "trustnet-transactions.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const activeFilterCount = useMemo(
    () =>
      Object.entries(filters).filter(
        ([key, value]) => value && !["sort", "order"].includes(key)
      ).length,
    [filters]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-neon/80">monitoring</p>
          <h2 className="mt-1 font-display text-xl font-medium text-paper">Transaction stream</h2>
          <p className="mt-1 text-xs text-mist">
            {total.toLocaleString()} transactions matched · scored by behavioural and network models
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={exportCsv} disabled={!items.length}>
          <Download className="h-3.5 w-3.5" /> Export page
        </Button>
      </div>

      {error && <ErrorNote message={error} />}

      <Panel dense className="overflow-hidden">
        <div className="border-b border-white/[0.06] p-3">
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mist" />
              <input
                className="field pl-9"
                placeholder="Search transaction, sender, receiver"
                value={draftSearch}
                onChange={(event) => setDraftSearch(event.target.value)}
              />
            </div>
            <select className="field" value={filters.country} onChange={(event) => update("country", event.target.value)}>
              <option value="">All countries</option>
              {countries.map((country) => (
                <option key={country} value={country}>
                  {country}
                </option>
              ))}
            </select>
            <select
              className="field"
              value={filters.risk_category}
              onChange={(event) => update("risk_category", event.target.value)}
            >
              <option value="">All risk bands</option>
              {RISK_OPTIONS.filter(Boolean).map((risk) => (
                <option key={risk} value={risk}>
                  {risk}
                </option>
              ))}
            </select>
            <select
              className="field"
              value={filters.tx_type}
              onChange={(event) => update("tx_type", event.target.value)}
            >
              <option value="">All types</option>
              {TX_TYPES.filter(Boolean).map((type) => (
                <option key={type} value={type}>
                  {type.replace("_", " ")}
                </option>
              ))}
            </select>
            <input
              className="field"
              placeholder="Min amount"
              inputMode="decimal"
              value={filters.min_amount}
              onChange={(event) => update("min_amount", event.target.value)}
            />
            <input
              className="field"
              placeholder="Max amount"
              inputMode="decimal"
              value={filters.max_amount}
              onChange={(event) => update("max_amount", event.target.value)}
            />
            <input
              type="date"
              className="field"
              value={filters.start}
              onChange={(event) => update("start", event.target.value ? `${event.target.value}T00:00:00` : "")}
            />
            <div className="flex gap-2">
              <input
                type="date"
                className="field"
                value={filters.end}
                onChange={(event) => update("end", event.target.value ? `${event.target.value}T23:59:59` : "")}
              />
              <button
                onClick={() =>
                  setFilters({
                    q: "",
                    country: "",
                    risk_category: "",
                    tx_type: "",
                    min_amount: "",
                    max_amount: "",
                    start: "",
                    end: "",
                    sort: "timestamp",
                    order: "desc",
                  })
                }
                className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/10 px-2.5 text-[11px] text-mist transition hover:border-danger/40 hover:text-rose-300"
                title="Clear filters"
              >
                <Filter className="h-3 w-3" /> {activeFilterCount || ""}
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left">
            <thead>
              <tr className="border-b border-white/[0.06]">
                <th className="table-head px-4 py-2.5">transaction</th>
                <th className="table-head px-3 py-2.5">sender</th>
                <th className="table-head px-3 py-2.5">receiver</th>
                <th className="table-head px-3 py-2.5 text-right">amount</th>
                <th className="table-head px-3 py-2.5">country</th>
                <th className="table-head px-3 py-2.5">type</th>
                <th className="table-head px-3 py-2.5">timestamp</th>
                <th className="table-head px-3 py-2.5">risk</th>
                <th className="table-head px-4 py-2.5">status</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} className="p-4">
                    <SkeletonRows rows={8} cols={7} />
                  </td>
                </tr>
              ) : (
                items.map((tx) => (
                  <tr
                    key={tx.id}
                    onClick={() => openDetail(tx)}
                    className={clsx(
                      "hover-row cursor-pointer border-b border-white/[0.03]",
                      selected?.id === tx.id && "bg-neon/[0.06]"
                    )}
                  >
                    <td className="px-4 py-2 font-mono text-[11px] text-paper">{tx.id}</td>
                    <td className="px-3 py-2">
                      <p className="font-mono text-[11px] text-paper">{tx.sender_id}</p>
                      <p className="text-[9px] text-mist">{tx.sender_name}</p>
                    </td>
                    <td className="px-3 py-2">
                      <p className="font-mono text-[11px] text-paper">{tx.receiver_id}</p>
                      <p className="text-[9px] text-mist">{tx.receiver_name}</p>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-[11px] text-paper">
                      {money(tx.amount, tx.currency)}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-mist">
                      {tx.receiver_country}
                      {tx.is_cross_border && (
                        <span className="ml-1 font-mono text-[8px] uppercase text-amber">x-border</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-mist">{tx.tx_type.replace("_", " ")}</td>
                    <td className="px-3 py-2 font-mono text-[10px] text-mist">{dateTime(tx.timestamp)}</td>
                    <td className="px-3 py-2">
                      <RiskBadge category={tx.risk_category} score={tx.risk_score} />
                    </td>
                    <td className="px-4 py-2 font-mono text-[9px] uppercase text-mist">{tx.status}</td>
                  </tr>
                ))
              )}
              {!loading && items.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-xs text-mist">
                    No transactions match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-4 py-2.5">
          <p className="font-mono text-[10px] text-mist">
            page {page + 1} / {pages} · {total.toLocaleString()} transactions
          </p>
          <div className="flex gap-1.5">
            <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={page >= pages - 1}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      </Panel>

      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
          <div className="h-full w-full max-w-xl overflow-y-auto border-l border-neon/15 bg-ink p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="label">transaction dossier</p>
                <h3 className="mt-1 font-display text-lg text-paper">{selected.id}</h3>
                <p className="font-mono text-[10px] text-mist">
                  {selected.sender_id} → {selected.receiver_id} · {dateTime(selected.timestamp)}
                </p>
              </div>
              <button
                onClick={() => {
                  setSelected(null);
                  setDetail(null);
                  setExplanation(null);
                }}
                className="rounded-md border border-white/10 p-1.5 text-mist transition hover:text-paper"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
              {[
                ["amount", money(selected.amount, selected.currency)],
                ["type", selected.tx_type.replace("_", " ")],
                ["channel", selected.channel],
                ["status", selected.status],
                ["sender country", selected.sender_country],
                ["receiver country", selected.receiver_country],
                ["scenario", SCENARIO_LABELS[selected.scenario] || selected.scenario],
                ["cross-border", selected.is_cross_border ? "yes" : "no"],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                  <p className="label">{label}</p>
                  <p className="mt-0.5 text-paper">{value}</p>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-lg border border-white/[0.06] bg-black/30 p-3">
              <p className="label">sha-256 integrity hash</p>
              <p className="mt-1 break-all font-mono text-[9px] text-neon/80">{selected.integrity_hash}</p>
            </div>

            {detailLoading && (
              <div className="mt-5">
                <Spinner label="Loading model assessment" />
              </div>
            )}

            {detail?.assessment && (
              <div className="mt-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-sm text-paper">Unified risk assessment</h4>
                  <RiskBadge category={detail.assessment.category} score={detail.assessment.overall} size="md" />
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <ScoreMeter label="Behaviour (IF + XGB)" value={detail.assessment.behaviour_score} color="#39FF88" />
                  <ScoreMeter label="Network (graph)" value={detail.assessment.graph_score} color="#00C878" />
                  <ScoreMeter label="Temporal" value={detail.assessment.temporal_score} color="#FFB020" />
                  <ScoreMeter label="Identity / source" value={detail.assessment.identity_score} color="#FF8A3D" />
                </div>

                <div>
                  <p className="label">contributing indicators</p>
                  <div className="mt-2 space-y-1.5">
                    {detail.assessment.reasons.length === 0 && (
                      <p className="text-xs text-mist">No individual indicator exceeded its threshold.</p>
                    )}
                    {detail.assessment.reasons.map((reason) => (
                      <div key={`${reason.code}-${reason.label}`} className="rounded-lg border border-white/[0.06] px-3 py-2">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-xs text-paper">{reason.label}</p>
                          <span className="font-mono text-[10px] text-amber">+{reason.weight.toFixed(1)}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-mist">{reason.detail}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                  <p className="label">model outputs</p>
                  <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <span className="text-mist">Isolation Forest</span>
                    <span className="text-right text-paper">
                      {detail.assessment.model_outputs.isolation_forest_score?.toFixed(1)} / 100
                    </span>
                    <span className="text-mist">XGBoost probability</span>
                    <span className="text-right text-paper">
                      {detail.assessment.model_outputs.xgboost_probability?.toFixed(3)}
                    </span>
                    <span className="text-mist">IF anomaly flag</span>
                    <span className="text-right text-paper">
                      {detail.assessment.model_outputs.isolation_forest_anomaly ? "anomalous" : "normal"}
                    </span>
                  </div>
                  <p className="mt-2 text-[10px] text-mist/80">
                    Anomaly scores are percentiles of the training distribution, not fraud probabilities.
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="label">ai explanation</p>
                    <Button size="sm" variant="outline" onClick={explain} disabled={explaining}>
                      {explaining ? "Analysing…" : "Explain transaction"}
                    </Button>
                  </div>
                  {explanation && (
                    <div className="mt-2 rounded-lg border border-neon/20 bg-neon/[0.04] p-3 text-[11px] leading-relaxed text-paper/90">
                      <p className="whitespace-pre-line">{explanation.text}</p>
                      <p className="mt-2 font-mono text-[9px] uppercase tracking-wider text-mist">
                        source: {explanation.source === "gemini" ? "gemini" : "local rule-based fallback"}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {!detailLoading && !detail?.assessment && (
              <p className="mt-5 text-xs text-mist">
                No stored assessment for this transaction yet. Run the network analysis or open the
                transaction monitor again after scoring.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
