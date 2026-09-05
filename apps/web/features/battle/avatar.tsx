import type { Creator } from '@cbm/domain/types';

/** Avatar mit Seitenfarbe als Ring; ohne Bild die Initiale (Mono). */
export function Avatar({ creator, side, size = 32 }: { creator: Creator; side: 'A' | 'B'; size?: number }) {
  const color = side === 'A' ? 'var(--side-a)' : 'var(--side-b)';
  const base = {
    width: size,
    height: size,
    borderRadius: 999,
    flex: 'none',
    border: `2px solid ${color}`,
    background: 'var(--bg4)',
  } as const;
  return creator.avatar ? (
    // Plain <img>: TikTok-CDN ohne feste Domain, next/image lohnt für 26–40 px Avatare nicht.
    <img src={creator.avatar} alt="" width={size} height={size} style={{ ...base, objectFit: 'cover' }} />
  ) : (
    <span
      aria-hidden
      className="mono"
      style={{ ...base, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: Math.max(10, size * 0.34), color: 'var(--text-2)' }}
    >
      {(creator.nickname || creator.displayId).slice(0, 1).toUpperCase()}
    </span>
  );
}
