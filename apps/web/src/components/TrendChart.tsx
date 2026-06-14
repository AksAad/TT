// TrendChart — SVG line chart with dynamic y-axis scaling, x-axis date labels,
// hover tooltip, and responsive width via viewBox. No chart libraries.

import { useMemo, useState } from "react";

export interface TrendPoint {
  date: string;
  value: number;
  color?: string;
}

interface TrendChartProps {
  points: TrendPoint[];
  height?: number;
  stroke?: string;
  fixedMin?: number;
  fixedMax?: number;
  yFormatter?: (value: number) => string;
  xLabelEvery?: number;
  ariaLabel?: string;
}

const VIEW_W = 700;

export function TrendChart({
  points,
  height = 140,
  stroke = "var(--accent)",
  fixedMin,
  fixedMax,
  yFormatter = (v) => String(Math.round(v)),
  xLabelEvery,
  ariaLabel = "Trend chart",
}: TrendChartProps) {
  const [hover, setHover] = useState<number | null>(null);

  const { coords, lo, hi, ticks } = useMemo(() => {
    if (points.length === 0) return { coords: [], lo: 0, hi: 1, ticks: [] as number[] };
    const values = points.map((p) => p.value);
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const lo = fixedMin ?? (rawMin === rawMax ? Math.floor(rawMin * 0.9) || 0 : Math.floor(rawMin * 0.9));
    const hi = fixedMax ?? (rawMin === rawMax ? Math.ceil(rawMax * 1.1) || 1 : Math.ceil(rawMax * 1.1));
    const span = hi - lo || 1;
    const padL = 44;
    const padR = 12;
    const padT = 10;
    const padB = 22;
    const innerW = VIEW_W - padL - padR;
    const innerH = height - padT - padB;
    const coords = points.map((p, i) => {
      const x = padL + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
      const y = padT + innerH - ((p.value - lo) / span) * innerH;
      return { x, y, point: p, padL, padR, padT, padB, innerW, innerH };
    });
    const ticks = [lo, lo + span / 2, hi];
    return { coords, lo, hi, ticks };
  }, [points, height, fixedMin, fixedMax]);

  if (points.length === 0) return null;
  const path = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const step = xLabelEvery ?? Math.max(1, Math.ceil(points.length / 6));

  const hovered = hover !== null ? coords[hover] : null;

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${height}`}
      width="100%"
      height={height}
      role="img"
      aria-label={ariaLabel}
      style={{ display: "block" }}
      onMouseLeave={() => setHover(null)}
    >
      {/* Y-axis ticks + gridlines */}
      {ticks.map((t, i) => {
        const padL = 44;
        const padR = 12;
        const padT = 10;
        const padB = 22;
        const innerH = height - padT - padB;
        const span = hi - lo || 1;
        const y = padT + innerH - ((t - lo) / span) * innerH;
        return (
          <g key={i}>
            <line x1={padL} x2={VIEW_W - padR} y1={y} y2={y} stroke="var(--border)" strokeDasharray="2 3" />
            <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9" fill="var(--text-faint)" fontFamily="var(--mono)">
              {yFormatter(t)}
            </text>
          </g>
        );
      })}

      {/* X-axis labels */}
      {points.map((p, i) =>
        i % step === 0 || i === points.length - 1 ? (
          <text
            key={i}
            x={coords[i].x}
            y={height - 6}
            textAnchor="middle"
            fontSize="9"
            fill="var(--text-faint)"
            fontFamily="var(--mono)"
          >
            {shortDate(p.date)}
          </text>
        ) : null,
      )}

      {/* Line */}
      <path d={path} fill="none" stroke={stroke} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />

      {/* Dots + hover targets */}
      {coords.map((c, i) => (
        <g key={i}>
          <circle cx={c.x} cy={c.y} r="2.5" fill={c.point.color ?? stroke} />
          <rect
            x={c.x - 10}
            y={0}
            width={20}
            height={height}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
          />
        </g>
      ))}

      {/* Hover tooltip */}
      {hovered && (
        <g pointerEvents="none">
          <line x1={hovered.x} x2={hovered.x} y1={10} y2={height - 22} stroke="var(--accent)" strokeDasharray="3 3" />
          <g transform={`translate(${Math.min(hovered.x + 8, VIEW_W - 130)}, ${Math.max(hovered.y - 26, 12)})`}>
            <rect width="120" height="26" fill="var(--bg-raised)" stroke="var(--border-strong)" />
            <text x="6" y="11" fontSize="9" fill="var(--text-dim)" fontFamily="var(--mono)">
              {shortDate(hovered.point.date)}
            </text>
            <text x="6" y="22" fontSize="11" fill="var(--text)" fontFamily="var(--mono)" fontWeight="600">
              {yFormatter(hovered.point.value)}
            </text>
          </g>
        </g>
      )}
    </svg>
  );
}

function shortDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${m}-${day}`;
}
