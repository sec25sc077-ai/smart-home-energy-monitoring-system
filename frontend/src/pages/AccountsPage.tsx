import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  Bot,
  Building2,
  Network,
  RefreshCw,
  Search,
  Users,
  Wallet,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, ENDPOINTS } from "../lib/api";
import { compactNumber, dateTime, money, riskStyle, SCENARIO_LABELS, shortDate } from "../lib/format";
import type { Account, Assessment, RiskCategory, Transaction } from "../lib/types";
import {
  Button,
  ErrorNote,
  EmptyState,
  Panel,
  RiskBadge,
  RiskGauge,
  ScoreMeter,
  SkeletonRows,
  Spinner,
} from "../components/ui";

interface AccountListItem extends Account {
  risk: { max_risk_score: number; latest_alert_id?: string | null; alert_category?: string | null };
}

interface ProfileHistory {
  id: string;
  amount: number;
  timestamp: string;
  receiver_id: string;
  receiver_country: string;
  risk_score: number | null;
  risk_category: RiskCategory | null;
  is_cross_border: boolean;
}

interface AccountDetail {
  account: Account & { opened_at: string };
  profile: {
    avg_amount: number;
    median_amount: number;
    max_usual_amount: number;
    txn_count: number;
    weekly_count: number;
    monthly_count: number;
    recipient_diversity: number;
    ewma_amount: number;
  };
  stats: {
    outflow: number;
    inflow: number;
    transaction_count: number;
    max_risk_score: number;
    countries: string[];
  };
  risk: Assessment;
  latest_alert: { id: string; risk_score: number; category: RiskCategory; title: string; status: string } | null;
}

interface ProfilePayload {
  profile: AccountDetail["profile"] & {
    daily_count: number;
    unique_recipients: number;
    last_activity_at: string | null;
    median_amount: number;
    mad_amount: number;
  };
  recipients: {
    recipient_id: string;
    txn_count: number;
    total_amount: number;
    first_seen: string;
    last_seen: string;
  }[];
  history: ProfileHistory[];
  risk: Assessment;
}

export default function AccountsPage() {
  const { accountId } = useParams();
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState<AccountListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<AccountDetail | null>(null);
  const [profile, setProfile] = useState<ProfilePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [analysing, setAnalysing] = useState(false);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explaining, setExplaining] = useState(false);

  useEffect(() => {
    if (accountId) return;
    setLoading(true);
    api<{ items: AccountListItem[]; total: number }>(ENDPOINTS.accounts, {
      params: { limit: 100, q: query || undefined },
    })
      .then((response) => {
        setAccounts(response.items);
        setTotal(response.total);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load accounts"))
      .finally(() => setLoading(false));
  }, [query, accountId]);

  const loadDetail = async (id: string) => {
    setDetailLoading(true);
    setExplanation(null);
    try {
      const [accountDetail, profilePayload] = await Promise.all([
        api<AccountDetail>(`${ENDPOINTS.accounts}/${id}`),
        api<ProfilePayload>(`${ENDPOINTS.accounts}/${id}/profile`),
      ]);
      setDetail(accountDetail);
      setProfile(profilePayload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load account");
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    if (accountId) loadDetail(accountId);
    else {
      setDetail(null);
      setProfile(null);
    }
  }, [accountId]);

  const analyse = async () => {
    if (!accountId) return;
    setAnalysing(true);
    try {
      await api(ENDPOINTS.analyzeAccount(accountId), { method: "POST" });
      await loadDetail(accountId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis failed");
    } finally {
      setAnalysing(false);
    }
  };

  const askAssistant = async () => {
    if (!accountId) return;
    setExplaining(true);
    try {
      const response = await api<{ answer: string; source: string }>(ENDPOINTS.assistantExplain, {
        method: "POST",
        body: {
          account_id: accountId,
          question: "Compare this account with its historical behaviour and explain the current risk score.",
        },
      });
      setExplanation(response.answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assistant unavailable");
    } finally {
      setExplaining(false);
    }
  };

  const historyData = useMemo(
    () =>
      (profile?.history ?? [])
        .slice(-160)
        .map((item) => ({
          ...item,
          x: shortDate(item.timestamp),
        })),
    [profile]
  );

  if (!accountId) {
    return (
      <div className="space-y-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-neon/80">profiling</p>
          <h2 className="mt-1 font-display text-xl font-medium text-paper">Account financial profiles</h2>
          <p className="mt-1 text-xs text-mist">
            Behavioural baselines, verified resources and model-driven deviation per account.
          </p>
        </div>

        {error && <ErrorNote message={error} />}

        <Panel
          dense
          title="Monitored accounts"
          subtitle={`${total.toLocaleString()} synthetic accounts`}
          action={
            <div className="relative w-52">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-mist" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search accounts"
                className="field py-1.5 pl-7 text-[11px]"
              />
            </div>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head px-4 py-2.5">account</th>
                  <th className="table-head px-3 py-2.5">holder</th>
                  <th className="table-head px-3 py-2.5">country</th>
                  <th className="table-head px-3 py-2.5">type</th>
                  <th className="table-head px-3 py-2.5">kyc</th>
                  <th className="table-head px-3 py-2.5 text-right">verified income</th>
                  <th className="table-head px-3 py-2.5">risk</th>
                  <th className="table-head px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} className="p-4">
                      <SkeletonRows rows={7} cols={6} />
                    </td>
                  </tr>
                ) : (
                  accounts.map((account) => (
                    <tr key={account.id} className="hover-row border-b border-white/[0.03]">
                      <td className="px-4 py-2 font-mono text-[11px] text-paper">{account.id}</td>
                      <td className="px-3 py-2 text-[11px] text-paper">{account.holder_name}</td>
                      <td className="px-3 py-2 text-[11px] text-mist">{account.country}</td>
                      <td className="px-3 py-2 text-[10px] capitalize text-mist">{account.account_type}</td>
                      <td className="px-3 py-2">
                        <span className="font-mono text-[9px] uppercase text-mist">{account.kyc_status}</span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[11px] text-paper">
                        {money(account.verified_income, "USD", true)}
                      </td>
                      <td className="px-3 py-2">
                        <RiskBadge
                          category={account.risk?.alert_category || undefined}
                          score={account.risk?.max_risk_score || 0}
                        />
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Link to={`/accounts/${account.id}`} className="text-neon/80 hover:text-neon">
                          <ArrowUpRight className="inline h-3.5 w-3.5" />
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
                {!loading && accounts.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-xs text-mist">
                      No accounts match that search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    );
  }

  if (detailLoading && !detail) {
    return (
      <div className="glass flex h-64 items-center justify-center">
        <Spinner label="Building behavioural profile" />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="space-y-3">
        <ErrorNote message={error || "Account not found"} />
        <Link to="/accounts" className="text-xs text-neon">
          ← back to accounts
        </Link>
      </div>
    );
  }

  const { account, stats, risk } = detail;
  const gaugeColor = riskStyle(risk.category).hex;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/accounts"
            className="rounded-lg border border-white/10 p-1.5 text-mist transition hover:text-paper"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-neon/80">
              account intelligence
            </p>
            <h2 className="mt-0.5 font-display text-xl font-medium text-paper">{account.holder_name}</h2>
            <p className="font-mono text-[10px] text-mist">
              {account.id} · {account.country} · {account.account_type} · opened {shortDate(account.opened_at)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={askAssistant} disabled={explaining}>
            <Bot className="h-3.5 w-3.5" /> {explaining ? "Thinking…" : "Ask AI"}
          </Button>
          <Button size="sm" variant="outline" onClick={analyse} disabled={analysing}>
            <RefreshCw className={`h-3.5 w-3.5 ${analysing ? "animate-spin" : ""}`} /> Re-run analysis
          </Button>
          <Link to={`/network?account=${account.id}`}>
            <Button size="sm">
              <Network className="h-3.5 w-3.5" /> Network view
            </Button>
          </Link>
        </div>
      </div>

      {error && <ErrorNote message={error} />}

      <div className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
        <div className="space-y-4">
          <Panel>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip border-neon/25 bg-neon/[0.07] text-neon">
                  <BadgeCheck className="h-3 w-3" /> kyc {account.kyc_status}
                </span>
                <span className="chip border-white/10 text-mist">
                  {account.source_of_funds}
                </span>
                <span className="chip border-white/10 text-mist">{account.currency}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="label">current priority</span>
                <RiskBadge category={risk.category} score={risk.overall} size="md" />
              </div>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { label: "verified income", value: money(account.verified_income, account.currency, true), icon: Wallet },
                { label: "available funds", value: money(account.available_funds, account.currency, true), icon: Wallet },
                { label: "savings / assets", value: money(account.savings, account.currency, true), icon: Building2 },
                { label: "counterparties", value: compactNumber(detail.profile.txn_count), icon: Users },
              ].map((item) => (
                <div key={item.label} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                  <div className="flex items-center gap-1.5">
                    <item.icon className="h-3 w-3 text-neon/70" />
                    <p className="label">{item.label}</p>
                  </div>
                  <p className="mt-1 font-display text-base text-paper">{item.value}</p>
                </div>
              ))}
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                <p className="label">behavioural baseline</p>
                <dl className="mt-2 space-y-1.5 text-[11px]">
                  {[
                    ["average transfer", money(detail.profile.avg_amount, account.currency)],
                    ["median transfer (MAD baseline)", money(detail.profile.median_amount, account.currency)],
                    ["max usual amount", money(detail.profile.max_usual_amount, account.currency)],
                    ["EWMA amount", money(detail.profile.ewma_amount, account.currency)],
                    ["transfers 7d / 30d", `${detail.profile.weekly_count} / ${detail.profile.monthly_count}`],
                    ["recipient diversity", detail.profile.recipient_diversity.toFixed(2)],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <dt className="text-mist">{label}</dt>
                      <dd className="font-mono text-paper">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                <p className="label">fund flow</p>
                <dl className="mt-2 space-y-1.5 text-[11px]">
                  {[
                    ["outflow", money(stats.outflow, account.currency)],
                    ["inflow", money(stats.inflow, account.currency)],
                    ["transactions", String(stats.transaction_count)],
                    ["max transaction risk", `${stats.max_risk_score.toFixed(0)}/100`],
                    ["destination countries", stats.countries.slice(0, 4).join(", ") || "—"],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <dt className="text-mist">{label}</dt>
                      <dd className="text-right font-mono text-paper">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </Panel>

          <Panel title="Historical transaction behaviour" subtitle="Outgoing transfer amounts over time">
            {historyData.length === 0 ? (
              <EmptyState title="No transaction history" description="This account has no outgoing transfers in the synthetic dataset." />
            ) : (
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={historyData} margin={{ top: 6, right: 8, left: -8, bottom: 0 }}>
                    <defs>
                      <linearGradient id="accountFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={gaugeColor} stopOpacity={0.32} />
                        <stop offset="100%" stopColor={gaugeColor} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis dataKey="x" tick={{ fill: "#81938A", fontSize: 9 }} axisLine={false} tickLine={false} />
                    <YAxis
                      tickFormatter={(value) => compactNumber(Number(value))}
                      tick={{ fill: "#81938A", fontSize: 9 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{ background: "#07140F", border: "1px solid rgba(57,255,136,0.2)", borderRadius: 8, fontSize: 11 }}
                      formatter={(value) => money(Number(value), account.currency)}
                    />
                    <Area
                      type="monotone"
                      dataKey="amount"
                      stroke={gaugeColor}
                      strokeWidth={1.8}
                      fill="url(#accountFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>

          <Panel title="Recent transfers" subtitle="Sender-side transactions with stored risk scores" dense>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left">
                <thead>
                  <tr className="border-b border-white/[0.06]">
                    <th className="table-head px-4 py-2">transaction</th>
                    <th className="table-head px-3 py-2">receiver</th>
                    <th className="table-head px-3 py-2 text-right">amount</th>
                    <th className="table-head px-3 py-2">route</th>
                    <th className="table-head px-3 py-2">risk</th>
                    <th className="table-head px-4 py-2">time</th>
                  </tr>
                </thead>
                <tbody>
                  {(profile?.history ?? [])
                    .slice(-10)
                    .reverse()
                    .map((item) => (
                      <tr key={item.id} className="hover-row border-b border-white/[0.03]">
                        <td className="px-4 py-2 font-mono text-[10px] text-paper">{item.id}</td>
                        <td className="px-3 py-2 font-mono text-[10px] text-mist">{item.receiver_id}</td>
                        <td className="px-3 py-2 text-right font-mono text-[11px] text-paper">
                          {money(item.amount, account.currency)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[10px] text-mist">
                          {item.receiver_country}
                        </td>
                        <td className="px-3 py-2">
                          <RiskBadge category={item.risk_category || undefined} score={item.risk_score} />
                        </td>
                        <td className="px-4 py-2 font-mono text-[10px] text-mist">{dateTime(item.timestamp)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel title="Anomaly assessment" subtitle="Behavioural + network + temporal + identity">
            <RiskGauge value={risk.overall} category={risk.category} />
            <div className="mt-4 space-y-2.5">
              <ScoreMeter label="Behaviour (Isolation Forest)" value={risk.behaviour_score} color="#39FF88" />
              <ScoreMeter label="Network / graph" value={risk.graph_score} color="#00C878" />
              <ScoreMeter label="Temporal deviation" value={risk.temporal_score} color="#FFB020" />
              <ScoreMeter label="Identity / source of funds" value={risk.identity_score} color="#FF8A3D" />
            </div>
            <div className="mt-4 rounded-lg border border-white/[0.06] bg-black/25 p-3">
              <p className="label">model signals</p>
              <div className="mt-2 space-y-1.5 font-mono text-[10px]">
                <div className="flex justify-between">
                  <span className="text-mist">IF percentile</span>
                  <span className="text-paper">
                    {risk.model_outputs.isolation_forest_score?.toFixed(1) ?? "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-mist">XGBoost probability</span>
                  <span className="text-paper">
                    {risk.model_outputs.xgboost_probability?.toFixed(3) ?? "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-mist">anomaly flag</span>
                  <span className="text-paper">
                    {risk.model_outputs.isolation_forest_anomaly ? "anomalous" : "inlier"}
                  </span>
                </div>
              </div>
            </div>
            {risk.reasons.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {risk.reasons.slice(0, 4).map((reason) => (
                  <div key={reason.label} className="rounded-lg border border-amber/15 bg-amber/[0.04] px-2.5 py-1.5">
                    <p className="text-[11px] text-paper">{reason.label}</p>
                    <p className="text-[10px] text-mist">{reason.detail}</p>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-3 text-[9px] leading-relaxed text-mist/70">
              Score is an investigation priority, not a probability of criminal conduct. A human
              reviewer decides on any follow-up.
            </p>
          </Panel>

          {explanation && (
            <Panel title="AI behavioural explanation" action={<Bot className="h-4 w-4 text-neon" />}>
              <p className="whitespace-pre-line text-[11px] leading-relaxed text-paper/90">{explanation}</p>
            </Panel>
          )}

          <Panel title="Recipient patterns" subtitle="Established counterparties" dense>
            <div className="max-h-[260px] overflow-y-auto">
              {(profile?.recipients ?? []).map((recipient) => (
                <div key={recipient.recipient_id} className="flex items-center gap-3 border-b border-white/[0.04] px-4 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[11px] text-paper">{recipient.recipient_id}</p>
                    <p className="text-[9px] text-mist">
                      first {shortDate(recipient.first_seen)} · last {shortDate(recipient.last_seen)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-[10px] text-paper">{money(recipient.total_amount, account.currency, true)}</p>
                    <p className="text-[9px] text-mist">{recipient.txn_count} tx</p>
                  </div>
                </div>
              ))}
              {(profile?.recipients ?? []).length === 0 && (
                <p className="px-4 py-6 text-center text-xs text-mist">No established recipients yet.</p>
              )}
            </div>
          </Panel>

          <Panel title="Detection context" subtitle="Latest scenario provenance">
            <div className="space-y-2 text-[11px]">
              <div className="flex justify-between">
                <span className="text-mist">latest alert</span>
                <span className="text-paper">{detail.latest_alert?.status ?? "none"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-mist">last activity</span>
                <span className="font-mono text-paper">
                  {dateTime(profile?.profile?.last_activity_at ?? null)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-mist">provenance</span>
                <span className="text-paper">synthetic scenario mix</span>
              </div>
              {detail.latest_alert && (
                <Link
                  to={`/investigations?alert=${detail.latest_alert.id}`}
                  className="mt-1 inline-flex items-center gap-1 text-neon hover:underline"
                >
                  open linked investigation <ArrowUpRight className="h-3 w-3" />
                </Link>
              )}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
