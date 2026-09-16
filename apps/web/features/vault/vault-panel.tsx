'use client';
// LP-Vault (PLAN.md §5): NAV je Anteil, eigene Anteile/Wert, ausstehende Gebühren, Deposit/
// Withdraw/Claim mit fester Slippage-Toleranz 1 %, 7-Tage-APR aus Snapshots. Mathe aus @cbm/domain/vault.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { navPerShareE6, pendingFees, sharesForDeposit, withdrawQuote, FIRST_DEPOSIT_MIN } from '@cbm/domain/vault/math';
import type { VaultResponse } from '../../lib/api-types.ts';
import { solscanTx } from '../../lib/cluster.ts';
import { fmtE6, parseE6 } from '../../lib/fmt.ts';
import { signInHref } from '../account/redirect.ts';
import { runTx, type ExecuteStep } from '../trade/execute.ts';
import { minOut as minOutOf } from '../trade/quote.ts';
import styles from './vault.module.css';

type Mode = 'deposit' | 'withdraw';
type Phase = { step: 'idle' } | { step: ExecuteStep; signature?: string } | { step: 'error'; message: string };

const STEP_LABEL: Record<ExecuteStep, string> = { building: 'Building …', signing: 'Signing …', sending: 'Sending …', done: 'Confirmed' };

export function VaultPanel({ initial, viewerAddress }: { initial: VaultResponse; viewerAddress: string | null }) {
  // Chain-Stand kommt nur über die Prop vom Server. Nach jeder eigenen Transaktion (auch einer gescheiterten) rendert
  // router.refresh() die Seite neu; solange das läuft (isPending), bleiben die Knöpfe gesperrt, damit kein zweiter Claim
  // gegen die alten Zahlen läuft (Befund 14.09.2026: „Fees pending“ blieb stehen, zweiter Klick lief in NothingToClaim).
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [mode, setMode] = useState<Mode>('deposit');
  const [amount, setAmount] = useState('100');
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });

  const v = initial.vault
    ? {
        ownedLiquidity: BigInt(initial.vault.ownedLiquidityE6),
        totalLocked: BigInt(initial.vault.totalLockedE6),
        totalShares: BigInt(initial.vault.totalSharesE6),
        feePool: BigInt(initial.vault.feePoolE6),
        accFeePerShare: BigInt(initial.vault.accFeePerShare),
        openExposure: BigInt(initial.vault.openExposureE6),
      }
    : null;
  const shares = initial.position ? BigInt(initial.position.sharesE6) : 0n;
  const nav = v ? navPerShareE6(v) : 1_000_000n;
  const ownValue = (shares * nav) / 1_000_000n;
  const fees = v && initial.position ? pendingFees(shares, v.accFeePerShare, BigInt(initial.position.feeCheckpoint)) : 0n;
  const locked = initial.position ? initial.position.unlockTs * 1000 > Date.now() : false;

  const input = parseE6(amount);
  // Feste Slippage-Toleranz 1 %: der NAV bewegt sich zwischen Vorschau und Bestätigung um Bruchteile davon;
  // das Programm bricht mit SharesBelowMinimum/PayoutBelowMinimum ab, wenn es mehr wird (Entscheidung 05.09.2026).
  const tolBps = 100n;
  const depositShares = useMemo(() => (v && input && input > 0n ? sharesForDeposit(v, input) : null), [v, input]);
  const withdrawShares = useMemo(() => {
    if (!v || !input || input <= 0n || shares === 0n || nav === 0n) return null;
    const want = (input * 1_000_000n) / nav;
    return want > shares ? shares : want;
  }, [v, input, shares, nav]);
  const wq = useMemo(() => (v && withdrawShares && v.totalShares > 0n ? withdrawQuote(v, withdrawShares) : null), [v, withdrawShares]);
  const minOut = (x: bigint) => minOutOf(x, tolBps);

  const busy = phase.step === 'building' || phase.step === 'signing' || phase.step === 'sending' || isPending;
  const firstMin = v && v.totalShares === 0n ? FIRST_DEPOSIT_MIN : initial.vault ? BigInt(initial.vault.minDepositE6) : 0n;

  const run = async (body: Parameters<typeof runTx>[0]) => {
    try {
      const { signature } = await runTx(body, (step) => setPhase({ step }));
      setPhase({ step: 'done', signature });
    } catch (err) {
      setPhase({ step: 'error', message: err instanceof Error ? err.message : 'Failed' });
    } finally {
      startTransition(() => router.refresh()); // auch nach einem Fehler: der Chain-Stand ist dann meist der Grund (z. B. schon abgeholt)
    }
  };

  const Preview = ({ label, value }: { label: string; value: string }) => (
    <div>
      <div className="label" style={{ marginBottom: 5 }}>
        {label}
      </div>
      <div className={`num ${styles.previewValue}`}>{value}</div>
    </div>
  );

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className={styles.head}>
        <h1 className="display display-l">
          The house
          <br />
          is <span className="accent">you</span>
        </h1>
        <p className={styles.lede}>The LP vault is the counterparty of every market. You put capital in, you get fees and the house result pro rata.</p>
      </div>

      <div className="strip">
        <div>
          <div className="label">NAV per share</div>
          <div className="value">{fmtE6(nav, 4)}</div>
        </div>
        <div>
          <div className="label">Vault capital</div>
          <div className="value">{v ? fmtE6(v.ownedLiquidity, 0) : '–'}</div>
          <div className="hint">{v ? `${fmtE6(v.totalLocked, 0)} reserved · ${fmtE6(v.openExposure, 0)} at risk` : 'Vault not initialized'}</div>
        </div>
        <div>
          <div className="label">7-day APR</div>
          <div className={`value ${initial.apr7d == null ? 'ghost' : ''}`}>{initial.apr7d == null ? '—' : `${initial.apr7d.toFixed(1)} %`}</div>
          <div className="hint">{initial.apr7d == null ? 'not enough snapshots' : 'from snapshots'}</div>
        </div>
        <div>
          <div className="label">Your shares</div>
          <div className="value">{fmtE6(shares)}</div>
          <div className="hint">worth {fmtE6(ownValue)}</div>
        </div>
        <div>
          <div className="label">Fees pending</div>
          <div className="value accent">{fmtE6(fees)}</div>
          {locked && <div className="hint">locked until {new Date(initial.position!.unlockTs * 1000).toLocaleDateString('en-GB')}</div>}
        </div>
      </div>

      <section className={`panel chamfer-l ${styles.box}`}>
        <div className={styles.tabs}>
          <button type="button" className={`${styles.tab} ${mode === 'deposit' ? styles.tabOn : ''}`} onClick={() => setMode('deposit')} aria-pressed={mode === 'deposit'}>
            Deposit
          </button>
          <button type="button" className={`${styles.tab} ${mode === 'withdraw' ? styles.tabOn : ''}`} onClick={() => setMode('withdraw')} aria-pressed={mode === 'withdraw'}>
            Withdraw
          </button>
          <button type="button" className={styles.claim} disabled={!viewerAddress || fees === 0n || busy} onClick={() => viewerAddress && run({ kind: 'claim_lp_fees', address: viewerAddress })}>
            Claim fees
          </button>
        </div>
        <div className={styles.inputs}>
          <label className={styles.field}>
            <span className="label">{mode === 'deposit' ? 'Amount (tUSDC)' : 'Amount (tUSDC, at NAV)'}</span>
            <span className={`${styles.big} ${styles.bigAccent}`}>
              <input className={`display ${styles.bigInput}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount in tUSDC" />
              <span className={`num ${styles.unit}`}>tUSDC</span>
            </span>
          </label>
        </div>
        <div className={styles.foot}>
          <div className={styles.previews}>
            {mode === 'deposit' ? (
              <>
                <Preview label="Shares (preview)" value={depositShares == null ? '–' : fmtE6(depositShares)} />
                <Preview label="At least" value={depositShares == null ? '–' : fmtE6(minOut(depositShares))} />
                {firstMin > 0n && <Preview label="Minimum deposit" value={fmtE6(firstMin, 0)} />}
              </>
            ) : (
              <>
                <Preview label="Shares" value={withdrawShares == null ? '–' : fmtE6(withdrawShares)} />
                <Preview label="Payout (after 0.10 % fee)" value={wq == null ? '–' : fmtE6(wq.payout)} />
                <Preview label="At least" value={wq == null ? '–' : fmtE6(minOut(wq.payout))} />
              </>
            )}
          </div>
          {!viewerAddress ? (
            <Link href={signInHref('/vault')} className="btn btn-accent" style={{ height: 52, padding: '0 34px', fontSize: 17 }}>
              Sign in
            </Link>
          ) : mode === 'deposit' ? (
            <button
              type="button"
              className="btn btn-accent"
              style={{ height: 52, padding: '0 34px', fontSize: 17 }}
              disabled={!v || !input || input <= 0n || input < firstMin || !depositShares || busy}
              onClick={() => input && depositShares && run({ kind: 'deposit_lp', address: viewerAddress, amountE6: input.toString(), minOutE6: minOut(depositShares).toString() })}
            >
              {busy ? STEP_LABEL[phase.step as ExecuteStep] : `${input ? fmtE6(input, 0) : '0'} tUSDC in`}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-accent"
              style={{ height: 52, padding: '0 34px', fontSize: 17 }}
              disabled={!v || !withdrawShares || !wq || locked || busy}
              onClick={() => withdrawShares && wq && run({ kind: 'withdraw_lp', address: viewerAddress, sharesE6: withdrawShares.toString(), minOutE6: minOut(wq.payout).toString() })}
            >
              {busy ? STEP_LABEL[phase.step as ExecuteStep] : locked ? 'Still locked' : 'Withdraw'}
            </button>
          )}
        </div>
        <div className={styles.status} aria-live="polite">
          {phase.step === 'error' && <span className="neg">{phase.message}</span>}
          {phase.step === 'done' && phase.signature && (
            <a href={solscanTx(phase.signature)} target="_blank" rel="noreferrer" className="accent">
              Confirmed · Solscan ↗
            </a>
          )}
        </div>
      </section>

      <p className={styles.rules}>
        Shares = amount · total shares / NAV. First deposit min. 100 tUSDC. Withdraw fee 10 bps stays in the vault. Withdrawals only from free capital and below the
        utilization cap.
      </p>
    </div>
  );
}
