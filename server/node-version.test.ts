import { describe, expect, it } from "vitest";
import { isPatchedNode } from "./index";

describe("isPatchedNode (October 2026 Node security release)", () => {
  it("accepts the fixed releases and later", () => {
    for (const v of ["v22.23.4", "v22.24.0", "v24.22.1", "v24.23.0", "v26.12.1", "v27.0.0"]) {
      expect(isPatchedNode(v)).toBe(true);
    }
  });

  it("flags anything older, including unsupported lines", () => {
    for (const v of ["v20.19.0", "v22.23.3", "v24.19.0", "v24.22.0", "v26.12.0", "v25.1.0"]) {
      expect(isPatchedNode(v)).toBe(false);
    }
  });
});
