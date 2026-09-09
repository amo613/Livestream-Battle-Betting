'use client';
// Guthaben eines verifizierten Profils auf /account (PLAN §14): Kontostand von der Chain, Claim-Button (Owner signiert per
// Privy), Teilen-Link auf die öffentliche Creator-Seite.
import { useState } from 'react';
import type { CreatorEarnings } from '../../lib/api-types.ts';
import { fmtE6 } from '../../lib/fmt.ts';
import { runTx, type ExecuteStep, type OwnerSigner } from '../trade/execute.ts';

type Phase = { step: 'idle' } | { step: ExecuteStep } | { step: 'error'; message: string } | { step: 'done'; signature: string };

export function CreatorEarningsPanel({ creatorId, handle, earnings, signer, onClaimed }: { creatorId: string; handle: string; earnings: CreatorEarnings; signer: OwnerSigner; onClaimed?: () => void }) {
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });
  const [copied, setCopied] = useState(false);
  const available = BigInt(earnings.availableE6);
  const busy = phase.step === 'building' || phase.step === 'signing' || phase.step === 'sending';

  const claim = async () => {
    try {
      const { signature } = await runTx({ kind: 'claim_creator', address: earnings.ownerAddress, creatorId }, (step) => setPhase({ step }), signer);
      setPhase({ step: 'done', signature });
      onClaimed?.();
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
  const days = (n: number) => `in ${n} ${n === 1 ? 'day' : 'days'}`;

  return (
    <div className="stack" style={{ gap: 10 }} aria-label={`Earnings of @${handle}`}>
      <div className="strip">
        <Cell label="Available" value={`${fmtE6(available)} tUSDC`} cls={available > 0n ? 'pos' : 'ghost'} />
        <Cell label="Last 7 days" value={`${fmtE6(BigInt(earnings.weekE6))} tUSDC`} />
        <Cell label="Earned total" value={`${fmtE6(BigInt(earnings.accruedE6))} tUSDC`} />
        <Cell label="Claimed" value={`${fmtE6(BigInt(earnings.claimedE6))} tUSDC`} />
        <Cell label="Expires" value={earnings.expiresInDays == null ? '–' : days(earnings.expiresInDays)} cls={earnings.expiresInDays != null && earnings.expiresInDays <= 14 ? 'neg' : ''} />
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-accent" onClick={claim} disabled={busy || available === 0n || phase.step === 'done'}>
          {busy ? 'Claiming …' : phase.step === 'done' ? 'Claimed' : `Claim ${fmtE6(available)} tUSDC`}
        </button>
        <button type="button" className="btn btn-ghost" onClick={share}>
          {copied ? 'Link copied' : 'Share your page'}
        </button>
        <span className="meta" aria-live="polite">
          {phase.step === 'error' && <span className="neg">{phase.message}</span>}
          {phase.step === 'done' && <span className="accent">Paid to your wallet.</span>}
          {available === 0n && phase.step === 'idle' && 'Earnings appear after each of your battles settles. Unclaimed balances expire 180 days after the last credit.'}
        </span>
      </div>
    </div>
  );
}
