import type { CausalGraph } from "@incidentlens/contracts";

export interface PositionedNode {
  id: string;
  x: number;
  y: number;
}

/**
 * Computes a deterministic left-to-right topological DAG layout for CausalGraph.
 * Edges point from cause -> effect (`source` -> `target`).
 */
export function layoutCausalGraph(graph: CausalGraph): Map<string, PositionedNode> {
  const depth = new Map<string, number>();
  for (const node of graph.nodes) {
    depth.set(node.id, 0);
  }

  // Longest-path layering with cycle guard (up to V passes)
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

  const columns = new Map<number, string[]>();
  for (const node of graph.nodes) {
    const col = depth.get(node.id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(node.id);
    columns.set(col, list);
  }

  const colSpacing = 310;
  const rowSpacing = 155;
  const result = new Map<string, PositionedNode>();

  const maxColSize = Math.max(1, ...Array.from(columns.values()).map((c) => c.length));
  const totalHeight = (maxColSize - 1) * rowSpacing;

  for (const [col, ids] of columns.entries()) {
    const colHeight = (ids.length - 1) * rowSpacing;
    const yOffset = (totalHeight - colHeight) / 2;
    ids.forEach((id, rowIdx) => {
      result.set(id, {
        id,
        x: 40 + col * colSpacing,
        y: 40 + yOffset + rowIdx * rowSpacing,
      });
    });
  }

  return result;
}
