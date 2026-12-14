import { describe, expect, it } from "vitest";
import stackSource from "../../../infra/lib/incident-lens-stack.ts?raw";
import { PIPELINE_STAGES } from "../src/lib/pipelineStages";

describe("pipeline stepper", () => {
  it("shows exactly the states of the Step Functions pipeline, in order", () => {
    const states = [...stackSource.matchAll(/\bstep\("(\w+)",/g)].map((match) => match[1]);
    expect(states.length).toBeGreaterThan(0);
    expect(PIPELINE_STAGES.map((stage) => stage.state)).toEqual(states);
  });
});
