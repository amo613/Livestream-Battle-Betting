'use client';
// Tickende Zahl (Regel 6/7): der angezeigte Wert lerpt in --tick ms zum Ziel, Layout bewegt
// sich nie (Tabellenziffern, feste Mindestbreite). prefers-reduced-motion ⇒ sofort.
import { useEffect, useRef, useState } from 'react';

const TICK_MS = 240;
const ease = (t: number) => 1 - Math.pow(1 - t, 3); // gleiches Easing wie --ease (out-cubic-ähnlich)

export function useLerped(target: number): number {
  const [shown, setShown] = useState(target);
  const fromRef = useRef(target);
  const shownRef = useRef(target);
  useEffect(() => {
    if (shownRef.current === target) return;
    if (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      shownRef.current = target;
      setShown(target);
      return;
    }
    const from = shownRef.current;
    fromRef.current = from;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / TICK_MS);
      const v = from + (target - from) * ease(t);
      shownRef.current = v;
      setShown(v);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return shown;
}

export function Num({ value, format, className, minCh }: { value: number; format: (v: number) => string; className?: string; minCh?: number }) {
  const shown = useLerped(value);
  const text = format(shown);
  return (
    <span className={`num ${className ?? ''}`} style={{ display: 'inline-block', minWidth: `${minCh ?? text.length}ch`, textAlign: 'right' }}>
      {text}
    </span>
  );
}
