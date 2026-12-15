import { useMemo } from "react";
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  getSmoothStepPath,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import type { CausalGraph, CausalNode, IncidentStatus } from "@incidentlens/contracts";
import {
  AlertOctagon,
  AlertTriangle,
  Box,
  Cpu,
  Database,
  Globe,
  Layers,
  Network,
} from "lucide-react";
import { FIT_VIEW_OPTIONS, layoutCausalGraph, MIN_ZOOM, NODE_HEIGHT, NODE_WIDTH } from "../lib/graphLayout";

type CausalNodeData = {
  causalNode: CausalNode;
  isRootCause: boolean;
  isSelected: boolean;
};

type CausalFlowNode = Node<CausalNodeData, "causalService">;

type CausalEdgeData = {
  edgeLabel?: string;
  isRootSource: boolean;
};

type CausalFlowEdge = Edge<CausalEdgeData, "causalEdge">;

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

function shortKindLabel(kind: CausalNode["kind"]): string {
  return kind === "API_GATEWAY" ? "API_GW" : kind;
}

function CausalServiceNode({ data }: NodeProps<CausalFlowNode>) {
  const { causalNode, isRootCause, isSelected } = data;
  const Icon = kindIcon(causalNode.kind);

  const roleBadgeStyle =
    causalNode.role === "ROOT_CAUSE"
      ? "bg-rose-500/25 text-rose-200 border-rose-500/60"
      : causalNode.role === "PROPAGATION"
        ? "bg-amber-500/20 text-amber-200 border-amber-500/45"
        : "bg-sky-500/20 text-sky-200 border-sky-500/45";

  return (
    <div
      className={`relative w-[238px] rounded-xl border px-3.5 py-3 shadow-xl transition cursor-pointer select-none ${
        isRootCause
          ? "border-rose-500 bg-[#251019] shadow-rose-950/60 ring-2 ring-rose-500/65"
          : isSelected
            ? "border-cyan-400 bg-[#121c2e] shadow-cyan-950/50 ring-2 ring-cyan-400/50"
            : "border-slate-700/90 bg-[#0f1623] hover:border-slate-500"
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
        position={Position.Top}
        className="!h-2.5 !w-2.5 !bg-slate-400 !border-[#090d16]"
      />

      <div className="flex items-start gap-2.5">
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
            isRootCause
              ? "bg-rose-500/20 border-rose-400/50 text-rose-300"
              : "bg-slate-800/90 border-slate-700 text-cyan-300"
          }`}
        >
          {isRootCause ? <AlertOctagon className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <span
              title={causalNode.service}
              className="min-w-0 truncate text-[11px] font-mono font-medium text-slate-200"
            >
              {causalNode.service}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded border border-slate-700 bg-slate-900/95 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-slate-300">
              {shortKindLabel(causalNode.kind)}
            </span>
          </div>
          <div className="mt-1 text-xs font-semibold text-slate-100 leading-snug line-clamp-2">
            {causalNode.label}
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-[11px]">
        <span className={`rounded-md border px-2 py-0.5 font-bold uppercase ${roleBadgeStyle}`}>
          {causalNode.role.replace("_", " ")}
        </span>
        <div className="flex items-center gap-2 font-mono text-slate-200">
          <span title="Confianza declarada por el modelo">
            {Math.round(causalNode.confidence * 100)}%
          </span>
          <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-200">
            {causalNode.citationIds.length} citas
          </span>
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className="!h-2.5 !w-2.5 !bg-slate-400 !border-[#090d16]"
      />
    </div>
  );
}

function CausalEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  data,
}: EdgeProps<CausalFlowEdge>) {
  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 12,
  });

  return (
    <>
      <BaseEdge id={id} path={edgePath} style={style} markerEnd={markerEnd} />
      {data?.edgeLabel && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            title={data.edgeLabel}
            className={`pointer-events-none max-w-[126px] whitespace-normal text-center leading-tight rounded-md border px-2 py-1 text-[11px] font-mono shadow-lg ${
              data.isRootSource
                ? "border-rose-500/50 bg-[#0b101b] text-rose-200"
                : "border-slate-700 bg-[#0b101b] text-slate-200"
            }`}
          >
            {data.edgeLabel}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { causalService: CausalServiceNode };
const edgeTypes = { causalEdge: CausalEdgeComponent };

interface CausalGraphCanvasProps {
  incidentId: string;
  status: IncidentStatus;
  causalGraph: CausalGraph;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

export function CausalGraphCanvas({
  incidentId,
  status,
  causalGraph,
  selectedNodeId,
  onSelectNode,
}: CausalGraphCanvasProps) {
  const positions = useMemo(() => layoutCausalGraph(causalGraph), [causalGraph]);

  const nodes: CausalFlowNode[] = useMemo(
    () =>
      causalGraph.nodes.map((cn) => {
        const pos = positions.get(cn.id) ?? { id: cn.id, x: 24, y: 28 };
        return {
          id: cn.id,
          type: "causalService",
          position: { x: pos.x, y: pos.y },
          initialWidth: NODE_WIDTH,
          initialHeight: NODE_HEIGHT,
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

  const edges: CausalFlowEdge[] = useMemo(
    () =>
      causalGraph.edges.map((ce) => {
        const isRootSource = ce.source === causalGraph.rootCauseNodeId;
        return {
          id: ce.id,
          type: "causalEdge",
          source: ce.source,
          target: ce.target,
          animated: isRootSource,
          data: {
            edgeLabel: ce.label ? `${ce.label} (${Math.round(ce.confidence * 100)}%)` : undefined,
            isRootSource,
          },
          style: {
            stroke: isRootSource ? "#f43f5e" : "#38bdf8",
            strokeWidth: 2,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: isRootSource ? "#f43f5e" : "#38bdf8",
          },
        };
      }),
    [causalGraph.edges, causalGraph.rootCauseNodeId],
  );

  const noCausalLinks = edges.length === 0 || status === "INSUFFICIENT_EVIDENCE";

  return (
    <div className="flex flex-col rounded-2xl border border-slate-800/90 bg-[#0f1623]/90 overflow-hidden h-[480px] lg:h-[620px]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0b101b] px-4 py-3">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Grafo Causal Interactivo
          </h2>
          <p className="text-xs text-slate-400">
            Haz clic en cualquier nodo para inspeccionar logs literales, postmortems y runbooks CLI
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs">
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

      <div className="relative flex-1 bg-[#090d16]">
        {noCausalLinks && (
          <div className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/45 bg-[#1a150b]/95 px-3.5 py-1.5 text-xs font-medium text-amber-200 shadow-lg">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              <span>Sin vínculo causal verificado — evidencia insuficiente</span>
            </div>
          </div>
        )}

        {nodes.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6 text-center text-sm text-slate-300">
            No se emitieron nodos causales para este incidente.
          </div>
        ) : (
          <ReactFlow
            key={incidentId}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodeClick={(_event, node) => onSelectNode(node.id)}
            fitView
            fitViewOptions={FIT_VIEW_OPTIONS}
            minZoom={MIN_ZOOM}
            nodesDraggable={true}
            nodesConnectable={false}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#1e293b" gap={22} size={1} />
            <Controls showInteractive={false} fitViewOptions={FIT_VIEW_OPTIONS} />
          </ReactFlow>
        )}
      </div>
    </div>
  );
}
