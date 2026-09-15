// Beispiel-Battle für /b/demo (und Screenshots ohne laufende Engine). Deterministisch,
// klar als Beispiel gekennzeichnet (BattleView zeigt die Pill „Beispiel“).
import type { BattleSummary, MarketState } from '@cbm/domain/types';
import { reservesFor } from '@cbm/domain/pricing/cpmm';

export const DEMO_BATTLE_ID = 'demo';

const L0 = 20_000_000_000n; // 20.000 tUSDC Tiefe

/** Kleiner deterministischer PRNG, damit die Kurve bei jedem Render gleich aussieht. */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

export const demoFixture = (nowMs = Date.now()): { battle: BattleSummary; market: MarketState } => {
  const durationS = 301;
  const elapsedS = 190;
  const startMs = nowMs - elapsedS * 1000;
  const rand = rng(42);
  const history: { t: number; a: number; b: number }[] = [];
  const priceHistory: { t: number; pA: number }[] = [];
  let a = 0;
  let b = 0;
  for (let s = 0; s <= elapsedS; s += 2) {
    a += Math.floor(rand() * 120) + (s > 120 ? 40 : 0);
    b += Math.floor(rand() * 110) + (s < 60 ? 60 : 0);
    const t = startMs + s * 1000;
    history.push({ t, a, b });
    const lead = a - b;
    const tau = durationS - s;
    const p = 0.5 + Math.tanh(lead / (900 * Math.sqrt(Math.max(tau, 1) / durationS) + 300)) * 0.42;
    priceHistory.push({ t, pA: Math.round(p * 10_000) });
  }
  const last = priceHistory[priceHistory.length - 1]!;
  const tauS = durationS - elapsedS;
  const reserves = reservesFor(L0 / 2n, BigInt(last.pA));
  return {
    battle: {
      battleId: DEMO_BATTLE_ID,
      roomId: '7400000000000000001',
      creatorA: { userId: '1', displayId: 'lena.live', nickname: 'Lena', avatar: null },
      creatorB: { userId: '2', displayId: 'marcofit', nickname: 'Marco', avatar: null },
      rivalRoomId: '7400000000000000002',
      startMs,
      durationS,
      endMs: startMs + durationS * 1000,
      scoreA: a,
      scoreB: b,
      viewers: 12_480,
      status: 'running',
      winner: null,
      voidReason: null,
      battleType: 1,
      streamUrlA: null,
      streamUrlB: null,
      detectedAt: startMs + 4000,
    regions: ['DE'],
      history,
    },
    market: {
      battleId: DEMO_BATTLE_ID,
      pubkey: 'DemoMarket1111111111111111111111111111111111',
      status: 'open',
      priceABps: last.pA,
      pModelBps: last.pA,
      tickId: history.length,
      tauS,
      l: L0 / 2n,
      rA: reserves.rA,
      rB: reserves.rB,
      sharesOutA: 3_120_000_000n,
      sharesOutB: 2_480_000_000n,
      collateralIn: 2_950_000_000n,
      housePaid: 0n,
      costBasisTotal: 0n,
      eMax: L0 * 4n / 10n,
      feeBps: 100 + Math.round(300 * ((elapsedS / durationS) ** 2)),
      winner: null,
      priceHistory,
    },
  };
};
