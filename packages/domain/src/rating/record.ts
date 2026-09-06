// Battle-Bilanz eines Creators aus unseren aufgezeichneten Battles: Siege, Niederlagen, Voids, Quote, Serie.
// Reine Funktion; die Zeilen kommen aus der battles-Tabelle, neueste zuerst.

export interface RecordBattle {
  creatorA: string;
  creatorB: string | null;
  status: string; // running | ended | resolved | void
  winner: 'A' | 'B' | null;
  finalScoreA: number;
  finalScoreB: number;
}

export interface CreatorRecord {
  wins: number;
  losses: number;
  voids: number;
  /** Siege / (Siege + Niederlagen), null ohne entschiedenes Battle */
  winRate: number | null;
  /** aktuelle Serie: > 0 Siege in Folge, < 0 Niederlagen in Folge, 0 ohne entschiedenes Battle */
  streak: number;
  avgScore: number | null;
}

/** Ergebnis aus Sicht des Creators: 'win' | 'loss' | 'void' | null (noch offen). */
export const outcomeFor = (b: RecordBattle, userId: string): 'win' | 'loss' | 'void' | null => {
  if (b.status === 'void') return 'void';
  if (b.status !== 'resolved' || !b.winner) return null;
  const side = b.creatorA === userId ? 'A' : b.creatorB === userId ? 'B' : null;
  if (!side) return null;
  return b.winner === side ? 'win' : 'loss';
};

export const creatorRecord = (battles: RecordBattle[], userId: string): CreatorRecord => {
  let wins = 0;
  let losses = 0;
  let voids = 0;
  let streak = 0;
  let streakOpen = true;
  let scoreSum = 0;
  let scored = 0;
  for (const b of battles) {
    const o = outcomeFor(b, userId);
    if (o === 'win') wins++;
    else if (o === 'loss') losses++;
    else if (o === 'void') voids++;
    if (o === 'win' || o === 'loss') {
      const my = b.creatorA === userId ? b.finalScoreA : b.finalScoreB;
      scoreSum += my;
      scored++;
      if (streakOpen) {
        const dir = o === 'win' ? 1 : -1;
        if (streak === 0 || Math.sign(streak) === dir) streak += dir;
        else streakOpen = false;
      }
    }
  }
  const decided = wins + losses;
  return { wins, losses, voids, winRate: decided ? wins / decided : null, streak, avgScore: scored ? Math.round(scoreSum / scored) : null };
};
