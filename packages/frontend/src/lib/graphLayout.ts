import type { CausalGraph } from "@incidentlens/contracts";

export interface PositionedNode {
  id: string;
  x: number;
  y: number;
}

export const NODE_WIDTH = 238;
export const NODE_HEIGHT = 114;
/** Low enough for long chains to fit whole; the reader can zoom back in. */
export const MIN_ZOOM = 0.2;
export const FIT_VIEW_OPTIONS = { padding: 0.06, minZoom: MIN_ZOOM, maxZoom: 1.2 };

/**
 * Computes a deterministic top-to-bottom topological DAG layout for CausalGraph. The canvas is
 * about as tall as it is wide, so a causal chain reads larger downwards than sideways.
 * Node height is about 114px -> 180px row spacing leaves room for the edge pills.
 */
export function layoutCausalGraph(graph: CausalGraph): Map<string, PositionedNode> {
  const depth = new Map<string, number>();
  for (const node of graph.nodes) {
    depth.set(node.id, 0);
  }

  const maxPasses = Math.max(1, graph.nodes.length);
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (const edge of graph.edges) {
      const srcDepth = depth.get(edge.source) ?? 0;
      const tgtDepth = depth.get(edge.target) ?? 0;
      if (srcDepth + 1 > tgtDepth) {
        depth.set(edge.target, srcDepth + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const rows = new Map<number, string[]>();
  for (const node of graph.nodes) {
    const row = depth.get(node.id) ?? 0;
    const list = rows.get(row) ?? [];
    list.push(node.id);
    rows.set(row, list);
  }

  const colSpacing = 270;
  const rowSpacing = 180;
  const result = new Map<string, PositionedNode>();

  const maxRowSize = Math.max(1, ...Array.from(rows.values()).map((r) => r.length));
  const totalWidth = (maxRowSize - 1) * colSpacing;

  for (const [row, ids] of rows.entries()) {
    const xOffset = (totalWidth - (ids.length - 1) * colSpacing) / 2;
    ids.forEach((id, colIdx) => {
      result.set(id, {
        id,
        x: 24 + xOffset + colIdx * colSpacing,
        y: 28 + row * rowSpacing,
      });
    });
  }

  return result;
}
