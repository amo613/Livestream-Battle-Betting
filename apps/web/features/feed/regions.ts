// Regionsfilter im Feed (PLAN §15.8): eine Region ist der regionale TikTok-Feed, in dem der Room gefunden wurde
// (Codes wie DE, TR), nicht der Sitz des Creators. Ein Room kann in mehreren Feeds stehen und zählt dann in jedem.
import type { BattleSummary } from '@cbm/domain/types';

/** Regionen mit Anzahl laufender Battles, häufigste zuerst, bei Gleichstand alphabetisch. */
export const regionCounts = (battles: Pick<BattleSummary, 'regions'>[]): [string, number][] => {
  const n = new Map<string, number>();
  for (const b of battles) for (const r of b.regions) n.set(r, (n.get(r) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

const names = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' }) : null;

/** „DE“ ⇒ „Germany“; unbekannte Codes bleiben, wie sie sind. */
export const regionName = (code: string): string => {
  try {
    return names?.of(code) ?? code;
  } catch {
    return code;
  }
};
