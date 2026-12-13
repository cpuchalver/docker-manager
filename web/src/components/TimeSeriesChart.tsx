import { useEffect, useMemo, useRef, useState } from 'react';

export interface Series {
  key: string;
  label: string;
  color: string;
}

interface Props<T extends { t: number }> {
  data: T[];
  series: Series[];
  value: (d: T, key: string) => number;
  format: (v: number) => string;
  /** Lower bound of the y domain is always 0; this sets a minimum upper bound. */
  minMax?: number;
  /**
   * Maximum time window ending now (ms). The axis shows the data's own span,
   * clamped between `minWindowMs` and this, so a fresh series isn't squashed into a corner.
   */
  windowMs?: number;
  minWindowMs?: number;
  height?: number;
  area?: boolean;
  ariaLabel: string;
}

const PAD = { top: 12, right: 12, bottom: 22, left: 56 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const timeFmtSec = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * Small dependency-free SVG line/area chart: one y axis starting at 0,
 * recessive grid, crosshair + tooltip listing every series at the hovered time.
 */
export function TimeSeriesChart<T extends { t: number }>({
  data,
  series,
  value,
  format,
  minMax = 0,
  windowMs,
  minWindowMs = 60_000,
  height = 180,
  area = true,
  ariaLabel,
}: Props<T>) {
  const ref = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(200, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  const { x, y, yMax, t0, t1 } = useMemo(() => {
    const t1 = windowMs ? Date.now() : (data[data.length - 1]?.t ?? Date.now());
    const span = data.length ? t1 - data[0].t : 0;
    const t0 = t1 - Math.max(minWindowMs, Math.min(windowMs ?? Infinity, span));
    let max = minMax;
    for (const d of data) for (const s of series) max = Math.max(max, value(d, s.key));
    const yMax = niceMax(max * 1.1);
    const iw = width - PAD.left - PAD.right;
    const ih = height - PAD.top - PAD.bottom;
    return {
      t0,
      t1,
      yMax,
      x: (t: number) => PAD.left + ((t - t0) / Math.max(1, t1 - t0)) * iw,
      y: (v: number) => PAD.top + ih - (v / yMax) * ih,
    };
  }, [data, series, value, minMax, windowMs, minWindowMs, width, height]);

  const baseline = height - PAD.bottom;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const xTicks = 5;
  const fmtT = t1 - t0 <= 10 * 60_000 ? timeFmtSec : timeFmt;

  const onMove = (e: React.PointerEvent) => {
    if (!data.length || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = 0;
    let bestD = Infinity;
    data.forEach((d, i) => {
      const dist = Math.abs(x(d.t) - px);
      if (dist < bestD) {
        bestD = dist;
        best = i;
      }
    });
    setHover(best);
  };

  const h = hover !== null ? data[hover] : null;

  return (
    <div className="relative">
      {series.length > 1 && (
        <div className="mb-2 flex gap-4 text-xs text-slate-400">
          {series.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3 rounded" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
      <svg
        ref={ref}
        width="100%"
        height={height}
        role="img"
        aria-label={ariaLabel}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        className="block touch-none select-none"
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} stroke="#232e42" strokeDasharray={v === 0 ? undefined : '2 4'} />
            <text x={PAD.left - 8} y={y(v)} dy="0.32em" textAnchor="end" className="fill-slate-500 text-[10px] tabular-nums">
              {format(v)}
            </text>
          </g>
        ))}
        {Array.from({ length: xTicks }, (_, i) => t0 + ((t1 - t0) * i) / (xTicks - 1)).map((t, i) => (
          <text
            key={i}
            x={x(t)}
            y={height - 6}
            textAnchor={i === 0 ? 'start' : i === xTicks - 1 ? 'end' : 'middle'}
            className="fill-slate-500 text-[10px] tabular-nums"
          >
            {fmtT.format(t)}
          </text>
        ))}
        {series.map((s) => {
          const pts = data.map((d) => `${x(d.t).toFixed(1)},${y(value(d, s.key)).toFixed(1)}`);
          if (pts.length < 2) return null;
          return (
            <g key={s.key}>
              {area && series.length === 1 && (
                <path
                  d={`M${pts[0].split(',')[0]},${baseline}L${pts.join('L')}L${pts[pts.length - 1].split(',')[0]},${baseline}Z`}
                  fill={s.color}
                  opacity={0.12}
                />
              )}
              <polyline points={pts.join(' ')} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            </g>
          );
        })}
        {h && (
          <g>
            <line x1={x(h.t)} x2={x(h.t)} y1={PAD.top} y2={baseline} stroke="#64748b" strokeWidth={1} />
            {series.map((s) => (
              <circle key={s.key} cx={x(h.t)} cy={y(value(h, s.key))} r={4} fill={s.color} stroke="#111827" strokeWidth={2} />
            ))}
          </g>
        )}
        {data.length < 2 && (
          <text x={width / 2} y={height / 2} textAnchor="middle" className="fill-slate-500 text-xs">
            Collecte en cours…
          </text>
        )}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-6 z-10 min-w-32 rounded-lg border border-line bg-bg/95 px-3 py-2 text-xs shadow-xl"
          style={{ left: Math.min(x(h.t) + 12, width - 150) }}
        >
          <p className="mb-1 text-slate-500">{timeFmtSec.format(h.t)}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center gap-2">
              <span className="inline-block h-0.5 w-3 rounded" style={{ background: s.color }} />
              <span className="font-semibold tabular-nums text-slate-100">{format(value(h, s.key))}</span>
              {series.length > 1 && <span className="text-slate-500">{s.label}</span>}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Dark-mode categorical slots 1-2 (validated against the panel surface). */
export const SERIES_COLORS = ['#338ced', '#e76624'] as const;
