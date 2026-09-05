'use client';
// Sparkline P(A) nur im Sichtbereich (IntersectionObserver), sonst leer — spart rAF-Loops.
import { useEffect, useRef, useState } from 'react';
import { LiveChart } from '../../components/chart/live-chart.tsx';

export function Sparkline({ points, value }: { points: { t: number; pA: number }[]; value: number | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e?.isIntersecting ?? false), { rootMargin: '80px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const data = points.map((p) => ({ time: p.t / 1000, value: p.pA / 100 }));
  return (
    <div ref={ref} style={{ width: '100%', height: '100%' }}>
      {visible && value != null && data.length > 1 && (
        <LiveChart
          data={data}
          value={value / 100}
          color={value >= 5000 ? '#FF5C3A' : '#35E6E1'}
          window={300}
          grid={false}
          badge={false}
          momentum={false}
          timeAxis={false}
          scrub={false}
          pulse={false}
          fill
          yDomain={[0, 100]}
          lineWidth={1.5}
          padding={{ top: 2, right: 6, bottom: 2, left: 0 }}
        />
      )}
    </div>
  );
}
