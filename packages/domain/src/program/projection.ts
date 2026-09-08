// Chain-Stand plus signierter Tick = der Zustand, gegen den buy_with_tick/sell_with_tick rechnen (PLAN.md §13):
// ist der Tick neuer als der Markt, wendet das Programm ihn wie post_tick an (Tiefe, Reserven, τ), sonst gilt der
// Markt-Stand. Dieselbe Regel nutzt der Engine-Spiegel (mirror.ts) und die Web-Route für die Quote.
import { applyTick, type Reserves } from '../pricing/cpmm.ts';
import type { SignedTickFields } from './signed-tick.ts';

export interface ProjectableMarket {
  l0: bigint;
  l: bigint;
  rA: bigint;
  rB: bigint;
  tickId: bigint;
  tauS: number;
  durationS: number;
}

export interface Projection {
  reserves: Reserves;
  l: bigint;
  tauS: number;
}

export const projectTick = (m: ProjectableMarket, tick: Pick<SignedTickFields, 'tickId' | 'tauS' | 'pModelBps'>): Projection => {
  if (tick.tickId <= m.tickId) return { reserves: { rA: m.rA, rB: m.rB }, l: m.l, tauS: m.tauS };
  const r = applyTick(m.l0, tick.tauS, m.durationS, BigInt(tick.pModelBps), { rA: m.rA, rB: m.rB });
  return { reserves: r.reserves, l: r.l, tauS: tick.tauS };
};
