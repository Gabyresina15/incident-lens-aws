import type { CausalGraph } from "@incidentlens/contracts";
import { getViewportForBounds } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { FIT_VIEW_OPTIONS, layoutCausalGraph, NODE_HEIGHT, NODE_WIDTH } from "../src/lib/graphLayout";

function chain(length: number): CausalGraph {
  const ids = Array.from({ length }, (_, i) => `n${i}`);
  return {
    rootCauseNodeId: "n0",
    nodes: ids.map((id) => ({ id, label: id, service: id, kind: "OTHER", role: "SYMPTOM", confidence: 1, summary: id, citationIds: ["c"] })),
    edges: ids.slice(1).map((target, i) => ({ id: `e${i}`, source: ids[i]!, target, label: "x", confidence: 1, citationIds: ["c"] })),
  };
}

describe("causal graph fit", () => {
  const fit = (length: number, width: number, height: number) => {
    const positions = [...layoutCausalGraph(chain(length)).values()];
    const x = Math.min(...positions.map((p) => p.x));
    const y = Math.min(...positions.map((p) => p.y));
    const bounds = {
      x,
      y,
      width: Math.max(...positions.map((p) => p.x)) + NODE_WIDTH - x,
      height: Math.max(...positions.map((p) => p.y)) + NODE_HEIGHT - y,
    };
    const { minZoom, maxZoom, padding } = FIT_VIEW_OPTIONS;
    return { bounds, view: getViewportForBounds(bounds, width, height, minZoom, maxZoom, padding) };
  };

  // Canvas sizes: the graph column on a 1440 px and a 1280 px screen, and a narrow phone.
  it.each([
    [4, 800, 560],
    [4, 712, 560],
    [6, 712, 560],
    [4, 328, 420],
  ])("shows a whole chain of %i nodes in a %i x %i canvas", (length, width, height) => {
    const { bounds, view } = fit(length, width, height);
    expect(bounds.x * view.zoom + view.x).toBeGreaterThanOrEqual(0);
    expect((bounds.x + bounds.width) * view.zoom + view.x).toBeLessThanOrEqual(width);
    expect(bounds.y * view.zoom + view.y).toBeGreaterThanOrEqual(0);
    expect((bounds.y + bounds.height) * view.zoom + view.y).toBeLessThanOrEqual(height);
  });

  it("keeps a four-node chain readable on a 1440 x 900 screen", () => {
    expect(fit(4, 800, 560).view.zoom).toBeGreaterThanOrEqual(0.7);
  });
});
