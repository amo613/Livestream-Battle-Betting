'use client';
// „Live now“ auf der Creator-Seite: aus dem Live-Store, ohne Server-Roundtrip.
import Link from 'next/link';
import { useLive } from '../../lib/live-store.tsx';

export function LiveNow({ userId }: { userId: string }) {
  const { battles } = useLive();
  const live = Object.values(battles).find((b) => b.status === 'running' && (b.creatorA.userId === userId || b.creatorB.userId === userId));
  if (!live) return null;
  const opp = live.creatorA.userId === userId ? live.creatorB : live.creatorA;
  return (
    <Link href={`/b/${live.battleId}`} className="chip chip-accent" style={{ marginTop: 10, display: 'inline-flex', gap: 6 }}>
      <span className="live-dot" aria-hidden /> Live now vs @{opp.displayId}
    </Link>
  );
}
