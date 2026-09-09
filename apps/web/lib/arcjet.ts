// Arcjet-Instanzen (PLAN.md §6): `shield` überall (middleware.ts), `tokenBucket` nur auf
// der Faucet-Route pro Privy-User-ID, `detectBot` konfiguriert, aber nicht angewendet.
import arcjet, { detectBot, shield, tokenBucket } from '@arcjet/next';

export const aj = arcjet({
  key: process.env.ARCJET_KEY ?? '',
  rules: [shield({ mode: 'LIVE' })],
});

/** Faucet: 3 Klicks pro 6 h pro Nutzer (PLAN.md §5 Spieltoken). Bucket-Schlüssel = Privy-DID. */
export const faucetLimiter = aj.withRule(
  tokenBucket({ mode: 'LIVE', characteristics: ['userId'], refillRate: 3, interval: '6h', capacity: 3 }),
);

/** Profil-Verifikation (PLAN §14): 5 Prüfversuche je 30 min je Nutzer; ein neuer Code setzt das nicht zurück. */
export const claimLimiter = aj.withRule(tokenBucket({ mode: 'LIVE', characteristics: ['userId'], refillRate: 5, interval: '30m', capacity: 5 }));

// Bewusst nirgends angewendet: Bots sind Liquidität (PLAN.md §11.7). Liegt hier bereit,
// falls eine Route es je braucht: `aj.withRule(botDetection)`.
export const botDetection = detectBot({ mode: 'DRY_RUN', allow: [] });
