// Gewinn-Karte als Bild (PLAN §15.3), gerendert mit Next ImageResponse (Satori). Nur Flexbox, absolute Werte, keine
// CSS-Variablen: die Farben sind die Design-Tokens aus tokens.css, hier als Literale, weil Satori keine :root-Variablen kennt.
import type { ShareCard } from '../../lib/share-card.ts';
import { fmtE6, fmtInt } from '../../lib/fmt.ts';

export const CARD_W = 1200;
export const CARD_H = 630;

const C = {
  bg: '#0a0a09',
  line: '#221f1c',
  lineStrong: '#2c2825',
  text: '#f2f0ec',
  text2: '#8b8781',
  muted: '#6e6a65',
  faint: '#57534e',
  sideA: '#ff5c3a',
  sideB: '#35e6e1',
  accent: '#d6ff3f',
  accentText: '#0a0a09',
  pos: '#7ce38b',
  live: '#ff3b1f',
  chip: '#1a1816',
};

/** Linie des Wahrscheinlichkeitsverlaufs als SVG-Pfad in einem Rahmen w × h. */
export const seriesPath = (series: { x: number; p: number }[], w: number, h: number): string =>
  series.map((s, i) => `${i === 0 ? 'M' : 'L'}${(s.x * w).toFixed(1)} ${(h - (s.p / 10_000) * h).toFixed(1)}`).join(' ');

const cents = (bps: number) => `${Math.round(bps / 100)}c`;

export function CardImage({ card, siteUrl }: { card: ShareCard; siteUrl: string }) {
  const sideColor = card.side === 'A' ? C.sideA : C.sideB;
  const winner = card.side === 'A' ? card.creatorA : card.creatorB;
  const loser = card.side === 'A' ? card.creatorB : card.creatorA;
  const winScore = card.side === 'A' ? card.scoreA : card.scoreB;
  const loseScore = card.side === 'A' ? card.scoreB : card.scoreA;
  const date = new Date(card.settledMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const chartW = 420;
  const chartH = 150;
  const path = seriesPath(card.series, chartW, chartH);
  const first = card.series[0] ?? { x: 0, p: 5000 };
  const entry = card.entryX != null ? card.series.reduce((best, s) => (Math.abs(s.x - card.entryX!) < Math.abs(best.x - card.entryX!) ? s : best), first) : null;
  const last = card.series[card.series.length - 1] ?? null;
  const pct = (card.pnlBps / 100).toFixed(0);

  const Avatar = ({ c, color, size }: { c: { avatar: string | null; nickname: string }; color: string; size: number }) => (
    <div style={{ display: 'flex', width: size, height: size, borderRadius: size, border: `4px solid ${color}`, overflow: 'hidden', background: C.chip, alignItems: 'center', justifyContent: 'center' }}>
      {c.avatar ? (
        <img src={c.avatar} width={size - 8} height={size - 8} style={{ borderRadius: size, objectFit: 'cover' }} alt="" />
      ) : (
        <span style={{ fontFamily: 'Archivo', fontSize: size * 0.42, color: C.text }}>{c.nickname.slice(0, 1).toUpperCase()}</span>
      )}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: CARD_W, height: CARD_H, background: C.bg, color: C.text, fontFamily: 'Martian Mono', position: 'relative', overflow: 'hidden' }}>
      {/* Hairlines wie in der App, Farbstreifen der Gewinnerseite links */}
      <div style={{ position: 'absolute', left: 0, top: 78, width: CARD_W, height: 1, background: C.line, display: 'flex' }} />
      <div style={{ position: 'absolute', left: 0, top: 388, width: CARD_W, height: 1, background: C.line, display: 'flex' }} />
      <div style={{ position: 'absolute', left: 700, top: 388, width: 1, height: CARD_H - 388 - 60, background: C.line, display: 'flex' }} />
      <div style={{ position: 'absolute', left: 0, top: 0, width: 6, height: CARD_H, background: sideColor, display: 'flex' }} />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 56px', height: 78 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', width: 10, height: 10, borderRadius: 10, background: C.live }} />
          <span style={{ fontFamily: 'Archivo Narrow', fontSize: 26, letterSpacing: 1, color: C.text }}>BATTLE MARKETS</span>
        </div>
        <div style={{ display: 'flex', gap: 22, fontSize: 13, color: C.muted, letterSpacing: 2 }}>
          <span>PLAY MONEY · DEVNET</span>
          <span>SETTLED {date.toUpperCase()}</span>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', padding: '0 56px', height: 310, gap: 40 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 26 }}>
          <Avatar c={winner} color={sideColor} size={168} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <span style={{ fontFamily: 'Archivo Narrow', fontSize: 64, lineHeight: 0.9, color: C.text }}>{winner.nickname.toUpperCase().slice(0, 16)}</span>
              <div style={{ display: 'flex', alignItems: 'center', background: C.accent, color: C.accentText, fontFamily: 'Archivo Narrow', fontSize: 22, letterSpacing: 2, padding: '4px 14px', height: 38, whiteSpace: 'nowrap' }}>
                WINNER
              </div>
            </div>
            <span style={{ fontSize: 16, color: C.text2 }}>@{winner.displayId}</span>
            <span style={{ fontFamily: 'Martian Mono', fontSize: 40, color: C.text, marginTop: 6 }}>
              {fmtInt(winScore)}
              <span style={{ color: C.faint }}> : </span>
              <span style={{ color: C.muted }}>{fmtInt(loseScore)}</span>
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginLeft: 'auto', gap: 8 }}>
          <span style={{ fontFamily: 'Archivo Narrow', fontSize: 22, color: C.faint, letterSpacing: 3 }}>VS</span>
          <Avatar c={loser} color={C.lineStrong} size={104} />
          <span style={{ fontSize: 14, color: C.muted }}>@{loser.displayId}</span>
        </div>
      </div>

      <div style={{ display: 'flex', position: 'absolute', left: 56, top: 410, flexDirection: 'column', gap: 10, width: 600 }}>
        <span style={{ fontSize: 12, color: C.faint, letterSpacing: 3 }}>MY WIN</span>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 16 }}>
          <span style={{ fontFamily: 'Martian Mono', fontSize: 72, color: C.pos, lineHeight: 1 }}>+{fmtE6(card.pnlE6)}</span>
          <span style={{ fontFamily: 'Martian Mono', fontSize: 24, color: C.pos }}>tUSDC</span>
          <span style={{ fontFamily: 'Martian Mono', fontSize: 24, color: C.text2 }}>+{pct} %</span>
        </div>
        <span style={{ fontSize: 15, color: C.text2 }}>
          bought {card.side} at {cents(card.entryPriceBps)}, paid out 1.00 · staked {fmtE6(card.investedE6)} tUSDC
        </span>
      </div>

      <div style={{ display: 'flex', position: 'absolute', left: 730, top: 398, flexDirection: 'column', gap: 6 }}>
        <span style={{ fontSize: 12, color: C.faint, letterSpacing: 3 }}>{winner.displayId.toUpperCase()} TO WIN</span>
        <svg width={chartW} height={chartH} viewBox={`0 0 ${chartW} ${chartH}`}>
          <line x1="0" y1={chartH / 2} x2={chartW} y2={chartH / 2} stroke={C.line} strokeWidth="1" />
          {path && <path d={path} fill="none" stroke={sideColor} strokeWidth="3" />}
          {entry && <circle cx={entry.x * chartW} cy={chartH - (entry.p / 10_000) * chartH} r="7" fill={C.accent} />}
          {last && <circle cx={last.x * chartW} cy={chartH - (last.p / 10_000) * chartH} r="5" fill={sideColor} />}
        </svg>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: C.faint }}>
          <span>start</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: C.accent }}>
            <div style={{ display: 'flex', width: 8, height: 8, borderRadius: 8, background: C.accent }} />
            <span>my entry {cents(card.entryPriceBps)}</span>
          </div>
          <span>end</span>
        </div>
      </div>

      <div style={{ display: 'flex', position: 'absolute', left: 56, bottom: 22, fontSize: 13, color: C.faint }}>
        <span>{siteUrl.replace(/^https?:\/\//, '')}/b/{card.battleId}</span>
      </div>
    </div>
  );
}
