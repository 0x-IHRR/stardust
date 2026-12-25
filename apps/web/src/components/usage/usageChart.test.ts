import { describe, expect, it } from "vite-plus/test";
import { usageChartFocus, usageCurve } from "./usageChart";

describe("the usage readout and star", () => {
  it("previews points and returns to the pinned period or measured peak", () => {
    const periods = ["morning", "noon", "evening"];
    const values = [0, 500, 25];
    expect(usageChartFocus(periods, values, 2, "morning")).toBe(2);
    expect(usageChartFocus(periods, values, null, "morning")).toBe(0);
    expect(usageChartFocus(periods, values, null, null)).toBe(1);
    expect(usageChartFocus(periods, values, 8, "gone")).toBe(1);
  });
  it("does not invent a peak for empty or all-zero periods", () => {
    expect(usageChartFocus([], [], null, null)).toBe(-1);
    expect(usageChartFocus(["now"], [0], null, null)).toBe(-1);
  });
  it("keeps curve control points inside the measured range, including a zero minimum", () => {
    expect(usageCurve([])).toBe("");
    expect(usageCurve([[1, 3]])).toBe("M 1 3");
    expect(
      usageCurve([
        [1, 3],
        [3, 0],
        [5, 8],
      ]),
    ).toBe("M 1 3 C 2 3 2 0 3 0 C 4 0 4 8 5 8");
  });
});
