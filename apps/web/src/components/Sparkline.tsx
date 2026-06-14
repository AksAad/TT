// Hand-rolled SVG line chart. No chart libraries by design.

interface Point {
  value: number;
  color?: string;
}

interface SparklineProps {
  points: Point[];
  width?: number;
  height?: number;
  min?: number;
  max?: number;
  stroke?: string;
  showDots?: boolean;
  ariaLabel?: string;
}

export function Sparkline({
  points,
  width = 480,
  height = 80,
  min,
  max,
  stroke = "var(--accent)",
  showDots = true,
  ariaLabel = "Trend chart",
}: SparklineProps) {
  if (points.length === 0) return null;
  const values = points.map((p) => p.value);
  const lo = min ?? Math.min(...values);
  const hi = max ?? Math.max(...values);
  const span = hi - lo || 1;
  const pad = 6;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;

  const coords = points.map((p, i) => {
    const x = pad + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
    const y = pad + innerH - ((p.value - lo) / span) * innerH;
    return { x, y, color: p.color };
  });

  const path = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height={height}
      preserveAspectRatio="none"
      role="img"
      aria-label={ariaLabel}
    >
      <path d={path} fill="none" stroke={stroke} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      {showDots &&
        coords.map((c, i) => (
          <circle key={i} cx={c.x} cy={c.y} r="2.5" fill={c.color ?? stroke} />
        ))}
    </svg>
  );
}
