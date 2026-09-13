# Creator Battle Markets

Live-Prediction-Markets auf TikTok LIVE PK-Battles. Solana (Anchor), Next.js, eigener Oracle.
Lies `PLAN.md` (was wir bauen) und `CLAUDE.md` (wie wir arbeiten). Deploy nur nach `DEPLOY.md`.

## Struktur

```
apps/engine      Oracle (TikTok-Polling) → Market-Service → Keeper (Solana) → WebSocket   :3210
apps/web         Next.js 15, Privy-Login, Session-Keys, Liveline-Charts                     :3200
packages/domain  Typen, Pricing (CPMM + Modell), Elo, Regeln, Vault-Mathe, Programm-Client, Tx-Builder
packages/db      Drizzle-Schema + Queries (Postgres auf Railway)
programs/battle  Anchor-Programm (Rust)         tests/battle  LiteSVM-Suite
scripts/         create-test-usdc-mint, bootstrap, devnet-smoke
```

## Voraussetzungen

Node 24, npm, Anchor 1.1.2 + Agave 3.1.10 über avm (siehe DEPLOY.md), keine weiteren Dienste,
`.env.local` im Root mit: `DATABASE_URL`, `SOLANA_DEVNET_RPC_URL`, `SOLANA_PAYER_SECRET_KEY`,
`SOLANA_PAYER_PUBKEY`, `TEST_USDC_MINT`, `NEXT_PUBLIC_PRIVY_APP_ID`,
`NEXT_PUBLIC_PRIVY_CLIENT_ID`, `PRIVY_APP_SECRET`, `NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL`,
`NEXT_PUBLIC_WS_URL=ws://localhost:3210/ws`, `NEXT_PUBLIC_CLUSTER=devnet`, `ARCJET_KEY`, `ARCJET_ENV`.

## Befehle

```bash
npm install
npm run check          # lint, typecheck, alle Tests (Domain, Engine, Web), Programm-Tests (LiteSVM), Build
npm test               # nur Workspace-Tests
npm run test:program   # LiteSVM-Suite gegen target/deploy/battle.so (vorher anchor build)
npm run engine         # Oracle + Keeper + WebSocket auf :3210 (keine UI, nur WS und /api/battles/:id/history)
npm run web            # Next.js auf :3200
npm run db:generate && npm run db:migrate
npx tsx scripts/devnet-smoke.ts   # Lebenszyklus gegen das deployte Programm
```

## Stand (04.09.2026)

- Programm auf Devnet: `GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB`, LP-Vault mit 20.000 tUSDC.
- Domain: 56 Tests. Programm: 13 Rust-Unit-Tests + 18 LiteSVM-Tests mit Solvenz-Invarianten. Smoke auf Devnet grün.
