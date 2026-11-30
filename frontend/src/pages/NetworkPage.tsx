import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, GitBranch, Info, Loader2, Network, Search, Waypoints } from "lucide-react";
import NetworkGraph from "../components/NetworkGraph";
import { Button, EmptyState, ErrorNote, Panel, RiskBadge, ScoreMeter } from "../components/ui";
import { api, ENDPOINTS } from "../lib/api";
import { dateTime, money } from "../lib/format";
import type { Account, GraphEdge, GraphNode, GraphPayload } from "../lib/types";

const PERIODS = [
  { days: 14, label: "14d" },
  { days: 30, label: "30d" },
  { days: 90, label: "90d" },
  { days: 180, label: "180d" },
];

export default function NetworkPage() {
  const [params, setParams] = useSearchParams();
  const focusParam = params.get("account");
  const [days, setDays] = useState(90);
  const [minRisk, setMinRisk] = useState(0);
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [stats, setStats] = useState<GraphPayload["stats"] | null>(null);
  const [cycles, setCycles] = useState<string[][]>([]);
  const [centrality, setCentrality] = useState<{ account_id: string; centrality: number }[]>([]);
  const [selected, setSelected] = useState<string | null>(focusParam);
  const [account, setAccount] = useState<Account | null>(null);
  const [accountNetwork, setAccountNetwork] = useState<GraphPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [focusLoading, setFocusLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const loadGlobal = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api<GraphPayload>(ENDPOINTS.graph, {
        params: { days, min_risk: minRisk, limit: 700 },
      });
      setNodes(response.nodes);
      setEdges(response.edges);
      setStats(response.stats);
      setCycles(response.cycles ?? []);
      setCentrality(response.top_centrality ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load network");
    } finally {
      setLoading(false);
    }
  }, [days, minRisk]);

  useEffect(() => {
    loadGlobal();
  }, [loadGlobal]);

  const loadFocus = useCallback(async (accountId: string) => {
    setFocusLoading(true);
    try {
      const [graph, accountDetail] = await Promise.all([
        api<GraphPayload>(ENDPOINTS.graphAccount(accountId, 2)),
        api<{ account: Account }>(`${ENDPOINTS.accounts}/${accountId}`),
      ]);
      setAccountNetwork(graph);
      setNodes(graph.nodes);
      setEdges(graph.edges);
      setStats(graph.stats);
      setAccount(accountDetail.account);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to expand that account");
    } finally {
      setFocusLoading(false);
    }
  }, []);

  useEffect(() => {
    if (focusParam) {
      setSelected(focusParam);
      loadFocus(focusParam);
    } else {
      setAccountNetwork(null);
      setAccount(null);
    }
  }, [focusParam, loadFocus]);

  const clearFocus = () => {
    params.delete("account");
    setParams(params, { replace: true });
    setSelected(null);
    loadGlobal();
  };

  const selectNode = (node: GraphNode) => {
    setSelected(node.id);
    const next = new URLSearchParams(params);
    next.set("account", node.id);
    setParams(next, { replace: true });
  };

  const selectedNodeData = useMemo(
    () => nodes.find((node) => node.id === selected) || null,
    [nodes, selected]
  );

  const filteredCycles = cycles.slice(0, 8);
  const cycleAccounts = useMemo(() => new Set(cycles.flat()), [cycles]);

  const visibleNodes = useMemo(() => {
    if (!search.trim()) return nodes;
    const term = search.trim().toLowerCase();
    const matched = new Set(
      nodes
        .filter(
          (node) =>
            node.id.toLowerCase().includes(term) || (node.label || "").toLowerCase().includes(term)
        )
        .map((node) => node.id)
    );
    const connected = new Set(matched);
    edges.forEach((edge) => {
      if (matched.has(edge.source)) connected.add(edge.target);
      if (matched.has(edge.target)) connected.add(edge.source);
    });
    return nodes.filter((node) => connected.has(node.id));
  }, [nodes, edges, search]);

  const visibleEdges = useMemo(() => {
    if (!search.trim()) return edges;
    const ids = new Set(visibleNodes.map((node) => node.id));
    return edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  }, [edges, visibleNodes, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-neon/80">graph intelligence</p>
          <h2 className="mt-1 font-display text-xl font-medium text-paper">Global transaction network</h2>
          <p className="mt-1 text-xs text-mist">
            BFS/DFS connected accounts, cycle detection, intermediary discovery and temporal fund-flow
            sequences.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-mist" />
            <input
              className="field w-44 py-1.5 pl-7 text-[11px]"
              placeholder="Find account"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {focusParam && (
            <Button size="sm" variant="ghost" onClick={clearFocus}>
              <ArrowLeft className="h-3.5 w-3.5" /> Global view
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorNote message={error} />}

      <Panel dense>
        <div className="flex flex-wrap items-center gap-4 border-b border-white/[0.06] px-4 py-3">
          <div className="flex items-center gap-1.5">
            <span className="label mr-1">period</span>
            {PERIODS.map((period) => (
              <button
                key={period.days}
                onClick={() => setDays(period.days)}
                className={`rounded-md border px-2 py-1 font-mono text-[10px] uppercase transition ${
                  days === period.days
                    ? "border-neon/40 bg-neon/10 text-neon"
                    : "border-white/10 text-mist hover:text-paper"
                }`}
              >
                {period.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="label">min edge risk</span>
            <input
              type="range"
              min={0}
              max={95}
              step={5}
              value={minRisk}
              onChange={(event) => setMinRisk(Number(event.target.value))}
              className="w-28"
            />
            <span className="font-mono text-[10px] text-paper">{minRisk}</span>
          </div>
          <div className="ml-auto flex items-center gap-3 font-mono text-[10px] text-mist">
            <span>{stats?.accounts ?? nodes.length} nodes</span>
            <span>{stats?.transactions ?? edges.length} edges</span>
            <span>{stats?.cross_border ?? 0} cross-border</span>
          </div>
        </div>

        <div className="grid gap-0 xl:grid-cols-[1fr_320px]">
          <div className="relative p-3">
            {loading ? (
              <div className="flex h-[520px] items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-neon" />
              </div>
            ) : (
              <NetworkGraph
                nodes={visibleNodes}
                edges={visibleEdges}
                height={540}
                onSelect={selectNode}
                selectedId={selected}
                highlightCycles
              />
            )}
            {focusLoading && (
              <div className="absolute inset-0 grid place-items-center bg-black/40 backdrop-blur-sm">
                <span className="flex items-center gap-2 text-xs text-neon">
                  <Loader2 className="h-4 w-4 animate-spin" /> expanding account network
                </span>
              </div>
            )}
          </div>

          <aside className="border-t border-white/[0.06] p-4 xl:border-l xl:border-t-0">
            {selectedNodeData ? (
              <div className="space-y-3">
                <div>
                  <p className="label">selected account</p>
                  <p className="font-mono text-sm text-paper">{selectedNodeData.id}</p>
                  <p className="text-[11px] text-mist">{selectedNodeData.label}</p>
                  <p className="mt-1 font-mono text-[10px] text-mist">
                    {selectedNodeData.country} · degree {selectedNodeData.degree} ·{" "}
                    {cycleAccounts.has(selectedNodeData.id) ? "in cycle" : "no cycle"}
                  </p>
                </div>
                <div className="flex items-center justify-between">
                  <RiskBadge category={undefined} score={selectedNodeData.risk} />
                  <Button size="sm" variant="outline" onClick={() => loadFocus(selectedNodeData.id)}>
                    <GitBranch className="h-3.5 w-3.5" /> Expand
                  </Button>
                </div>

                {account && account.id === selectedNodeData.id && (
                  <div className="rounded-lg border border-white/[0.06] bg-black/25 px-3 py-2 text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-mist">type</span>
                      <span className="text-paper capitalize">{account.account_type}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-mist">kyc</span>
                      <span className="text-paper">{account.kyc_status}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-mist">income</span>
                      <span className="text-paper">{money(account.verified_income, account.currency, true)}</span>
                    </div>
                  </div>
                )}

                {accountNetwork?.center === selectedNodeData.id && (
                  <>
                    <div className="space-y-2">
                      <p className="label">network risk</p>
                      <ScoreMeter label="graph component" value={accountNetwork.risk?.score ?? 0} color="#39FF88" />
                      <div className="space-y-1">
                        {(accountNetwork.risk?.reasons ?? []).slice(0, 4).map((reason) => (
                          <p key={reason.code} className="text-[10px] leading-snug text-mist">
                            <span className="text-amber">•</span> {reason.label}
                          </p>
                        ))}
                      </div>
                    </div>

                    {(accountNetwork.paths ?? []).length > 0 && (
                      <div>
                        <p className="label">multi-hop paths</p>
                        <div className="mt-1 space-y-1">
                          {(accountNetwork.paths ?? []).slice(0, 4).map((path, index) => (
                            <p key={index} className="font-mono text-[9px] leading-relaxed text-mist">
                              {path.join(" → ")}
                            </p>
                          ))}
                        </div>
                      </div>
                    )}

                    {(accountNetwork.temporal_sequences ?? []).length > 0 && (
                      <div>
                        <p className="label">temporal sequences</p>
                        <div className="mt-1 space-y-1">
                          {(accountNetwork.temporal_sequences ?? []).slice(0, 3).map((sequence: any) => (
                            <p key={sequence.transaction_id} className="text-[10px] text-mist">
                              {sequence.inbound_from} → account → {sequence.outbound_to} in{" "}
                              {sequence.holding_minutes}m
                            </p>
                          ))}
                        </div>
                      </div>
                    )}

                    {(accountNetwork.cycles ?? []).length > 0 && (
                      <div>
                        <p className="label">cycles through account</p>
                        <div className="mt-1 space-y-1">
                          {(accountNetwork.cycles ?? []).slice(0, 3).map((cycle, index) => (
                            <p key={index} className="font-mono text-[9px] text-rose-200/80">
                              {cycle.join(" → ")}
                            </p>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5 text-[10px] leading-relaxed text-mist">
                  {accountNetwork?.disclaimer ||
                    "Graph paths estimate fund-flow relationships; they do not prove physical movement of funds."}
                </div>
              </div>
            ) : (
              <EmptyState
                icon={<Network className="h-5 w-5" />}
                title="Select an account"
                description="Click any node to inspect local network risk, paths and intermediary accounts."
              />
            )}

            <div className="mt-5">
              <p className="label flex items-center gap-1.5">
                <Waypoints className="h-3 w-3" /> detected cycles
              </p>
              <div className="mt-2 space-y-1.5">
                {filteredCycles.length === 0 && (
                  <p className="text-[10px] text-mist">No cycles detected in this window.</p>
                )}
                {filteredCycles.map((cycle, index) => (
                  <button
                    key={index}
                    onClick={() => selectNode({ id: cycle[0] } as GraphNode)}
                    className="block w-full rounded-md border border-white/[0.06] px-2 py-1.5 text-left font-mono text-[9px] leading-relaxed text-mist transition hover:border-danger/30 hover:text-rose-200"
                  >
                    {cycle.join(" → ")}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-5">
              <p className="label flex items-center gap-1.5">
                <Info className="h-3 w-3" /> highest centrality
              </p>
              <div className="mt-2 space-y-1">
                {centrality.slice(0, 5).map((item) => (
                  <button
                    key={item.account_id}
                    onClick={() => selectNode({ id: item.account_id } as GraphNode)}
                    className="flex w-full items-center justify-between rounded px-1 py-0.5 text-[10px] text-mist transition hover:text-paper"
                  >
                    <span className="font-mono">{item.account_id}</span>
                    <span className="font-mono text-neon/80">{item.centrality.toFixed(3)}</span>
                  </button>
                ))}
              </div>
            </div>
          </aside>
        </div>
      </Panel>

      {selectedNodeData && accountNetwork && (
        <div className="text-[10px] text-mist">
          Showing {accountNetwork.nodes.length} accounts within 2 hops of {selectedNodeData.id} ·{" "}
          {accountNetwork.edges.length} transactions · generated {dateTime(new Date().toISOString())}
        </div>
      )}
    </div>
  );
}
