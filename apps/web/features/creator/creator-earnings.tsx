'use client';
// Besitzer-Panel der Creator-Seite (PLAN §14): Guthaben von der Chain, Claim-Button (Owner signiert per Privy), Teilen-Link.
import { useState } from 'react';
import type { CreatorEarnings } from '../../lib/api-types.ts';
import { fmtE6 } from '../../lib/fmt.ts';
import { runTx, type ExecuteStep } from '../trade/execute.ts';

type Phase = { step: 'idle' } | { step: ExecuteStep } | { step: 'error'; message: string } | { step: 'done'; signature: string };

export function CreatorEarningsPanel({ creatorId, handle, ownerAddress, earnings }: { creatorId: string; handle: string; ownerAddress: string; earnings: CreatorEarnings }) {
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });
  const [copied, setCopied] = useState(false);
  const available = BigInt(earnings.availableE6);
  const busy = phase.step === 'building' || phase.step === 'signing' || phase.step === 'sending';

  const claim = async () => {
    try {
      const { signature } = await runTx({ kind: 'claim_creator', address: ownerAddress, creatorId }, (step) => setPhase({ step }));
      setPhase({ step: 'done', signature });
    } catch (err) {
      setPhase({ step: 'error', message: err instanceof Error ? err.message : 'Failed' });
    }
  };

  const share = async () => {
    const url = `${window.location.origin}/c/${handle}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy your page link', url);
    }
  };

  const Cell = ({ label, value, cls = '' }: { label: string; value: string; cls?: string }) => (
    <div>
      <div className="label">{label}</div>
      <div className={`value ${cls}`}>{value}</div>
    </div>
  );

  return (
    <section className="panel" aria-label="Your creator earnings">
      <div className="meta" style={{ marginBottom: 10 }}>
        Your earnings · a quarter of every trading fee on your side of your battles
      </div>
      <div className="strip">
        <Cell label="Available" value={`${fmtE6(available)} tUSDC`} cls={available > 0n ? 'pos' : 'ghost'} />
        <Cell label="Last 7 days" value={`${fmtE6(BigInt(earnings.weekE6))} tUSDC`} />
        <Cell label="Earned total" value={`${fmtE6(BigInt(earnings.accruedE6))} tUSDC`} />
        <Cell label="Claimed" value={`${fmtE6(BigInt(earnings.claimedE6))} tUSDC`} />
        <Cell label="Expires" value={earnings.expiresInDays == null ? '–' : `in ${earnings.expiresInDays} ${earnings.expiresInDays === 1 ? 'day' : 'days'}`} cls={earnings.expiresInDays != null && earnings.expiresInDays <= 14 ? 'neg' : ''} />
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-accent" onClick={claim} disabled={busy || available === 0n || phase.step === 'done'}>
          {busy ? 'Claiming …' : phase.step === 'done' ? 'Claimed' : `Claim ${fmtE6(available)} tUSDC`}
        </button>
        <button type="button" className="btn btn-ghost" onClick={share}>
          {copied ? 'Link copied' : 'Share your page'}
        </button>
        <span className="meta" aria-live="polite">
          {phase.step === 'error' && <span className="neg">{phase.message}</span>}
          {phase.step === 'done' && <span className="accent">Paid to your wallet. Reload to see the new balance.</span>}
          {available === 0n && phase.step === 'idle' && 'Earnings appear after each of your battles settles. Unclaimed balances expire 180 days after the last credit.'}
        </span>
      </div>
    </section>
  );
}
