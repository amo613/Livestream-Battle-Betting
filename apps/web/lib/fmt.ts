// Zahlen fürs UI (en-US: 1,234.56), ehrlich (null ⇒ '–'). Keine Floats im Rechenpfad: e6 bleibt bigint.
export const E6 = 1_000_000n;

const en = (opts: Intl.NumberFormatOptions = {}) => new Intl.NumberFormat('en-US', opts);
const compact = en({ notation: 'compact', maximumFractionDigits: 1 });
const plain = en({ maximumFractionDigits: 0 });

/** Preis in bps → Cent-Stil „64c“ (Regel 13). */
export const fmtCents = (bps: number): string => `${Math.round(bps / 100)}c`;

/** bps → Prozent ohne Nachkommastelle, „64 %“. */
export const fmtPct = (bps: number, digits = 0): string => `${(bps / 100).toFixed(digits)} %`;

export const fmtInt = (n: number): string => plain.format(n);
export const fmtCompact = (n: number): string => compact.format(n);

/** "250", "250.5", "1,000.25" → e6-bigint; Komma ist Tausendertrenner. null bei leer/ungültig/negativ. */
export const parseE6 = (text: string): bigint | null => {
  const clean = text.replace(/[\s_,]/g, '');
  if (!/^\d*(\.\d*)?$/.test(clean) || clean === '' || clean === '.') return null;
  const [whole = '', frac = ''] = clean.split('.');
  if (frac.length > 6) return null;
  return BigInt(whole || '0') * E6 + BigInt((frac + '000000').slice(0, 6));
};

/** e6-bigint → „1,234.56“ (abgeschnitten, nie aufgerundet). */
export const fmtE6 = (v: bigint | string | null | undefined, digits = 2): string => {
  if (v == null) return '–';
  const n = typeof v === 'string' ? BigInt(v) : v;
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const whole = abs / E6;
  const frac = (abs % E6).toString().padStart(6, '0').slice(0, digits);
  return `${neg ? '-' : ''}${plain.format(whole)}${digits > 0 ? `.${frac}` : ''}`;
};

/** Signiertes P&L: „+12.50“ / „-3.00“. */
export const fmtE6Signed = (v: bigint, digits = 2): string => (v > 0n ? `+${fmtE6(v, digits)}` : fmtE6(v, digits));

export const pnlClass = (v: bigint): string => (v > 0n ? 'pos' : v < 0n ? 'neg' : 'muted');

/** Restzeit „4:32“ (nie negativ). */
export const fmtClock = (tauS: number): string => {
  const s = Math.max(0, Math.round(tauS));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export type CountdownTone = 'neutral' | 'warn' | 'critical';

/** Regel 11: neutral → amber bei 60 s → rot bei 10 s. */
export const countdownTone = (tauS: number): CountdownTone => (tauS <= 10 ? 'critical' : tauS <= 60 ? 'warn' : 'neutral');

/** Restzeit eines Battles in Sekunden aus startMs + durationS. */
export const battleTauS = (b: { startMs: number | null; durationS: number; endMs: number | null }, nowMs: number): number => {
  const end = b.endMs ?? (b.startMs != null ? b.startMs + b.durationS * 1000 : null);
  return end == null ? 0 : (end - nowMs) / 1000;
};

/** e6 → Number, nur für Anzeige/Charts. */
export const e6ToNumber = (v: bigint | string): number => Number(typeof v === 'string' ? BigInt(v) : v) / 1e6;

/** 24-h-Uhrzeit „22:56:34“. */
export const fmtTime = (ms: number): string => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** „04 Sep, 22:56“. */
export const fmtDateTime = (ms: number): string =>
  new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
