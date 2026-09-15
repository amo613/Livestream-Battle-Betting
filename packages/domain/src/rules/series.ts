// Verlauf auf wenige Punkte verdichten (Gewinn-Karte, PLAN §15.3): gleichmäßige Indizes, erster und letzter bleiben.
export const SERIES_POINTS = 60;

export const condense = <T>(points: T[], max = SERIES_POINTS): T[] => {
  if (points.length <= max) return points;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.round((i * (points.length - 1)) / (max - 1))]!);
  return out;
};
