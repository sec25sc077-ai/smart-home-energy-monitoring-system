import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, ChevronDown, Send, ShieldAlert, Sparkles, User } from "lucide-react";
import clsx from "clsx";
import AssistantAvatar from "../components/AssistantAvatar";
import { Button, ErrorNote, Panel, RiskBadge } from "../components/ui";
import { api, ENDPOINTS } from "../lib/api";
import type { Alert, AssistantResponse } from "../lib/types";

interface AccountOption {
  id: string;
  holder_name: string;
}

interface Message {
  id: number;
  role: "user" | "assistant";
  text: string;
  source?: string;
  model?: string | null;
  context?: string;
}

const SUGGESTIONS = [
  "Why was this transaction flagged?",
  "Show the connected accounts.",
  "Explain the suspicious transaction sequence.",
  "Compare this account with its historical behaviour.",
  "Summarise the current investigation.",
];

export default function AssistantPage() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [mode, setMode] = useState<"alert" | "account">("alert");
  const [alertId, setAlertId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showContext, setShowContext] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const counter = useRef(0);

  useEffect(() => {
    Promise.all([
      api<{ items: Alert[] }>(ENDPOINTS.alerts, { params: { limit: 40 } }),
      api<{ items: AccountOption[] }>(ENDPOINTS.accounts, { params: { limit: 80 } }),
    ])
      .then(([alertResponse, accountResponse]) => {
        setAlerts(alertResponse.items);
        setAccounts(accountResponse.items);
        if (alertResponse.items.length) setAlertId(alertResponse.items[0].id);
        if (accountResponse.items.length) setAccountId(accountResponse.items[0].id);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load assistant context"));
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, thinking]);

  const activeAlert = useMemo(() => alerts.find((alert) => alert.id === alertId), [alerts, alertId]);

  const send = async (prompt: string, kind: "explain" | "investigate" = "explain") => {
    const trimmed = prompt.trim();
    if (!trimmed && kind === "explain") return;
    if (!alertId && mode === "alert") {
      setError("Select an alert first.");
      return;
    }
    if (!accountId && mode === "account") {
      setError("Select an account first.");
      return;
    }
    setError(null);
    counter.current += 1;
    const userMessage: Message = { id: counter.current, role: "user", text: trimmed || "Summarise the current investigation." };
    setMessages((previous) => [...previous, userMessage]);
    setQuestion("");
    setThinking(true);
    try {
      const body =
        kind === "investigate"
          ? { alert_id: mode === "alert" ? alertId : undefined, account_id: mode === "account" ? accountId : undefined, question: trimmed || "Summarise the current investigation." }
          : {
              alert_id: mode === "alert" ? alertId : undefined,
              account_id: mode === "account" ? accountId : undefined,
              question: trimmed,
            };
      const response = await api<AssistantResponse>(
        kind === "investigate" ? ENDPOINTS.assistantInvestigate : ENDPOINTS.assistantExplain,
        { method: "POST", body }
      );
      counter.current += 1;
      setMessages((previous) => [
        ...previous,
        {
          id: counter.current,
          role: "assistant",
          text: response.answer,
          source: response.source,
          model: response.model,
          context: response.context_summary,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The assistant could not answer");
    } finally {
      setThinking(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-neon/80">explainability</p>
          <h2 className="mt-1 font-display text-xl font-medium text-paper">AI assistant</h2>
          <p className="mt-1 max-w-2xl text-xs text-mist">
            Conversational explanations grounded in the stored model output and network evidence. The
            assistant cannot recalculate scores or invent evidence.
          </p>
        </div>
        <span className="chip border-neon/25 bg-neon/[0.06] text-neon">
          <Sparkles className="h-3 w-3" /> grounded on synthetic context
        </span>
      </div>

      {error && <ErrorNote message={error} />}

      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <Panel dense className="flex min-h-[640px] flex-col">
          <div className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] px-4 py-3">
            <AssistantAvatar size={42} active={thinking} />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-paper">TrustNet Analysis Agent</p>
              <p className="font-mono text-[9px] uppercase tracking-wider text-mist">
                {thinking ? "reasoning over evidence…" : "ready · human review required"}
              </p>
            </div>
            <div className="flex rounded-md border border-white/[0.08] p-0.5">
              {(["alert", "account"] as const).map((option) => (
                <button
                  key={option}
                  onClick={() => setMode(option)}
                  className={clsx(
                    "rounded px-2.5 py-1 text-[10px] capitalize transition",
                    mode === option ? "bg-neon/15 text-neon" : "text-mist hover:text-paper"
                  )}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>

          <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.length === 0 && (
              <div className="mx-auto max-w-lg py-10 text-center">
                <div className="mx-auto flex justify-center">
                  <AssistantAvatar size={84} />
                </div>
                <p className="mt-5 font-display text-sm text-paper">
                  Ask about the selected {mode === "alert" ? "alert" : "account"}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-mist">
                  I can explain indicators, reconstruct transfer sequences, describe connected accounts
                  and compare behaviour with the stored baseline.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-1.5">
                  {SUGGESTIONS.slice(0, 3).map((suggestion) => (
                    <button
                      key={suggestion}
                      onClick={() => send(suggestion)}
                      className="rounded-full border border-white/10 px-2.5 py-1 text-[10px] text-mist transition hover:border-neon/30 hover:text-neon"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message) => (
              <div
                key={message.id}
                className={clsx("flex gap-3", message.role === "user" && "flex-row-reverse")}
              >
                <div
                  className={clsx(
                    "grid h-8 w-8 shrink-0 place-items-center rounded-lg border",
                    message.role === "assistant"
                      ? "border-neon/30 bg-neon/10 text-neon"
                      : "border-white/10 bg-white/[0.04] text-mist"
                  )}
                >
                  {message.role === "assistant" ? <Bot className="h-4 w-4" /> : <User className="h-4 w-4" />}
                </div>
                <div
                  className={clsx(
                    "max-w-[82%] rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed",
                    message.role === "assistant"
                      ? "border-white/[0.07] bg-white/[0.025] text-paper/90"
                      : "border-neon/20 bg-neon/[0.07] text-paper"
                  )}
                >
                  <p className="whitespace-pre-line">{message.text}</p>
                  {message.role === "assistant" && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-mist">
                        {message.source === "gemini"
                          ? `gemini · ${message.model ?? "model"}`
                          : "local rule-based fallback"}
                      </span>
                      {message.context && (
                        <button
                          onClick={() => setShowContext(showContext === message.id ? null : message.id)}
                          className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-neon/80 hover:text-neon"
                        >
                          context <ChevronDown className={clsx("h-3 w-3 transition", showContext === message.id && "rotate-180")} />
                        </button>
                      )}
                    </div>
                  )}
                  {showContext === message.id && message.context && (
                    <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/40 p-2 font-mono text-[9px] leading-relaxed text-mist">
                      {message.context}
                    </pre>
                  )}
                </div>
              </div>
            ))}

            {thinking && (
              <div className="flex gap-3">
                <div className="grid h-8 w-8 place-items-center rounded-lg border border-neon/30 bg-neon/10">
                  <Bot className="h-4 w-4 text-neon" />
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5">
                  <div className="flex items-center gap-1.5">
                    {[0, 1, 2].map((index) => (
                      <span
                        key={index}
                        className="h-1.5 w-1.5 animate-bounce rounded-full bg-neon/70"
                        style={{ animationDelay: `${index * 0.15}s` }}
                      />
                    ))}
                    <span className="ml-1 font-mono text-[9px] uppercase tracking-wider text-mist">
                      scanning evidence
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-white/[0.06] p-3">
            <div className="flex flex-wrap gap-1.5 pb-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  onClick={() => setQuestion(suggestion)}
                  className="rounded-full border border-white/[0.08] px-2 py-0.5 text-[9px] text-mist transition hover:border-neon/30 hover:text-neon"
                >
                  {suggestion}
                </button>
              ))}
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                send(question);
              }}
              className="flex items-end gap-2"
            >
              <textarea
                rows={1}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    send(question);
                  }
                }}
                placeholder="Ask about indicators, paths, sequences or the baseline…"
                className="field max-h-32 min-h-[42px] flex-1 resize-none py-2.5"
              />
              <Button type="submit" disabled={thinking || !question.trim()} className="h-[42px]">
                <Send className="h-4 w-4" />
              </Button>
            </form>
            <p className="mt-1.5 text-[9px] text-mist/70">
              Grounded on synthetic transactions. The assistant never changes risk scores and never
              recommends automatic blocking.
            </p>
          </div>
        </Panel>

        <div className="space-y-4">
          <Panel title="Evidence source" subtitle="Select the object to explain">
            <div className="space-y-3">
              {mode === "alert" ? (
                <>
                  <label className="label">alert</label>
                  <select className="field text-xs" value={alertId} onChange={(event) => setAlertId(event.target.value)}>
                    {alerts.map((alert) => (
                      <option key={alert.id} value={alert.id}>
                        {alert.id} · {alert.category} · {alert.account_id}
                      </option>
                    ))}
                  </select>
                  {activeAlert && (
                    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <RiskBadge category={activeAlert.category} score={activeAlert.risk_score} />
                        <span className="font-mono text-[9px] uppercase text-mist">{activeAlert.status}</span>
                      </div>
                      <p className="mt-2 text-[11px] leading-snug text-paper">{activeAlert.title}</p>
                      <p className="mt-1 line-clamp-3 text-[10px] leading-relaxed text-mist">{activeAlert.summary}</p>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <label className="label">account</label>
                  <select className="field text-xs" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                    {accounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.id} · {account.holder_name}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] leading-relaxed text-mist">
                    Explains the latest scored transaction for this account using the same models as the
                    dashboard.
                  </p>
                </>
              )}
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => send("Summarise the current investigation.", "investigate")}
                disabled={thinking}
              >
                <ShieldAlert className="h-3.5 w-3.5" /> Generate investigation summary
              </Button>
            </div>
          </Panel>

          <Panel title="Assistant rules" subtitle="Safety and grounding">
            <ul className="space-y-2 text-[10px] leading-relaxed text-mist">
              <li>• Receives only synthetic, redacted alert context.</li>
              <li>• Cannot modify or override ML risk scores.</li>
              <li>• Must not invent evidence or claim guilt.</li>
              <li>• Never recommends automatic account blocking.</li>
              <li>• Falls back to a deterministic local reasoner when the model is unavailable.</li>
            </ul>
            <p className="mt-3 rounded-lg border border-amber/15 bg-amber/[0.04] p-2.5 text-[10px] leading-relaxed text-amber/80">
              AI output is decision support only. Every consequential action requires a human
              investigator.
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}
