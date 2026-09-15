# DEPLOY.md — Anchor-Programm `battle` bauen, testen, auf Devnet deployen

> Runbook nach dem Muster von Solana-Stock-Comparison/DEPLOY.md (dort am 03.09.2026 mehrfach
> verifiziert: Erst-Deploy und Upgrades in je 13–15 s über den TPU-Standardpfad). In dieser
> Reihenfolge abarbeiten. Immer die neueste Toolchain.
> Zuletzt verifiziert: 04.09.2026 — Erst-Deploy Slot 493019518, 603 384 B, 14 s über den TPU-Standardpfad.
> Upgrade 04.09.2026 (Kostenbasis je Seite in Position): Slot 493209096, 604 440 B. Gotcha: bei laufender
> Engine liefert Key 1 sofort 429; Deploy dann mit `RPC=$SOLANA_DEVNET_RPC_URL_4` (Web-Key) fahren.
> Upgrade 05.09.2026 (Review-Fixes: `open_exposure_usd` im Vault, `rent_payer` in Position, Sell-Exposure-Guard,
> Resolve-Konsistenz, Handelsschluss per Uhr): Slot 493472620, 611 472 B. Layouts: Position 161 B, Market 273 B,
> LpVault unverändert 225 B (Padding 40 → 32). Es gab vor dem Upgrade 0 Position-Accounts, daher keine Migration.
> Upgrade 06.09.2026 (Sprung-Pause aus `post_tick` entfernt, nur die Uhr pausiert): Slot 494014351, 610 736 B, Deploy über
> Key 4, kein Layout geändert.
> Upgrade 08.09.2026 (Pull-Oracle, PLAN.md §13: `buy_with_tick`/`sell_with_tick` mit Ed25519-Prüfung, `SignedTick` 46 B):
> Slot 495158628, 648 472 B. Vorher `extend` um 16 384 B (Data Length 636 152 → 652 536), sonst „account data too small“.
> Kein Account-Layout geändert. Smoke und Session-Smoke danach OK (Trades mit signiertem Tick, Resolve, Claim-Crank).
> Upgrade 09.09.2026 (Creator-Beteiligung, PLAN.md §14: `credit_creators`, `set_creator_owner`, `claim_creator`, `sweep_creator`,
> Dreiteilung der Gebühr, `Creator`-Account 112 B, Felder aus dem Padding von Config und Market, `LEN` unverändert):
> Slot 495809901, 805 320 B. Vorher `extend` um 163 840 B (652 536 → 816 376). Danach `scripts/update-config.ts`
> (120/200/1667/2500) und Migration 0003 auf Neon. Smoke (inkl. credit → set_owner → claim) und Session-Smoke OK.
> Nachtrag (Review): Slot 495824424, 805 440 B, `credit_creators` überspringt Seiten ohne Gebühren (keine Frist, kein Event).
> Upgrade 10.09.2026 (PLAN.md §14.7: `close_market` gibt das Rent-Pfand abgeschlossener, abgeholter, gutgeschriebener Märkte an
> den Keeper zurück; `open_market` prüft die Uhr): Slot 496195875, 816 168 B von 816 376 allokiert (nächstes Upgrade braucht
> `extend`). Migration 0004 (`markets.closed_ms`, `close_attempts`). Danach `scripts/close-old-markets.ts` für die Altlast
> (31.524 Konten, rund 64 SOL). Smoke inkl. close OK.

## Programm & Authority

| Programm | Program ID | Upgrade-Authority |
|---|---|---|
| battle | `GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB` | `A5u8zXokDHLiV7DxEhZAXZJUPzKpZNFi3Uw2kFKXG3BZ` (`~/.config/solana/id.json` = `SOLANA_PAYER_*`) |

- Programm-Keypair: `target/deploy/battle-keypair.json` (gitignored), Backup sofort nach
  `anchor keys list` nach `~/.config/solana/battle-devnet-keypair.json`. Verlieren = neue Program ID = neues Bootstrap.
- Admin, Keeper-Authority und Faucet-Payer sind auf Devnet derselbe Key. Vor Mainnet: Admin auf
  Cold-Key/Multisig, Keeper-Hot-Key rotieren.

## Toolchain (Anchor 1.1.2 + Agave 3.1.10, per avm) — auf dieser Maschine verifiziert 04.09.2026

```bash
export PATH="$HOME/.avm/bin:$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
anchor --version   # anchor-cli 1.1.2  (Anchor.toml [toolchain] pinnt das)
solana --version   # solana-cli 3.1.10 (Agave)
```

- `~/.cargo/bin/anchor` und `/opt/homebrew/bin/anchor` sind alte 0.30.1, deshalb `~/.avm/bin` vorn im PATH.
- web3-equity-platform braucht Anchor 0.30.1 + Agave 1.18.20; nach Arbeit dort zurück auf
  `avm use 1.1.2` und `agave-install init 3.1.10`.

## RPC — Helius-Devnet, nicht der öffentliche Endpunkt

`SOLANA_DEVNET_RPC_URL` in `.env.local`. Der öffentliche `api.devnet.solana.com` verwirft Buffer-Writes und drosselt.

```bash
RPC=$(grep '^SOLANA_DEVNET_RPC_URL=' .env.local | cut -d= -f2-)
```

## Schritt 0 — Pre-flight (nur lesen)

```bash
solana address --keypair ~/.config/solana/id.json                 # muss die Authority sein
solana balance --keypair ~/.config/solana/id.json --url "$RPC"    # ≥ 10 SOL für einen Erst-Deploy (Rent ≈ 2 × Binärgröße)
solana program show GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB --url "$RPC"                     # ab dem zweiten Deploy
```
`Data Length` und `Last Deployed In Slot` notieren, Vergleich in Schritt 2/4.

## Schritt 1 — Bauen + Rust-Unit-Tests

```bash
anchor build                       # target/deploy/battle.so, target/idl/battle.json, target/types/battle.ts
cargo test -p battle --lib         # Fixed-Point-Mathe: CPMM, L(τ), Gebühren, Vault-Buchhaltung
```
Null Warnungen ist der Sollzustand.

Unter `programs/` darf NUR `battle/` liegen. Anchor hält jedes Verzeichnis dort für ein Programm.
Tests liegen in `tests/battle/`, Vitest-`cacheDir` außerhalb von `programs/`.

## Schritt 2 — Programm-Tests (LiteSVM, kein Validator) + IDL-Sync

```bash
npm run battle:sync-idl            # IDL + Typen → packages/domain/src/program/{idl.json,types.ts}
npm run test:program               # tests/battle/*.test.ts gegen target/deploy/battle.so
```
Die Suite fährt Bootstrap → LP-Deposit → Markt öffnen → Ticks → Käufe/Verkäufe → Auflösung → Claims
→ LP-Withdraw und prüft nach jedem Schritt die Solvenz-Invarianten:
`collateral_vault + liquidity_vault ≥ offene Liability aller Märkte`, `Σ shares · nav = owned_liquidity`,
Gebühren-Akkumulator monoton. Erwartete Zahlen sind handgerechnet; bei Formeländerungen die
Kommentare in der Suite nachziehen, nicht blind anpassen. `npm run check` enthält alles.

### Größe gegen allokierten Platz prüfen (Upgrade)

```bash
stat -f%z target/deploy/battle.so                                 # neue Binärgröße
solana program show GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB --url "$RPC" | grep "Data Length" # allokiert
```
Ist die Binärdatei größer als `Data Length`, scheitert das Upgrade mit
`account data too small for instruction`. Vorher erweitern (16 KB Puffer):
```bash
solana program extend GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB 16384 --url "$RPC"
```

## Schritt 3 — Deploy (resumable über kontrolliertes Buffer-Keypair)

Kein `--use-rpc`! Damit lief in Stock-Comparison ein Deploy 15 min und brach ab. Der TPU-Standardpfad
schreibt parallel und braucht ~15 s.

```bash
solana-keygen new --no-bip39-passphrase --force --silent -o target/deploy/battle-buffer.json   # EINMAL je Deploy

solana program deploy target/deploy/battle.so \
  --program-id target/deploy/battle-keypair.json \
  --buffer target/deploy/battle-buffer.json \
  --keypair ~/.config/solana/id.json \
  --url "$RPC" \
  --with-compute-unit-price 100000 \
  --max-sign-attempts 30
```
Erfolg: `Program Id: …`, Exit 0. Meldet er `N write transactions failed`, denselben Befehl
erneut ausführen (jeder Lauf macht Fortschritt). Verwaiste Buffer später mit
`solana program close <BUFFER> --url "$RPC"` einsammeln.

## Schritt 4 — Verifizieren

```bash
solana program show GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB --url "$RPC" | grep -E "Authority|Last Deployed|Data Length"
```
`Last Deployed In Slot` muss neuer sein als in Schritt 0; Authority = Payer.

### Gebührenparameter (Creator-Beteiligung, PLAN.md §14)

```bash
npx tsx scripts/update-config.ts --dry     # zeigt den Config-Account
npx tsx scripts/update-config.ts           # 1,2 % Basis, 2 % Rampe, 25 % Creator, 16,67 % Treasury (Admin = Payer)
```
Direkt nach dem Programm-Upgrade ausführen, BEVOR Engine und Web mit dem neuen `CONFIG_PARAMS` deployen: Spiegel und
Web-Quote rechnen mit diesen Werten, die Chain muss dieselben haben (sonst SharesBelowMinimum bei jedem Trade).
Danach `npm run db:migrate` (Migration 0003: Besitzer-Spalten, `creator_claims`, `creators_credited_ms`, `trades.creator_fee`;
Migration 0004: `closed_ms`, `close_attempts`). Migration 0005 (14.09.2026, auf Railway angewandt): `battles.regions`, `markets.series`.

### Markt-Konten schließen (PLAN.md §14.7)

```bash
npx tsx scripts/close-old-markets.ts --dry    # zählt schließbare Konten und das Pfand
npx tsx scripts/close-old-markets.ts          # schließt in Tranchen von 20 je Tx über Key 4, bei laufender Engine erlaubt
```
Die Engine schließt neue Märkte selbst (nach Crank und Gutschrift, Nachlauf alle 2 min). Das Script ist nur für die Altlast
und für Märkte, deren Nachlauf nach 3 Versuchen aufgegeben hat.

## Schritt 5 — Bootstrap (idempotent)

```bash
npx tsx scripts/create-test-usdc-mint.ts        # EINMALIG; Ergebnis als TEST_USDC_MINT in .env.local (aktuell AfJNaMhb8Fm5Gsw2FVCgFUa2weaARkhiZTA7LLEgxdE4)
npx tsx scripts/bootstrap.ts --deposit 20000    # Config, LP-Vault, Payer als erster LP (idempotent; --deposit optional)
npx tsx scripts/devnet-smoke.ts                 # open → tick → buy → sell → resolve → claim-crank gegen die Chain (04.09.2026: OK, ~2 s je Tx)
npx tsx scripts/devnet-session-smoke.ts         # create_session → buy/sell per Session-Key → revoke (der Web-Trade-Pfad)
npx tsx scripts/void-stale.ts                   # Engine STOPPEN, dann alle on-chain offenen Märkte voiden (der Keeper tut das beim Start und alle 2 min selbst; Resolve/Void werden 3× versucht)
```
Legt nur Fehlendes an. Nach einem Devnet-Reset: Programm neu deployen, Bootstrap erneut.
Treasury ist die ATA der Config-PDA, nie eine Nutzer-Wallet (sonst `ConstraintDuplicateMutableAccount`,
wenn dieselbe Wallet handelt).

### Datenbank (Railway Postgres, seit 13.09.2026)

Service `Postgres` im Railway-Projekt (Postgres 18, Volume in US East, Hobby-Deckel 5 GB). Engine und Web lesen
`DATABASE_URL` als Referenz `${{Postgres.DATABASE_URL}}` (interne Adresse `postgres.railway.internal`, kein Egress).
Für Migrationen und Skripte vom Mac aus gilt die öffentliche Adresse über den TCP-Proxy (`DATABASE_PUBLIC_URL` im
Postgres-Service, Host `reseau.proxy.rlwy.net`); die steht in `.env.local` als `DATABASE_URL`.
`npm run db:generate` → Migrationsdatei prüfen → `npm run db:migrate`.

Umzug von Neon (Befund 13.09.2026: 463 MB von 512 MB Free-Plan, Ticks wachsen um 40 MB am Tag, Neon lag in eu-central-1,
die Services in US East): `scripts/copy-db.ts` kopiert alle Tabellen als Upsert über zwei Pools, Ticks und Events nur die
letzten 7 Tage, `--since <ms>` für das Delta nach dem Umschalten. Ablauf: Migrationen auf der neuen DB, voller Lauf,
`DATABASE_URL` auf beiden Services umstellen (Redeploy), Delta-Lauf, Neon zwei Tage behalten, dann löschen.

## Schritt 6 — Railway + Commit

Projekt `confident-inspiration` (Workspace amo613), Repo `amo613/Livestream-Battle-Betting`, Branch `main`,
zwei Dienste aus demselben Repo mit **Root Directory `/`** (npm-Workspace: Lockfile und `packages/*` liegen im
Root, mit `/apps/<x>` scheitert `npm ci`). Config-as-code wie in Stock-Comparison:

| Dienst | Dockerfile | Config-as-code | Domain | Healthcheck |
|---|---|---|---|---|
| `@cbm/engine` | `Dockerfile.engine` (tsx, kein Build) | `railway.engine.json` | `cbmengine-production.up.railway.app` | `/health` |
| `@cbm/web` | `Dockerfile.web` (next build im Image) | `railway.web.json` | `cbmweb-production.up.railway.app` | `/` |

Das Dockerfile wählt die Service-Variable `RAILWAY_DOCKERFILE_PATH`; Healthcheck und Restart-Policy kommen aus der
`railway.<dienst>.json`, deren Pfad im Dashboard unter Settings → Config-as-code je Dienst eingetragen wird (nicht
per CLI setzbar). Die Engine hört auf Railways `PORT`, lokal auf `ENGINE_PORT` (3210).

Watch Paths (Befund 13.09.2026: Engine-Deploy vom 11.09. und Web-Deploy vom 13.09. standen auf SKIPPED, weil nur
`/apps/<dienst>/**` beobachtet wurde und die Änderungen in `packages/*` lagen): beide Dienste beobachten jetzt
`/apps/<dienst>/**`, `/packages/**`, `/drizzle/**`, `/package.json`, `/package-lock.json`. Die Liste steht in
`railway.<dienst>.json` unter `build.watchPatterns` (Config-as-code gewinnt gegen das Dashboard) und ist zusätzlich im
Dashboard gesetzt: Dienst → Settings → Build → Watch Paths. Ein Deployment mit Status SKIPPED heißt immer: der Commit
hat keinen beobachteten Pfad berührt. Dann prüfen, ob das stimmt, sonst Deployments → „Deploy latest commit“.

Variablen (per `railway variable set --service <dienst>` aus `.env.local` gesetzt, 05.09.2026):
- Engine: `DATABASE_URL`, `SOLANA_DEVNET_RPC_URL`, `SOLANA_DEVNET_RPC_URL_2`, `SOLANA_DEVNET_RPC_URL_3`, `SOLANA_PAYER_SECRET_KEY`,
  `SOLANA_PAYER_PUBKEY`, `TEST_USDC_MINT`, `KEEPER_MAX_OPEN`, `RAILWAY_DOCKERFILE_PATH`.
- Web: `DATABASE_URL`, `SOLANA_DEVNET_RPC_URL_4` (nur Nutzer-Transaktionen), `NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL`,
  `NEXT_PUBLIC_CLUSTER`, `SOLANA_PAYER_SECRET_KEY`/`_PUBKEY` (Faucet), `TEST_USDC_MINT`, `NEXT_PUBLIC_PRIVY_APP_ID`,
  `NEXT_PUBLIC_PRIVY_CLIENT_ID`, `PRIVY_APP_SECRET`, `ARCJET_KEY`, `ARCJET_ENV=production`,
  `NEXT_PUBLIC_WS_URL=wss://cbmengine-production.up.railway.app`, `NEXT_PUBLIC_SITE_URL=https://cbmweb-production.up.railway.app`
  (Open-Graph-Bilder und Teilen-Links der Gewinn-Karte, PLAN.md §15.3; Default ist dieselbe Domain), `ENGINE_URL=https://cbmengine-production.up.railway.app`
  (signierte Ticks für Trades, PLAN.md §13; ohne die Variable gilt `http://localhost:3210` und jeder Trade scheitert),
  `RAILWAY_DOCKERFILE_PATH`.
  `NEXT_PUBLIC_*` und `DATABASE_URL` werden beim Build ins Image gebacken (ARGs im Dockerfile); nach einer Änderung
  neu deployen.

### Pull-Oracle-Umstieg (PLAN.md §13), Reihenfolge
1. Programm-Upgrade (Schritte 1 bis 4): `buy_with_tick`/`sell_with_tick` kommen dazu, `buy`/`sell`/`post_tick` bleiben.
2. `ENGINE_URL` auf der Web-App setzen (`--skip-deploys`), dann ZUERST die Web-App, DANACH die Engine deployen
   (im Railway-Dashboard das Engine-Deployment des Pushs abbrechen und nach dem Web-Deploy neu auslösen). Grund: die
   alte Web-App handelt mit `buy`/`sell` gegen den letzten Chain-Tick; sendet die neue Engine keine Ticks mehr, wäre
   dieser Preis minutenlang veraltet. Andersherum ist harmlos: die neue Web-App bekommt von der alten Engine kein
   signiertes Tick (404) und meldet „Market is closed“, bis die Engine nachzieht. Ab dann holt die Web-App die Ticks
   signiert von `/api/markets/:id/tick`.
3. `/health` der Engine: `rpc` zeigt nur noch Key 1 (Settlement) plus Ausweich-Keys bei 429; Ziel ≤ 0,3 Aufrufe/s.
4. Übernächstes Upgrade: `buy`, `sell`, `post_tick` entfernen.

### Discovery-Proxy und Feed-Relay, seit 05.09.2026

**Betrieb:** `TIKTOK_FEED_PROXY_URL` auf der Railway-Engine = Webshare Static Residential (Shared, 20 IPs, 250 GB, Germany, High IP
Reputation, ~8 $/Monat, Konto Armin). Nur die Feed-Requests laufen durch den Proxy (undici ProxyAgent in `adapters/tiktok.ts`),
alles andere direkt. Gemessen 06.09.2026 aus dem Railway-Container: 8/8 Regionen mit je 20 Rooms. Bei Sperre: im Webshare-
Dashboard eine andere der 20 IPs eintragen (Proxy List), Variable umsetzen. Der Feed zieht rund 20 GB/Tag bei 3 Seiten pro
Region und Minute; die 250 GB reichen für 15 Regionen × 1 Seite pro Minute, sonst `FEED_PAGES` senken.

**Reserve (Relay auf einem Gerät zu Hause):**

TikTok beantwortet den `feed`-Endpunkt (Discovery) nur von Wohnanschluss-IPs. Gemessen aus dem Railway-Container:
EU West 403 leer, US East 200 mit leerem Body (alle paar Minuten eine Seite), Webshare-Datacenter-Proxy 403 (40/40),
TikTool-signiert 200 leer. `room/info` und `battle/info` funktionieren aus Railway. Deshalb läuft nur die Discovery
über einen Relay auf einem Gerät mit Wohnanschluss (Mac oder Raspberry Pi), die Engine auf Railway pollt alles andere selbst.

- Bedienung auf dem Mac: `npm run relay:up` startet Relay und Quick-Tunnel und trägt die neue Adresse als
  `TIKTOK_FEED_RELAY_URL` auf der Railway-Engine ein (Engine deployt neu). `npm run relay:down` stoppt beides.
  Nach Schlaf oder Neustart des Macs erneut `relay:up`, weil ein Quick-Tunnel dann eine neue Adresse bekommt.
- Relay: `npm run relay` (apps/engine/src/relay.ts, Port `RELAY_PORT` 3220, Schlüssel `TIKTOK_RELAY_KEY`). Antwortet nur
  auf `/feed?region=…` mit gültigem Header `x-relay-key` und reicht TikToks Antwort unverändert durch.
- Cloudflare-Tunnel davor (Konto Armin, Tunnel `TIKTOK-BATTLE`): `sudo cloudflared service install <token>` auf dem Mac,
  im Dashboard Public Hostname → `http://localhost:3220`. Für Tests reicht `cloudflared tunnel --url http://localhost:3220`
  (zufällige trycloudflare-Adresse, wechselt bei jedem Start).
- Engine (Railway): `TIKTOK_FEED_RELAY_URL=https://<hostname>` und dieselbe `TIKTOK_RELAY_KEY`. Ohne die Variable fragt die
  Engine TikTok direkt (lokaler Betrieb).
- Fällt der Relay aus, laufen erkannte Battles weiter, neue werden nicht gefunden; `scan_done` zeigt `roomsSeen 0`.

Danach im Privy-Dashboard `https://cbmweb-production.up.railway.app` zu den Allowed Origins hinzufügen.
Deploy läuft automatisch bei jedem Push auf `main`; manuell `railway service redeploy --service <dienst>`.
Logs: `railway logs --service <dienst>`. Nie zwei Keeper parallel (lokal + Railway): der zweite voidet dem
ersten die Märkte nach dem Sweep. Lokale Engine aus, sobald Railway läuft.

```bash
git add -A && git commit -m "…"        # nur nach Armins Freigabe
git push origin main                   # löst den Railway-Deploy aus
```

## Gotchas (aus Stock-Comparison, haben dort tatsächlich gebissen)

| Symptom | Ursache | Fix |
|---|---|---|
| `Error reading manifest from path: programs/<dir>/Cargo.toml` | Fremdes Verzeichnis unter `programs/` | Nur Programme unter `programs/`; Tests in `tests/`, Vitest `cacheDir` außerhalb |
| `Access violation in stack frame 5` bei `init_lp_vault` | Vier `init`-Token-Accounts in einer Ix sprengen den 4-KB-Stack | Alle Accounts der Ix boxen (`Box<Account<…>>`) |
| `struct takes 1 lifetime argument but 4 were supplied` | Anchor 1.x: `Context<'info, T>` | Signatur `Context<'info, PostTick<'info>>` |
| `expected Pubkey, found AccountInfo` in `CpiContext::new` | Anchor 1.x: `CpiContext::new(program_id: Pubkey, …)` | `*token_program.key` übergeben |
| `unresolved import crate::__client_accounts_*` | `#[program]` braucht Glob-Re-Exports der Instruktionsmodule | `pub use instructions::…::*;` behalten, `handler` als `pub(crate)` |
| Deploy läuft > 10 min, dann `Max retries exceeded` | `--use-rpc` | Flag weglassen |
| `N write transactions failed` | Devnet/Helius verwirft Buffer-Writes | Denselben Deploy-Befehl erneut (Buffer-Keypair) |
| `account data too small for instruction` | Binärdatei größer als ProgramData | `solana program extend`, dann Deploy |
| Deploy ok, altes Verhalten im Client | IDL nicht synchronisiert | `npm run battle:sync-idl`, Typecheck |
| `ConstraintDuplicateMutableAccount` (2040) an `treasury` | Treasury war eine Nutzer-ATA | Treasury = ATA der Config-PDA |
| `next build`: `'@anchor-lang/core' does not contain a default export` | Paket ohne `exports`-Map: Webpack ESM, Node CJS | Namespace-Import beidseitig auflösen (Muster `program.ts` aus Stock-Comparison), `serverExternalPackages`, Client-Komponenten importieren nur Konstanten |

## Account-Layout-Regel (Upgrades ohne Migration)

Neue Felder verbrauchen `_padding`-Bytes, `LEN` bleibt byte-identisch (kein `realloc`); alte Konten
liefern `0`, als Default behandeln. Neue Fähigkeiten als NEUE Instruktionen, nie durch Ändern der
Account-Liste oder Args bestehender Instruktionen. Reservierte Puffer: Config 64 B, LpVault 40 B,
LpPosition 32 B, Market 64 B (Phase 2: pm-AMM-Felder), Position 24 B (8 B gingen am 04.09.2026 an
`cost_basis_b`), Session 32 B.
