'use client';
// Profil-Verifikation auf /account (PLAN §14): Handle → Code → in die TikTok-Bio → Verify. Danach verdient der Creator
// an seinen Battles und holt es hier ab (Guthaben je Profil aus GET /api/creators/claim). Fehler kommen als Text aus der Route.
import { useCallback, useEffect, useState } from 'react';
import type { ClaimCodeResponse, ClaimStatusResponse, ClaimVerifyResponse, OwnedCreator } from '../../lib/api-types.ts';
import { CreatorEarningsPanel } from '../creator/creator-earnings.tsx';
import type { OwnerSigner } from '../trade/execute.ts';

interface Pending {
  handle: string;
  code: string;
  expiresMs: number;
  attempts: number;
}

const readJson = async <T,>(res: Response): Promise<T> => {
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
};

export function CreatorClaim({ signer }: { signer: OwnerSigner }) {
  const headers = signer.headers;
  const [owned, setOwned] = useState<OwnedCreator[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/creators/claim', { headers: await headers() });
    if (!res.ok) return;
    const j = (await res.json()) as ClaimStatusResponse;
    setOwned(j.owned);
    setPending(j.pending);
  }, [headers]);

  useEffect(() => {
    void load();
  }, [load]);

  const requestCode = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const h = await headers();
      const r = await readJson<ClaimCodeResponse>(await fetch('/api/creators/claim/code', { method: 'POST', headers: h, body: JSON.stringify({ handle }) }));
      setPending({ handle: r.handle, code: r.code, expiresMs: r.expiresMs, attempts: 0 });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await readJson<ClaimVerifyResponse>(await fetch('/api/creators/claim/verify', { method: 'POST', headers: await headers() }));
      setMessage({ kind: 'ok', text: `@${r.handle} is verified. Your earnings show up here after each of your battles.` });
      setPending(null);
      setHandle('');
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Failed' });
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 12 }}>
      {owned.length > 0 && (
        <div className="stack" style={{ gap: 14 }}>
          {owned.map((c) => (
            <div key={c.userId} className="stack" style={{ gap: 8 }}>
              <div>
                <a href={`/c/${c.displayId}`}>@{c.displayId}</a> <span className="chip chip-tag">verified</span>
              </div>
              {c.earnings ? (
                <CreatorEarningsPanel creatorId={c.userId} handle={c.displayId} earnings={c.earnings} signer={signer} onClaimed={() => void load()} />
              ) : (
                <span className="neg">Earnings could not be read from the chain right now. Reload in a moment.</span>
              )}
            </div>
          ))}
        </div>
      )}
      {pending ? (
        <div className="stack" style={{ gap: 8 }}>
          <div>
            Put this code anywhere in the TikTok bio of <strong>@{pending.handle}</strong>, save it, then press Verify. You can remove it afterwards.
          </div>
          <code className="num" style={{ fontSize: 18, userSelect: 'all' }}>
            {pending.code}
          </code>
          <div className="meta">Valid until {new Date(pending.expiresMs).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })} · 5 checks per 30 minutes</div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-accent" onClick={verify} disabled={busy}>
              {busy ? 'Checking …' : 'Verify'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setPending(null)} disabled={busy}>
              Use another handle
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@your_tiktok_handle" aria-label="TikTok handle" style={{ minWidth: 220 }} />
          <button type="button" className="btn btn-accent" onClick={requestCode} disabled={busy || handle.trim().length < 2}>
            {busy ? '…' : 'Get verification code'}
          </button>
        </div>
      )}
      <div className="meta" aria-live="polite">
        {message ? <span className={message.kind === 'error' ? 'neg' : 'accent'}>{message.text}</span> : 'Verified creators earn a quarter of every trading fee on their side of their battles and claim it here.'}
      </div>
    </div>
  );
}
