import { describe, expect, it } from 'vitest';
import {
  BPS,
  applyTick,
  buy,
  feeBps,
  isqrt,
  isqrtCeil,
  lOfTau,
  exposureOf,
  liabilityOk,
  maxLiability,
  pTargetBps,
  priceABps,
  quoteBuy,
  quoteSell,
  reservesFor,
  sell,
  splitFee,
  wBps,
} from './cpmm.ts';
import type { MarketBook } from './cpmm.ts';

const L = 1_000_000_000n; // 1.000 tUSDC Tiefe (e6)

describe('isqrt', () => {
  it('exakt auf Quadraten und floor dazwischen, auch jenseits von 2^53', () => {
    expect(isqrt(0n)).toBe(0n);
    expect(isqrt(1n)).toBe(1n);
    expect(isqrt(15n)).toBe(3n);
    expect(isqrt(16n)).toBe(4n);
    expect(isqrt(10n ** 36n)).toBe(10n ** 18n);
    expect(isqrt(10n ** 36n - 1n)).toBe(10n ** 18n - 1n);
    expect(isqrt(4_000_000_004_000_000_001n)).toBe(2_000_000_001n); // (2e9+1)² = 4e18 + 4e9 + 1
    expect(isqrt(4_000_000_004_000_000_000n)).toBe(2_000_000_000n); // eins darunter ⇒ floor
    expect(isqrtCeil(4_000_000_004_000_000_000n)).toBe(2_000_000_001n);
    expect(isqrtCeil(16n)).toBe(4n);
  });
});

describe('reservesFor / priceABps', () => {
  it('p = 50 % ⇒ symmetrische Reserven = L, Preis genau 5000 bps', () => {
    const r = reservesFor(L, 5_000n);
    expect(r).toEqual({ rA: L, rB: L });
    expect(priceABps(r)).toBe(5_000n);
  });
  it('p = 80 % ⇒ rA = √(L²·0.25) = L/2, rB = 2L, Preis 8000 bps', () => {
    const r = reservesFor(L, 8_000n);
    expect(r.rA).toBe(500_000_000n);
    expect(r.rB).toBe(2_000_000_000n);
    expect(priceABps(r)).toBe(8_000n);
  });
  it('rA·rB ≥ L² immer (ceil auf rB)', () => {
    for (const p of [100n, 333n, 1_234n, 5_000n, 7_777n, 9_900n]) {
      const r = reservesFor(L, p);
      expect(r.rA * r.rB >= L * L).toBe(true);
      expect(r.rA * r.rB - L * L < r.rA).toBe(true); // Überschuss kleiner als ein Schritt
      const price = priceABps(r);
      expect(price >= p - 1n && price <= p + 1n).toBe(true);
    }
  });
  it('klammert auf 1 %..99 %', () => {
    expect(priceABps(reservesFor(L, 0n))).toBe(100n);
    expect(priceABps(reservesFor(L, 10_000n))).toBe(9_900n);
  });
});

describe('buy', () => {
  // Handrechnung: L = 1e9, p = 0.5, k = 1e18. Kauf A mit 1e8 netto:
  // rB' = 1.1e9, rA' = ⌈1e18 / 1.1e9⌉ = 909_090_910, out = 1e9 + 1e8 − 909_090_910 = 190_909_090
  it('100 tUSDC auf A bei 50 % liefert 190,909090 Anteile, Preis danach 5475 bps', () => {
    const r = reservesFor(L, 5_000n);
    const { out, reserves } = buy(r, 'A', 100_000_000n);
    expect(out).toBe(190_909_090n);
    expect(reserves).toEqual({ rA: 909_090_910n, rB: 1_100_000_000n });
    expect(priceABps(reserves)).toBe(5_475n);
    // Durchschnittspreis 0,5238 liegt zwischen Start (0,5) und Ende (0,5475)
    const avg = (100_000_000n * BPS) / out;
    expect(avg).toBe(5_238n);
  });
  it('Kauf B ist spiegelsymmetrisch', () => {
    const r = reservesFor(L, 5_000n);
    const a = buy(r, 'A', 100_000_000n);
    const b = buy(r, 'B', 100_000_000n);
    expect(b.out).toBe(a.out);
    expect(b.reserves).toEqual({ rA: a.reserves.rB, rB: a.reserves.rA });
    // Preise werden abgerundet: 5475,11 → 5475 und 4524,89 → 4524, die Summe ist 9999
    expect(priceABps(b.reserves)).toBe(4_524n);
  });
  it('Invariante k wächst nie zu Lasten des Pools (ceil)', () => {
    let r = reservesFor(L, 3_000n);
    for (let i = 0; i < 20; i++) {
      const k = r.rA * r.rB;
      r = buy(r, i % 2 ? 'A' : 'B', 7_000_000n).reserves;
      expect(r.rA * r.rB >= k).toBe(true);
    }
  });
});

describe('sell', () => {
  it('sofortiger Rückverkauf der gekauften Anteile gibt den Nettoeinsatz zurück (minus Rundung ≤ 1 µ)', () => {
    const r0 = reservesFor(L, 5_000n);
    const { out, reserves } = buy(r0, 'A', 100_000_000n);
    const back = sell(reserves, 'A', out);
    // Handrechnung mit k = 909_090_910 · 1.1e9 = 1.000000001e18:
    // S = 2.2e9, prod = 1.21e18 − k = 2.09999999e17, disc = 4.84e18 − 8.39999996e17 = 4.000000004e18,
    // ⌈√disc⌉ = 2_000_000_001 ⇒ c = ⌊(2.2e9 − 2_000_000_001)/2⌋ = 99_999_999
    expect(back.out).toBe(99_999_999n);
    // Invariante: (1.1e9 − c)² = 1_000_000_001² = 1e18 + 2e9 + 1 ≥ k
    expect(back.reserves.rA * back.reserves.rB >= reserves.rA * reserves.rB).toBe(true);
    expect(priceABps(back.reserves)).toBe(5_000n);
  });
  it('Verkauf B spiegelsymmetrisch', () => {
    const r0 = reservesFor(L, 5_000n);
    const bought = buy(r0, 'B', 100_000_000n);
    const back = sell(bought.reserves, 'B', bought.out);
    expect(back.out).toBe(99_999_999n);
  });
  it('Verkauf drückt den Preis der verkauften Seite', () => {
    const r = reservesFor(L, 5_000n);
    // jemand hält 300 Anteile A (aus früherem Kauf); wir simulieren Verkauf gegen frische Reserven
    const s = sell(r, 'A', 300_000_000n);
    expect(priceABps(s.reserves) < 5_000n).toBe(true);
    expect(s.out > 0n && s.out < 300_000_000n).toBe(true);
  });
  it('der Pool kann nie geleert werden: riesige Verkäufe nähern sich rB, erreichen es nie', () => {
    const r = reservesFor(L, 5_000n);
    const s = sell(r, 'A', 10n ** 15n);
    expect(s.out < r.rB).toBe(true);
    expect(s.out > (r.rB * 99n) / 100n).toBe(true);
    expect(s.reserves.rB > 0n).toBe(true);
    expect(s.reserves.rA * s.reserves.rB >= r.rA * r.rB).toBe(true);
  });
  it('Invariante k über zufällige Kauf/Verkauf-Folgen nie verletzt', () => {
    let r = reservesFor(L, 4_000n);
    let held = 0n;
    let seed = 12345n;
    const rnd = () => (seed = (seed * 6364136223846793005n + 1442695040888963407n) % (1n << 64n));
    for (let i = 0; i < 200; i++) {
      const k = r.rA * r.rB;
      if (held > 0n && rnd() % 2n === 0n) {
        const part = held / (1n + (rnd() % 4n)) || held;
        r = sell(r, 'A', part).reserves;
        held -= part;
      } else {
        const c = 1_000_000n + (rnd() % 50_000_000n);
        const b = buy(r, 'A', c);
        r = b.reserves;
        held += b.out;
      }
      expect(r.rA * r.rB >= k).toBe(true);
    }
  });
});

describe('feeBps', () => {
  it('1 % Basis + 3 % Rampe: Start 100, Mitte 174, Ende 400', () => {
    expect(feeBps(301, 301, 100n, 300n)).toBe(100n);
    // (301−151)² = 22500; 300·22500/90601 = 74,5 → 74
    expect(feeBps(151, 301, 100n, 300n)).toBe(174n);
    expect(feeBps(0, 301, 100n, 300n)).toBe(400n);
    expect(feeBps(-5, 301, 100n, 300n)).toBe(400n);
  });
});

describe('wBps', () => {
  it('startet bei w0, steigt linear, letzte 15 s nur Modell', () => {
    expect(wBps(301, 301)).toBe(5_000n);
    // 5000 + 5000·201/301 = 5000 + 3338,87 → 8338
    expect(wBps(100, 301)).toBe(8_338n);
    // w(15) = 5000 + 5000·286/301 = 5000 + 4750,8 ⇒ 9750 (floor)
    expect(wBps(15, 301)).toBe(9_750n);
    expect(wBps(14, 301)).toBe(10_000n);
    expect(wBps(0, 301)).toBe(10_000n);
  });
});

describe('pTargetBps', () => {
  it('mischt Modell und Pool nach Gewicht', () => {
    // (8338·9000 + 1662·5475)/10000 = (75_042_000 + 9_099_450)/10000 = 8414,1 → 8414
    expect(pTargetBps(8_338n, 9_000n, 5_475n)).toBe(8_414n);
    expect(pTargetBps(10_000n, 9_000n, 1_000n)).toBe(9_000n);
    expect(pTargetBps(0n, 9_000n, 1_000n)).toBe(1_000n);
    expect(pTargetBps(10_000n, 10_000n, 5_000n)).toBe(9_900n); // Klammer
  });
});

describe('lOfTau', () => {
  it('L0 am Start, L0·√(τ/T) danach, Untergrenze L0/10', () => {
    expect(lOfTau(L, 301, 301)).toBe(L);
    const l75 = lOfTau(L, 75, 301);
    // √(75/301) = 0,4991687… ⇒ 499_168_7xx; exakt: floor √(1e18·75/301)
    const n = (L * L * 75n) / 301n;
    expect(l75 * l75 <= n && (l75 + 1n) * (l75 + 1n) > n).toBe(true);
    expect(l75).toBe(499_168_744n);
    expect(lOfTau(L, 1, 301)).toBe(100_000_000n);
    expect(lOfTau(L, 0, 301)).toBe(100_000_000n);
  });
});

describe('applyTick', () => {
  it('re-zentriert die Reserven auf den Zielpreis mit der neuen Tiefe', () => {
    const r0 = reservesFor(L, 5_000n);
    const after = buy(r0, 'A', 100_000_000n).reserves; // Pool bei 5475
    const t = applyTick(L, 100, 301, 9_000n, after);
    expect(t.l).toBe(lOfTau(L, 100, 301));
    expect(t.pTarget).toBe(8_414n);
    const p = priceABps(t.reserves);
    expect(p >= 8_413n && p <= 8_415n).toBe(true);
    expect(t.reserves.rA * t.reserves.rB >= t.l * t.l).toBe(true);
  });
  it('in den letzten 15 s zählt nur das Modell', () => {
    const t = applyTick(L, 10, 301, 9_000n, reservesFor(L, 2_000n));
    expect(t.pTarget).toBe(9_000n);
  });
});

describe('splitFee', () => {
  it('rundet die Gebühr auf', () => {
    expect(splitFee(100_000_000n, 100n)).toEqual({ fee: 1_000_000n, net: 99_000_000n });
    expect(splitFee(1n, 100n)).toEqual({ fee: 1n, net: 0n });
    expect(splitFee(999n, 174n)).toEqual({ fee: 18n, net: 981n }); // 999·174/10000 = 17,38 → 18
  });
});

describe('liability', () => {
  it('Haftung = Anteile − Collateral, nie negativ; Cap blockt nur Erhöhungen', () => {
    const before = { sharesOutA: 190_909_090n, sharesOutB: 0n, collateralIn: 99_000_000n };
    expect(maxLiability(before)).toBe(91_909_090n);
    const worse = { ...before, sharesOutA: 500_000_000n, collateralIn: 250_000_000n };
    expect(liabilityOk(before, worse, 100_000_000n)).toBe(false);
    expect(liabilityOk(before, worse, 300_000_000n)).toBe(true);
    // liability-reduzierend ist immer erlaubt, auch über dem Cap
    const over = { sharesOutA: 800_000_000n, sharesOutB: 0n, collateralIn: 300_000_000n };
    const better = { sharesOutA: 700_000_000n, sharesOutB: 0n, collateralIn: 250_000_000n };
    expect(liabilityOk(over, better, 100_000_000n)).toBe(true);
  });
});

describe('quoteBuy / quoteSell', () => {
  it('Kauf mit 1 % Gebühr: 100 brutto → 99 netto → 189,09 Anteile', () => {
    const r = reservesFor(L, 5_000n);
    const book = { sharesOutA: 0n, sharesOutB: 0n, collateralIn: 0n };
    const q = quoteBuy(r, book, 'A', 100_000_000n, 100n, L, 400_000_000n);
    expect(q.ok).toBe(true);
    expect(q.fee).toBe(1_000_000n);
    expect(q.net).toBe(99_000_000n);
    // rB' = 1.099e9, rA' = ⌈1e18/1.099e9⌉ = 909_918_108, out = 1e9 + 99e6 − 909_918_108 = 189_081_892
    expect(q.out).toBe(189_081_892n);
    expect(q.book).toEqual({ sharesOutA: 189_081_892n, sharesOutB: 0n, collateralIn: 99_000_000n, housePaid: 0n, costBasisTotal: 99_000_000n });
    expect(q.avgPriceBps).toBe(5_235n);
  });
  it('Trade über 10 % der Tiefe wird abgelehnt', () => {
    const r = reservesFor(L, 5_000n);
    const q = quoteBuy(r, { sharesOutA: 0n, sharesOutB: 0n, collateralIn: 0n }, 'A', 200_000_000n, 100n, L, 400_000_000n);
    expect(q.ok).toBe(false);
    expect(q.reason).toBe('trade_too_large');
  });
  it('Verkauf: Gebühr auf den Kurvenerlös, Buch schrumpft um den Bruttoerlös', () => {
    const r = reservesFor(L, 5_000n);
    const b = quoteBuy(r, { sharesOutA: 0n, sharesOutB: 0n, collateralIn: 0n }, 'A', 100_000_000n, 100n, L, 400_000_000n);
    const s = quoteSell(b.reserves, b.book, 'A', b.out, 100n);
    expect(s.gross >= 98_999_990n && s.gross <= 99_000_000n).toBe(true);
    expect(s.fee).toBe((s.gross * 100n + 9_999n) / 10_000n);
    expect(s.payout).toBe(s.gross - s.fee);
    expect(s.book.sharesOutA).toBe(0n);
    expect(s.book.collateralIn).toBe(99_000_000n - s.gross);
  });
});

describe('exposureOf / Verkaufs-Deckel (Review 05.09.2026)', () => {
  it('Exposure wie vault.rs: house_paid + max(Haftung A, Haftung B, Refund-Lücke)', () => {
    expect(exposureOf({ sharesOutA: 300_000_000n, sharesOutB: 0n, collateralIn: 0n, housePaid: 150_000_000n })).toBe(450_000_000n);
    expect(exposureOf({ sharesOutA: 0n, sharesOutB: 0n, collateralIn: 50_000_000n, costBasisTotal: 120_000_000n })).toBe(70_000_000n);
    expect(exposureOf({ sharesOutA: 100n, sharesOutB: 200n, collateralIn: 150n })).toBe(50n);
  });
  it('Ausverkauf einer Seite nach starkem Tick hebt die andere Haftung über e_max ⇒ ok=false; 1/10 geht', () => {
    let r = reservesFor(L, 5_000n);
    let l = L;
    let book: MarketBook = { sharesOutA: 0n, sharesOutB: 0n, collateralIn: 0n, housePaid: 0n, costBasisTotal: 0n };
    for (let i = 0; i < 10; i++)
      for (const side of ['A', 'B'] as const) {
        const q = quoteBuy(r, book, side, 100_000_000n, 100n, l, 400_000_000n);
        expect(q.ok).toBe(true);
        r = q.reserves;
        book = q.book;
      }
    const t = applyTick(L, 100, 301, 8_600n, r);
    r = t.reserves;
    l = t.l;
    const all = quoteSell(r, book, 'A', book.sharesOutA, 100n, 400_000_000n);
    expect(all.ok).toBe(false); // Haftung B ≈ 933 > 400
    expect(exposureOf(all.book) > 400_000_000n).toBe(true);
    const part = quoteSell(r, book, 'A', book.sharesOutA / 10n, 100n, 400_000_000n);
    expect(part.ok).toBe(true);
  });
});
