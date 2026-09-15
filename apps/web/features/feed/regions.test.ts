import { describe, expect, it } from 'vitest';
import { regionCounts, regionName } from './regions.ts';

describe('regions', () => {
  it('zählt je Feed-Region, häufigste zuerst, Gleichstand alphabetisch; ein Room in zwei Feeds zählt in beiden', () => {
    const counts = regionCounts([{ regions: ['DE', 'TR'] }, { regions: ['TR'] }, { regions: ['US'] }, { regions: [] }]);
    expect(counts).toEqual([
      ['TR', 2],
      ['DE', 1],
      ['US', 1],
    ]);
  });
  it('Namen aus Intl, unbekannte Codes unverändert', () => {
    expect(regionName('DE')).toBe('Germany');
    expect(['Türkiye', 'Turkey']).toContain(regionName('TR')); // je nach ICU-Version
    expect(regionName('XX')).toBe('XX'); // ZZ ist bei CLDR selbst „Unknown Region“, XX ist frei
  });
});
