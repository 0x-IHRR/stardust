/** Hover temporarily previews a point. A pinned period survives pointer exit, even if it has no use. */
export function usageChartFocus(
  periods: readonly string[],
  values: readonly number[],
  hoveredIndex: number | null,
  selectedPeriod: string | null,
): number {
  if (hoveredIndex !== null && periods[hoveredIndex] !== undefined) return hoveredIndex;
  if (selectedPeriod !== null) {
    const pinned = periods.indexOf(selectedPeriod);
    if (pinned !== -1) return pinned;
  }
  const peak = Math.max(0, ...values);
  return peak > 0 ? values.indexOf(peak) : -1;
}

/** Each segment stays inside the two measured values. No overshooting at peaks or negative costs. */
export function usageCurve(points: readonly (readonly [number, number])[]): string {
  return points
    .map(([x, y], i) => {
      const previous = points[i - 1];
      if (!previous) return `M ${x} ${y}`;
      const mid = (previous[0] + x) / 2;
      return `C ${mid} ${previous[1]} ${mid} ${y} ${x} ${y}`;
    })
    .join(" ");
}
