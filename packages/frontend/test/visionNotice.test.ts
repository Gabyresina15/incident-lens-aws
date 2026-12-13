import { describe, expect, it } from "vitest";
import { visionNotice } from "../src/lib/visionNotice";

describe("screenshot notice", () => {
  it("never says the screenshot was processed when there is no summary", () => {
    for (const mode of ["demo", "live"] as const) {
      expect(visionNotice(mode)).not.toMatch(/procesada|analizada/);
    }
    expect(visionNotice("live")).toContain("no confirma");
    expect(visionNotice("demo")).toContain("muestra");
  });

  it("shows the summary when there is one", () => {
    expect(visionNotice("live", "p99 spike")).toBe("p99 spike");
  });
});
