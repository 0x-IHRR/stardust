import {
  type GlassOpacity,
  MAX_GLASS_OPACITY,
  MIN_GLASS_OPACITY,
} from "@t3tools/contracts/settings";

/** The glass opacity setting's default (80), where the workbench shows the approved A2 material. */
const A2_GLASS_OPACITY = 80;

/** Interpolates from the clear end through the A2 look at 80 to the opaque end. */
function along(opacity: number, clear: number, a2: number, opaque: number): number {
  const value =
    opacity <= A2_GLASS_OPACITY
      ? clear +
        ((a2 - clear) * (opacity - MIN_GLASS_OPACITY)) / (A2_GLASS_OPACITY - MIN_GLASS_OPACITY)
      : a2 +
        ((opaque - a2) * (opacity - A2_GLASS_OPACITY)) / (MAX_GLASS_OPACITY - A2_GLASS_OPACITY);
  return Math.round(value * 1000) / 1000;
}

/**
 * The workbench's Liquid Glass fill and the conversation plane under it, from the glass opacity
 * slider (40 clearest, 80 default, 100 opaque). The same slider drives --glass-opacity for menus,
 * dialogs and the classic composer; workdeskGlass.css reads these as alpha values.
 */
export function liquidGlassAlphas(opacity: GlassOpacity): {
  glass: number;
  plane: number;
  shade: number;
} {
  return {
    glass: along(opacity, 0.3, 0.56, 0.94),
    plane: along(opacity, 0.66, 0.82, 0.98),
    // The window's neutral light-and-shade wash: strongest behind the clearest glass, none at all
    // when the glass is opaque, so the window is then plain grey.
    shade: along(opacity, 1, 0.6, 0),
  };
}

export function applyLiquidGlassOpacity(root: HTMLElement, opacity: GlassOpacity): void {
  const { glass, plane, shade } = liquidGlassAlphas(opacity);
  root.style.setProperty("--lg-glass-alpha", String(glass));
  root.style.setProperty("--lg-plane-alpha", String(plane));
  root.style.setProperty("--lg-window-shade", String(shade));
}
