/** The same little star marks the inspected value and anchors the quota compass. */
export function UsageStar({
  x,
  y,
  size,
}: {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}) {
  return (
    <svg
      data-usage-star=""
      x={x - size / 2}
      y={y - size / 2}
      width={size}
      height={size}
      viewBox="0 0 34 34"
      aria-hidden
      pointerEvents="none"
    >
      <path
        d="M14 4.6Q17 -.8 20 4.6L23.3 10 29.2 11.4Q34 12.6 30.7 16.5L26.4 21.5 27 28Q27.5 33 22.7 31L17 28.5 11.3 31Q6.5 33 7 28L7.6 21.5 3.3 16.5Q0 12.6 4.8 11.4L10.7 10Z"
        fill="var(--usage-star)"
        stroke="var(--surface)"
        strokeWidth="1.6"
      />
      <g fill="var(--usage-star-eye)">
        <rect x="11.6" y="14.2" width="3.5" height="7.7" rx="2" />
        <rect x="19.1" y="14.2" width="3.5" height="7.7" rx="2" />
      </g>
    </svg>
  );
}

export function UsageChartMarker({
  x,
  y,
  baseline,
}: {
  readonly x: number;
  readonly y: number;
  readonly baseline?: number;
}) {
  return (
    <g data-ctv9="chart-marker" pointerEvents="none" aria-hidden transform={`translate(${x} ${y})`}>
      {baseline !== undefined ? (
        <line
          x1={0}
          y1={8}
          x2={0}
          y2={Math.max(8, baseline - y)}
          stroke="var(--ac)"
          strokeDasharray="3 3"
          opacity=".7"
        />
      ) : null}
      <UsageStar x={0} y={-4} size={24} />
    </g>
  );
}

export function UsageRateArc({
  rate,
  kind,
}: {
  readonly rate: number;
  readonly kind: "cost-save-arc" | "tok-cache-arc";
}) {
  const angle = rate * Math.PI * 2;
  return (
    <>
      <circle cx="66" cy="66" r="52" fill="none" stroke="var(--r0)" strokeWidth="9" />
      <circle
        data-ctv9={kind}
        cx="66"
        cy="66"
        r="52"
        fill="none"
        stroke={kind === "cost-save-arc" ? "var(--savings)" : "var(--ac)"}
        strokeWidth="9"
        strokeLinecap="round"
        pathLength="1"
        strokeDasharray={`${rate} 1`}
        opacity={rate > 0 ? 1 : 0}
        transform="rotate(-90 66 66)"
      />
      {rate > 0 ? (
        <circle
          cx={66 + 52 * Math.sin(angle)}
          cy={66 - 52 * Math.cos(angle)}
          r="2.9"
          fill="var(--surface)"
        />
      ) : null}
    </>
  );
}
