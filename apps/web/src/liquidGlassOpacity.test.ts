import { describe, expect, it } from "vite-plus/test";

import { liquidGlassAlphas } from "./liquidGlassOpacity";

describe("liquidGlassAlphas", () => {
  it("shows the approved A2 material at the default 80 and runs from clear to opaque", () => {
    expect(liquidGlassAlphas(80)).toEqual({ glass: 0.56, plane: 0.82, shade: 0.6 });
    expect(liquidGlassAlphas(40)).toEqual({ glass: 0.3, plane: 0.66, shade: 1 });
    expect(liquidGlassAlphas(100)).toEqual({ glass: 0.94, plane: 0.98, shade: 0 });
    expect(liquidGlassAlphas(60).glass).toBeGreaterThan(0.3);
    expect(liquidGlassAlphas(60).glass).toBeLessThan(0.56);
    expect(liquidGlassAlphas(90).glass).toBeGreaterThan(0.56);
    expect(liquidGlassAlphas(90).glass).toBeLessThan(0.94);
  });

  it("fades the window's neutral wash out as the glass turns opaque", () => {
    expect(liquidGlassAlphas(90).shade).toBeGreaterThan(0);
    expect(liquidGlassAlphas(90).shade).toBeLessThan(0.6);
    expect(liquidGlassAlphas(100).shade).toBe(0);
  });
});
