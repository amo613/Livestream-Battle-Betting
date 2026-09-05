'use client';
// Momentum (Regel 9, Sofascore-Stil): vorzeichenbehaftete Fläche aus den Score-Deltas der
// letzten 90 s. Über der Mitte drückt A (Koralle), darunter B (Cyan). Reines SVG.
const WINDOW_MS = 90_000;
const BUCKET_MS = 3_000;

export const momentumBuckets = (history: { t: number; a: number; b: number }[], nowMs: number): number[] => {
  const n = WINDOW_MS / BUCKET_MS;
  const out = new Array<number>(n).fill(0);
  for (let i = 1; i < history.length; i++) {
    const p = history[i]!;
    const q = history[i - 1]!;
    const age = nowMs - p.t;
    if (age < 0 || age >= WINDOW_MS) continue;
    const idx = n - 1 - Math.floor(age / BUCKET_MS);
    out[idx] = (out[idx] ?? 0) + (p.a - q.a) - (p.b - q.b);
  }
  return out;
};

export function Momentum({ history }: { history: { t: number; a: number; b: number }[] }) {
  const last = history[history.length - 1]?.t ?? Date.now();
  const buckets = momentumBuckets(history, last);
  const max = Math.max(1, ...buckets.map((v) => Math.abs(v)));
  const w = 100;
  const h = 36;
  const mid = h / 2;
  const bw = w / buckets.length;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" width="100%" height="100%" aria-label="Momentum">
      <line x1="0" x2={w} y1={mid} y2={mid} stroke="var(--line-strong)" strokeWidth="0.5" strokeDasharray="1 1.4" />
      {buckets.map((v, i) => {
        const bh = (Math.abs(v) / max) * (mid - 2);
        return (
          <rect
            key={i}
            x={i * bw + 0.3}
            width={Math.max(0.4, bw - 0.6)}
            y={v >= 0 ? mid - bh : mid}
            height={bh}
            fill={v >= 0 ? 'var(--side-a)' : 'var(--side-b)'}
            opacity={0.85}
            style={{ transition: 'y var(--tick) var(--ease), height var(--tick) var(--ease)' }}
          />
        );
      })}
    </svg>
  );
}
