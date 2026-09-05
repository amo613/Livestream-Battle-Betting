import { describe, expect, it } from 'vitest';
import { FAUCET_WINDOW_MS, decideFaucet } from './faucet.ts';

describe('decideFaucet', () => {
  const now = 10_000_000_000;
  it('drei Klicks im Fenster erlaubt, der vierte nicht, Retry-Zeit = ältester + 6 h', () => {
    expect(decideFaucet([], now)).toEqual({ ok: true });
    expect(decideFaucet([now - 1_000, now - 2_000], now)).toEqual({ ok: true });
    const d = decideFaucet([now - 3_000, now - 2_000, now - 1_000], now);
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.retryAt).toBe(now - 3_000 + FAUCET_WINDOW_MS);
  });
  it('Grants außerhalb des Fensters zählen nicht', () => {
    expect(decideFaucet([now - FAUCET_WINDOW_MS - 1, now - 1, now - 2], now)).toEqual({ ok: true });
  });
});
