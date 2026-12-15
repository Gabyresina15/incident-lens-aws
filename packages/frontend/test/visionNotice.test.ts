import { describe, expect, it } from "vitest";
import { visionNotice } from "../src/lib/visionNotice";

describe("screenshot notice", () => {
  it("never says the screenshot was processed when there is no summary", () => {
    expect(visionNotice()).not.toMatch(/procesada|analizada/);
    expect(visionNotice()).toContain("no confirma");
  });

  it("shows the summary when there is one", () => {
    expect(visionNotice("p99 spike")).toBe("p99 spike");
  });
});
