import { useEffect, useRef } from "react";
import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import { Maximize2, Minus, Plus } from "lucide-react";
import type { GraphEdge, GraphNode } from "../lib/types";

function nodeColor(risk: number): string {
  if (risk >= 78) return "#FF4D5A";
  if (risk >= 60) return "#FF8A3D";
  if (risk >= 40) return "#FFB020";
  return "#00C878";
}

export default function NetworkGraph({
  nodes,
  edges,
  height = 520,
  onSelect,
  selectedId,
  highlightCycles = false,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  height?: number;
  onSelect?: (node: GraphNode) => void;
  selectedId?: string | null;
  highlightCycles?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const nodeIds = new Set(nodes.map((node) => node.id));
    const safeEdges = edges.filter(
      (edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target)
    );
    const elements: ElementDefinition[] = [
      ...nodes.map((node) => ({
        data: {
          id: node.id,
          label: node.id,
          holder: node.label,
          risk: node.risk,
          country: node.country,
          size: Math.min(46, 18 + Math.sqrt(node.degree || 1) * 7),
          color: nodeColor(node.risk),
          isSelected: node.id === selectedId ? 1 : 0,
        },
      })),
      ...safeEdges.map((edge) => ({
        data: {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          amount: edge.amount,
          risk: edge.risk,
          crossBorder: edge.is_cross_border ? 1 : 0,
          label: `${edge.currency} ${Math.round(edge.amount).toLocaleString()}`,
        },
      })),
    ];

    const cy = cytoscape({
      container: containerRef.current,
      elements,
      style: [
        {
          selector: "node",
          style: {
            "background-color": "data(color)",
            "background-opacity": 0.16,
            "border-color": "data(color)",
            "border-width": 1.6,
            width: "data(size)",
            height: "data(size)",
            label: "data(label)",
            color: "#BFE9D3",
            "font-size": 8,
            "font-family": "JetBrains Mono, monospace",
            "text-valign": "bottom",
            "text-margin-y": 5,
            "text-opacity": 0.85,
          },
        },
        {
          selector: "node[?isSelected]",
          style: {
            "background-opacity": 0.4,
            "border-width": 3,
            "border-color": "#39FF88",
          },
        },
        {
          selector: "edge",
          style: {
            width: 1,
            "line-color": "#164A36",
            "target-arrow-color": "#164A36",
            "target-arrow-shape": "triangle",
            "arrow-scale": 0.7,
            "curve-style": "bezier",
            opacity: 0.7,
          },
        },
        {
          selector: "edge[crossBorder = 1]",
          style: { "line-color": "#2a7a58", "target-arrow-color": "#2a7a58" },
        },
        {
          selector: "edge[risk >= 60]",
          style: {
            "line-color": "#FF8A3D",
            "target-arrow-color": "#FF8A3D",
            width: 1.6,
            opacity: 0.9,
          },
        },
        {
          selector: "edge[risk >= 78]",
          style: {
            "line-color": "#FF4D5A",
            "target-arrow-color": "#FF4D5A",
            width: 2,
            opacity: 1,
          },
        },
        {
          selector: "node:selected",
          style: { "border-width": 3, "border-color": "#39FF88", "background-opacity": 0.35 },
        },
      ] as any,
      layout: {
        name: nodes.length > 220 ? "circle" : "cose",
        animate: false,
        padding: 30,
        nodeRepulsion: nodes.length > 220 ? undefined : 4200,
        idealEdgeLength: 90,
        randomize: false,
      } as cytoscape.LayoutOptions,
    });

    cy.off("tap", "node");
    cy.on("tap", "node", (event) => {
      const node = event.target;
      onSelect?.({
        id: node.data("id"),
        label: node.data("holder"),
        risk: node.data("risk"),
        country: node.data("country"),
        degree: Math.round(node.degree()),
        account_type: "",
        kyc_status: "",
      });
    });

    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges, highlightCycles]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.nodes().forEach((node) => {
      node.data("isSelected", node.id() === selectedId ? 1 : 0);
    });
  }, [selectedId]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-white/[0.06] bg-black/35">
      <div ref={containerRef} style={{ height }} className="w-full" />
      <div className="absolute bottom-3 right-3 flex flex-col gap-1.5">
        <button
          onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 1.25)}
          className="rounded-md border border-white/10 bg-black/60 p-1.5 text-mist transition hover:text-neon"
          title="Zoom in"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 0.8)}
          className="rounded-md border border-white/10 bg-black/60 p-1.5 text-mist transition hover:text-neon"
          title="Zoom out"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => cyRef.current?.fit(undefined, 30)}
          className="rounded-md border border-white/10 bg-black/60 p-1.5 text-mist transition hover:text-neon"
          title="Fit"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="absolute left-3 top-3 flex flex-wrap gap-2 font-mono text-[9px] uppercase tracking-wider text-mist">
        <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-emerald" />low</span>
        <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-amber" />moderate</span>
        <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-orange-400" />high</span>
        <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-rose-400" />critical</span>
      </div>
    </div>
  );
}
