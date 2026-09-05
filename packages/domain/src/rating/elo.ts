// Creator-Rating (PLAN.md §3.5): Elo mit Margen-Multiplikator. Setzt den Eröffnungs-Prior p0.
export const ELO_START = 1500;
export const ELO_K = 24;

/** Erwartete Siegwahrscheinlichkeit von A. */
export const expectedA = (ratingA: number, ratingB: number): number => 1 / (1 + 10 ** ((ratingB - ratingA) / 400));

/** Prior p0 für den Markt aus den Ratings, geklammert auf 20..80 % (Ratings sind nie so sicher wie ein Live-Score). */
export const priorFromRatings = (ratingA: number, ratingB: number): number =>
  Math.min(0.8, Math.max(0.2, expectedA(ratingA, ratingB)));

/** Multiplikator 1 + ln(1 + |lead|/total): knapper Sieg ≈ 1, Kantersieg ≈ 1,69. */
export const marginMultiplier = (lead: number, total: number): number =>
  total <= 0 ? 1 : 1 + Math.log(1 + Math.min(1, Math.abs(lead) / total));

export interface EloUpdate {
  ratingA: number;
  ratingB: number;
  deltaA: number;
}

/** Nach einem aufgelösten 1v1. Voids rufen das nicht auf. */
export const updateElo = (input: {
  ratingA: number;
  ratingB: number;
  winner: 'A' | 'B';
  scoreA: number;
  scoreB: number;
  k?: number;
}): EloUpdate => {
  const k = input.k ?? ELO_K;
  const exp = expectedA(input.ratingA, input.ratingB);
  const actual = input.winner === 'A' ? 1 : 0;
  const mult = marginMultiplier(input.scoreA - input.scoreB, input.scoreA + input.scoreB);
  const deltaA = k * mult * (actual - exp);
  return { ratingA: input.ratingA + deltaA, ratingB: input.ratingB - deltaA, deltaA };
};
