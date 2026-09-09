'use client';
// Creator-Suche in der Leiste: Teilstring über bekannte Creator (/api/creators/search), Enter mit exaktem Handle
// schlägt bei TikTok nach (/api/creators/lookup). Ergebnis ist immer die Creator-Seite.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { CreatorSummary } from '../lib/api-types.ts';
import styles from '../app/layout.module.css';

export function CreatorSearch() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<CreatorSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/creators/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((j: { creators: CreatorSummary[] }) => setHits(j.creators))
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  const go = (handle: string) => {
    setQ('');
    setHits([]);
    setError(null);
    router.push(`/c/${encodeURIComponent(handle)}`);
  };

  const submit = async () => {
    const term = q.trim().replace(/^@/, '');
    if (!term) return;
    if (hits[0]) return go(hits[0].displayId);
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/creators/lookup?handle=${encodeURIComponent(term)}`);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'not found');
      go(((await r.json()) as { displayId: string }).displayId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'not found');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.search} ref={box}>
      <input
        className={styles.searchInput}
        value={q}
        placeholder="Creator handle …"
        aria-label="Search creators"
        onChange={(e) => {
          setQ(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit();
          if (e.key === 'Escape') setQ('');
        }}
      />
      {busy && <span className={styles.searchMeta}>looking up …</span>}
      {error && <span className={`${styles.searchMeta} neg`}>{error}</span>}
      {hits.length > 0 && (
        <ul className={styles.searchList} role="listbox">
          {hits.map((c) => (
            <li key={c.userId}>
              <button type="button" className={styles.searchHit} onClick={() => go(c.displayId)}>
                <span>
                  @{c.displayId}
                  {c.verified && (
                    <span className="accent" role="img" aria-label="verified">
                      {' ✓'}
                    </span>
                  )}
                </span>
                <span className="meta">
                  {c.nickname} · Elo {c.rating}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
