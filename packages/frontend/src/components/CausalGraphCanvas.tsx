import { useMemo } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import type { CausalGraph, CausalNode } from "@incidentlens/contracts";
import {
  AlertOctagon,
  Box,
  Cpu,
  Database,
  Globe,
  Layers,
  Network,
} from "lucide-react";
import { layoutCausalGraph } from "../lib/graphLayout";

type CausalNodeData = {
  causalNode: CausalNode;
  isRootCause: boolean;
  isSelected: boolean;
};

type CausalFlowNode = Node<CausalNodeData, "causalService">;

function kindIcon(kind: CausalNode["kind"]) {
  switch (kind) {
    case "API_GATEWAY":
      return Network;
    case "LAMBDA":
      return Cpu;
    case "DATABASE":
      return Database;
    case "QUEUE":
      return Layers;
    case "EXTERNAL":
      return Globe;
    case "OTHER":
      return Box;
  }
}

function CausalServiceNode({ data }: NodeProps<CausalFlowNode>) {
  const { causalNode, isRootCause, isSelected } = data;
  const Icon = kindIcon(causalNode.kind);

  const roleBadgeStyle =
    causalNode.role === "ROOT_CAUSE"
      ? "bg-rose-500/25 text-rose-200 border-rose-500/60"
      : causalNode.role === "PROPAGATION"
        ? "bg-amber-500/20 text-amber-200 border-amber-500/40"
        : "bg-sky-500/20 text-sky-200 border-sky-500/40";

  return (
    <div
      className={`relative w-[250px] rounded-xl border px-3.5 py-3 shadow-xl transition cursor-pointer select-none ${
        isRootCause
          ? "border-rose-500 bg-rose-950/75 shadow-rose-950/60 ring-2 ring-rose-500/70"
          : isSelected
            ? "border-cyan-400 bg-slate-900 shadow-cyan-950/50 ring-2 ring-cyan-400/50"
            : "border-slate-700 bg-slate-900/95 hover:border-slate-500"
      }`}
    >
      {isRootCause && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-1 rounded-xl border-2 border-rose-500/80 animate-pulse"
        />
      )}

      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !bg-slate-400 !border-slate-900"
      />

      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
              isRootCause
                ? "bg-rose-500/20 border-rose-400/50 text-rose-300"
                : "bg-slate-800 border-slate-700 text-cyan-300"
            }`}
          >
            {isRootCause ? <AlertOctagon className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-mono uppercase tracking-wide text-slate-300 truncate">
              {causalNode.service} · {causalNode.kind}
            </div>
            <div className="text-xs font-semibold text-slate-100 leading-snug line-clamp-2">
              {causalNode.label}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 text-[10px]">
        <span className={`rounded border px-1.5 py-0.5 font-bold uppercase ${roleBadgeStyle}`}>
          {causalNode.role.replace("_", " ")}
        </span>
        <div className="flex items-center gap-2 font-mono text-slate-300">
          <span>{Math.round(causalNode.confidence * 100)}%</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300 border border-slate-700">
            {causalNode.citationIds.length} cit
          </span>
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!h-2.5 !w-2.5 !bg-slate-400 !border-slate-900"
      />
    </div>
  );
}

const nodeTypes = { causalService: CausalServiceNode };

/** maxZoom keeps small graphs (the 2-node abstention case) from being blown up past the canvas. */
const FIT_VIEW_OPTIONS = { padding: 0.25, maxZoom: 1.15 };

interface CausalGraphCanvasProps {
  incidentId: string;
  causalGraph: CausalGraph;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

export function CausalGraphCanvas({
  incidentId,
  causalGraph,
  selectedNodeId,
  onSelectNode,
}: CausalGraphCanvasProps) {
  const positions = useMemo(() => layoutCausalGraph(causalGraph), [causalGraph]);

  const nodes: CausalFlowNode[] = useMemo(
    () =>
      causalGraph.nodes.map((cn) => {
        const pos = positions.get(cn.id) ?? { id: cn.id, x: 40, y: 40 };
        return {
          id: cn.id,
          type: "causalService",
          position: { x: pos.x, y: pos.y },
          // The MiniMap draws nothing without dimensions; the rendered size is measured from the DOM.
          initialWidth: 250,
          initialHeight: 100,
          selected: cn.id === selectedNodeId,
          data: {
            causalNode: cn,
            isRootCause:
              cn.id === causalGraph.rootCauseNodeId || cn.role === "ROOT_CAUSE",
            isSelected: cn.id === selectedNodeId,
          },
        };
      }),
    [causalGraph.nodes, causalGraph.rootCauseNodeId, positions, selectedNodeId],
  );

  const edges: Edge[] = useMemo(
    () =>
      causalGraph.edges.map((ce) => ({
        id: ce.id,
        source: ce.source,
        target: ce.target,
        label: ce.label ? `${ce.label} (${Math.round(ce.confidence * 100)}%)` : undefined,
        animated: ce.source === causalGraph.rootCauseNodeId,
        style: {
          stroke: ce.source === causalGraph.rootCauseNodeId ? "#f43f5e" : "#38bdf8",
          strokeWidth: 2,
        },
        labelStyle: {
          fill: "#f1f5f9",
          fontSize: 11,
          fontFamily: "ui-monospace, monospace",
        },
        labelBgStyle: {
          fill: "#0f172a",
          fillOpacity: 0.9,
        },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 4,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: ce.source === causalGraph.rootCauseNodeId ? "#f43f5e" : "#38bdf8",
        },
      })),
    [causalGraph.edges, causalGraph.rootCauseNodeId],
  );

  return (
    <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden h-[460px] lg:h-[600px]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Interactive Causal Graph
          </h2>
          <p className="text-[11px] text-slate-300">
            Click any node to inspect verbatim log lines, matched postmortems &amp; CLI runbooks
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1.5 text-rose-300">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse" />
            Root Cause
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-300">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
            Propagation
          </span>
          <span className="inline-flex items-center gap-1.5 text-sky-300">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
            Symptom
          </span>
        </div>
      </div>

      <div className="flex-1 bg-slate-950">
        {nodes.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6 text-sm text-slate-400">
            No causal graph nodes were emitted for this incident.
          </div>
        ) : (
          <ReactFlow
            // A new incident remounts the flow, so fitView runs again once its nodes are measured.
            key={incidentId}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodeClick={(_event, node) => onSelectNode(node.id)}
            fitView
            fitViewOptions={FIT_VIEW_OPTIONS}
            nodesDraggable={true}
            nodesConnectable={false}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#1e293b" gap={20} size={1} />
            <Controls showInteractive={false} fitViewOptions={FIT_VIEW_OPTIONS} />
            <MiniMap
              // Small so it does not cover nodes; hidden on phones, where it always would.
              style={{ width: 120, height: 80 }}
              className="!hidden sm:!block"
              nodeColor={(n) => {
                const d = n.data as CausalNodeData | undefined;
                if (d?.isRootCause) return "#f43f5e";
                if (d?.causalNode.role === "PROPAGATION") return "#f59e0b";
                return "#38bdf8";
              }}
              maskColor="rgba(2, 6, 23, 0.75)"
            />
          </ReactFlow>
        )}
      </div>
    </div>
  );
}
