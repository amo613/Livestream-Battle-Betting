# Creator Battle Markets

Live-Prediction-Markets auf TikTok LIVE PK-Battles. Zwei Creator battlen ~5 Minuten; Nutzer handeln
Anteile darauf, wer gewinnt, während sich der Score bewegt. Polymarket-Stil: Positionen können vor
der Auflösung verkauft werden. Chain: Solana (Anchor). Oracle: eigenes unsigniertes Polling der
TikTok-Webcast-Endpunkte (siehe `PLAN.md` §2).

Lies `PLAN.md`, bevor du irgendetwas Architektonisches anfasst. Diese Datei beschreibt, WIE wir arbeiten.

## Arbeitsregeln (verpflichtend, bei jeder Aufgabe)

Zu Beginn jeder Coding-Aufgabe beide Skills laden und wörtlich befolgen:
`karpathy-guidelines` und `ponytail` (Stufe: full). Sie sind nicht optional und keine Vorschläge.
Die Regeln unten sind die Kurzfassung, damit sie auch gelten, wenn die Skills nicht geladen sind.

### YAGNI
- Nur bauen, was die aktuelle Aufgabe braucht. Keine spekulativen Features, Optionen, Flags oder
  Gerüste „für später“. Wenn ein Bedarf spekulativ ist: weglassen und in einer Zeile sagen.
- Keine Abstraktion für eine einzige Verwendung. Kein Interface mit einer Implementierung, keine
  Factory für ein Produkt, keine Config für einen Wert, der sich nie ändert.
- Löschen schlägt Hinzufügen. Langweilig schlägt clever.

### Karpathy
- Erst denken, dann coden: Annahmen benennen, Trade-offs offenlegen, bei echter Unklarheit fragen.
  Wenn es einen einfacheren Weg gibt: sagen und widersprechen.
- Einfachheit zuerst: der minimale Code, der das Problem löst. 200 Zeilen, die 50 sein könnten,
  werden neu geschrieben.
- Chirurgische Änderungen: nur anfassen, was die Aufgabe verlangt, bestehenden Stil übernehmen,
  Nachbarcode nicht „verbessern“. Nur die Waisen aufräumen, die die eigene Änderung erzeugt hat.
- Zielgetrieben: jede Aufgabe in eine prüfbare Bedingung verwandeln („den fehlschlagenden Test
  schreiben, dann grün machen“; „Typecheck + laufen lassen + beobachten“). Bei mehrstufiger Arbeit
  einen kurzen Plan mit Prüfschritt pro Punkt nennen.

### Ponytail-Leiter (bei der ersten Sprosse anhalten, die trägt)
1. Muss das überhaupt existieren? 2. Gibt es das schon in dieser Codebase? 3. Stdlib? 4. Native
Plattformfunktion? 5. Bereits installierte Dependency? 6. Geht es in einer Zeile? 7. Erst dann:
der minimale Code, der funktioniert.
- Den gesamten Ablauf, den die Änderung berührt, lesen, bevor eine Sprosse gewählt wird. Nie faul
  beim Verstehen.
- Bugfix = Ursache, an der gemeinsamen Stelle, durch die alle Aufrufer laufen.
- Bewusste Abkürzungen markieren mit `// ponytail: <Grenze>, <Upgrade-Pfad>`.
- Nicht-triviale Logik hinterlässt genau einen ausführbaren Check (kleiner Test oder assert-basierter
  Selbsttest).
- Output: Code zuerst, danach höchstens drei kurze Zeilen: was ausgelassen wurde, wann es dazukommt.

### Clean Code und saubere Architektur haben oberste Priorität
- Wir denken voraus, um technische Schulden zu vermeiden, aber „voraus“ heißt klare Grenzen und
  gute Namen, nicht zusätzliche Schichten. Eine saubere Architektur versteht ein neuer Engineer in
  einer Stunde.
- Grenzen sind explizit: Oracle (liest TikTok) → Market Engine (entscheidet) → Chain (settelt) →
  Web (zeigt). Daten überschreiten Grenzen als typisierte, versionierte Records, nie als rohes
  Provider-JSON.
- Eine Quelle der Wahrheit pro Fakt. Abgeleitete Werte werden berechnet, nicht doppelt gespeichert.
  Konkret: Bestand und Abholbares kommen NUR von der Chain (`apps/web/lib/positions.ts`), Historie
  und realisierter Gewinn NUR aus Programm-Events (`@cbm/db/ingest`, geschrieben von dem, der die
  Transaktion sendet: Web-App und Keeper). Der Browser rechnet keinen Bestand aus eigenen Trades.
- Jede externe Abhängigkeit (TikTok-Endpunkte, Solana RPC) sitzt hinter einem Modul mit einem
  typisierten Interface, damit sie getauscht oder gemockt werden kann, ohne Aufrufer anzufassen.
- Geld- und Settlement-Pfade bekommen zuerst Tests. UI-Politur bekommt sie zuletzt.
- Namen beschreiben die Domäne (battle, creator, market, position, resolution), nicht den Mechanismus.

## Konventionen
- TypeScript strict überall. ESM. Node 24. npm Workspaces wie in Solana-Stock-Comparison (Layout siehe `PLAN.md`).
  Bei Privy, Auth, Tx-Helfern, Vault, Railway und Tests zuerst dort nachsehen und übernehmen, statt neu zu bauen.
- Jeder Datensatz aus einer Datenquelle trägt `source: "selfmade-poll" | "euler-ws" | "browser-ws"`.
- int64-IDs von TikTok (battle_id, user_id, room_id) sind durchgehend Strings. Nie `Number()` darauf.
- Zeitstempel sind Epoch-Millisekunden (`number`) im Code, ISO-Strings nur an den Rändern.
- Fehler an Vertrauensgrenzen (Oracle-Input, On-Chain-Ergebnisse, Nutzereingaben) werden validiert.
  Intern unmögliche Zustände werden nicht mit Code verteidigt.
- Keine Gedankenstriche in ausgelieferter Prosa. Deutsche Doku und Code-Kommentare, englischer Code
  und englische UI-Texte (Entscheidung 05.09.2026, Zahlenformat en-US).
- `data/`, `.env.local` und alles mit Keys werden nicht committet. Keys liegen in `.env.local`
  (`TIKTOOL_API_KEY`, `NEXT_PUBLIC_PRIVY_APP_ID`, `NEXT_PUBLIC_PRIVY_CLIENT_ID`,
  `PRIVY_APP_SECRET`, `ARCJET_KEY`, `ARCJET_ENV`, `SOLANA_DEVNET_RPC_URL`, `SOLANA_DEVNET_RPC_URL_2`,
  `SOLANA_DEVNET_RPC_URL_3`, `SOLANA_DEVNET_RPC_URL_4`, `SOLANA_PAYER_SECRET_KEY`, `SOLANA_PAYER_PUBKEY`, `TEST_USDC_MINT`, `DATABASE_URL`,
  `TIKTOK_RELAY_KEY`, auf der Railway-Engine zusätzlich `TIKTOK_FEED_RELAY_URL`).
- RPC-Keys sind getrennt: Key 1, 2 und 3 gehören dem Keeper (Key 1 alles, 2 und 3 nur als Ausweich bei 429), Key 4 exklusiv der
  Web-App für Nutzer-Transaktionen (`solanaDevnetTxRpcUrl()`). Nie mischen, jeder Key hat sein Limit.
  Markt-Deckel `KEEPER_MAX_OPEN` (Railway: 28; bei 30 kamen zu oft 429), Tracking-Deckel = Markt-Deckel + 10.
  Gebührenparameter leben im Config-Account UND in `CONFIG_PARAMS` (Spiegel, Web-Quote): nach jeder Änderung
  `scripts/update-config.ts` fahren, sonst weichen Quote und Chain ab.
- Programmfehler übersetzt NUR der Server (`apps/web/lib/program-error.ts`, Execute-Route): Simulations-Log, On-chain-Fehler und
  SPL-Token-Log werden über die IDL zu `{ error, code }`; der Client (`explainTxError`) wählt den Satz nur nach `code`. Keine Regex
  auf Fehlertexte im Browser (15.09.2026, vorher verdeckte `/stale|tick/i` jeden Trade-Fehler).
- Web-App lokal auf Port 3200, Engine (WebSocket + History-Route, keine UI) auf 3210. Privy Allowed Origins: `http://localhost:3200`
  und die Railway-Domain.

## Aktueller Stand des Repos (05.09.2026, Phase 1 umgesetzt, Review-Fixes eingespielt)
- Layout wie `PLAN.md` §4: `apps/engine` (Oracle → Market-Service → SolanaKeeper → WebSocket :3210, keine eigene UI), `apps/web` (Next.js :3200), `packages/domain`, `packages/db`, `programs/battle`, `tests/battle`.
- Programm auf Devnet `GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB`, tUSDC-Mint in `TEST_USDC_MINT`,
  LP-Vault befüllt. `data/` legt die Engine beim Start selbst an (Events und kompakte Score-Verläufe in
  `data/scores/`); die Aufzeichnungen bis 05.09.2026 sind nach dem Modell-Fit gelöscht worden.
- Der Keeper sendet Settlement über Key 1 und weicht bei 429 auf Key 2 und 3 aus (`SOLANA_DEVNET_RPC_URL`, `_2`, `_3`), deckelt gleichzeitig
  offene On-Chain-Märkte (`KEEPER_MAX_OPEN`, Default 20; eigene plus fremde offene laut letztem Sweep, damit ein
  Redeploy nicht doppelt öffnet), wiederholt resolve/void bis zu 3× (Fallback: void; „bereits finalisiert“ liest den
  Chain-Stand, Signatur dann `null`) und voidet beim Start sowie alle 2 min verwaiste Märkte (on-chain offen, hier
  unbekannt UND laut Chain-Zeit seit 2 min vorbei). Regeln dafür liegen rein in `keeper/rules.ts` (getestet), RPC-Aufrufe
  werden je Key und Methode gezählt (`/health`, Bot `/keeper`). Beim Herunterfahren wartet `drain` bis 9 s auf laufende
  Auflösungen. Nie zwei Keeper parallel laufen lassen.
- Battle-Lebenszyklus (08.09.2026, Ursache für „nur 10 Märkte“ und ewige „Refunded · data gap“-Zeilen): der Tracker beendet
  ein Battle per Signal (Ergebnis, end_time, Status ≥ 2, finished), per Uhr (Start + Dauer + 10 s, Zeiten sind sticky)
  oder per Verschwinden (30 s nicht gesehen ⇒ `data_gap`); Ergebnisfenster 60 s, Ticks nur bei gesehenem Battle. Der
  Market-Service schließt den Spiegel vor dem Chain-Aufruf, entfernt das Battle nach `closed` (letzte Nachricht ist
  `removed`, der Browser ignoriert spätere Pushes) und räumt als Netz nach 2 min ohne Aktivität. Regeln in
  `domain/rules/market.ts` (`isBattleOver`, `closeReason`).
- Programm-Stand Slot 496195875 (10.09.2026, `close_market` und Uhr-Prüfung in `open_market`, PLAN.md §14.7; 816 KB von
  816 KB allokiert, nächstes Upgrade braucht `extend`). Davor Slot 495824424 (09.09.2026, Creator-Beteiligung: `credit_creators`, `set_creator_owner`, `claim_creator`,
  `sweep_creator`, 805 KB nach `extend` um 160 KB). Davor Slot 495158628 (08.09.2026, Pull-Oracle: `buy_with_tick`/`sell_with_tick`).
  Davor Slot 494014351 (06.09.2026): Vault führt `open_exposure_usd` (NAV = owned − open_exposure), Position
  trägt `rent_payer` (Rent geht beim Claim-Crank an den Session-Key zurück), Sell prüft den Hausdeckel,
  Resolve prüft Winner gegen Scores, Handel schließt per Uhr bei τ < 8 s. Die Sprung-Pause (Δlead > 25 %) ist
  komplett raus, in Engine, Domain und Programm; `post_tick` pausiert nur noch bei τ < 8 s.
- Read-Model: `trades` schreibt, wer sendet (Web-Route, Keeper-Crank), Positionen kommen von der Chain; `MarketResolved`/`MarketVoided`
  aus derselben Ingest-Funktion setzen den Markt-Status. Netz dahinter (13.09.2026, `keeper/reconcile.ts`): alle 2 min werden DB-Zeilen,
  die über 10 min „open“ stehen, über die Transaktionen ihres Markt-Kontos neu eingespielt (idempotent, ≤ 20 je Lauf); damit ist
  die Chain die Quelle für den Spiegel, unabhängig davon, welcher Prozess den Abschluss gesendet hat. Prüfung: „open“-Zeilen älter als 12 min = 0,
  `ticks`/`events` werden nach 7 Tagen gelöscht (14.09.2026); die Gewinn-Karte hat ihre Kurve in `markets.series` (Pool-Preis der
  Seite A, beim Abschluss verdichtet), Märkte ohne `series` fallen auf die Modellwahrscheinlichkeit aus `ticks` zurück. Faucet-Grants werden unter Nutzer-Sperre reserviert.
  DB ist Railway Postgres im selben Projekt (seit 13.09.2026, vorher Neon); Zugriff vom Mac über die öffentliche Proxy-Adresse.
  Realisierter Gewinn (Portfolio, Navi, Leaderboard) folgt EINER Regel in `domain/rules/realized.ts`: ein Markt
  zählt erst, wenn er abgeschlossen ist und keine Auszahlung mehr aussteht.
- Keeper-Nachlauf alle 2 min: verwaiste offene Märkte voiden (Status-Filter im `getProgramAccounts`, nie alle Märkte),
  danach abgeschlossene Märkte mit noch offenen Positionen erneut cranken (fällig ab `finalized_ts` + 60 s, höchstens
  3 Versuche je Markt, kein zweiter Durchlauf parallel). Tick- und Halt-Sends gibt es seit dem Pull-Oracle nicht mehr.
- Ops-Bot (Telegram, `apps/engine/src/ops`): Alerts mit Entwarnung, `/health`, `/markets`, `/keeper`; nur der Chat aus
  `TELEGRAM_CHAT_ID`. Creator-Datenbank (`apps/web/lib/creators.ts`, `/c/<handle>`, `/creators`, Suche in der Leiste):
  Schlüssel TikTok-User-ID, Profil aus `api-live/user/room` (domain/tiktok/profile.ts), Bilanz aus `battles`.
  Leaderboard mit Woche/Gesamt und Serie (`domain/rules/ranking.ts`); Portfolio zeigt „awaiting payout“ 2 min lang.
- WS: pro Tick nur der letzte Verlaufspunkt (`history`/`priceHistory` mit einem Element), der Client hängt an;
  volle Verläufe im Snapshot und über `/api/battles/:id/history`. Die Battle-Seite rendert mit dem Erstzustand aus
  `GET /api/battles/:id` (serverseitig über `ENGINE_URL`, PLAN.md §15.6), damit Chart und Player nicht auf den Snapshot warten.
- Pull-Oracle (08.09.2026, PLAN.md §13): der Keeper postet keine Ticks und Halts mehr. Die Engine signiert den aktuellen
  Tick auf Anfrage (`GET /api/markets/:id/tick`, `domain/program/signed-tick.ts`, Signer = Keeper-Key), die Web-Build-Route
  legt Ed25519-Instruction plus `buy_with_tick`/`sell_with_tick` in die Transaktion (`ENGINE_URL`), das Programm prüft
  Signatur, Frische (5 s) und tick_id und wendet den Tick wie `post_tick` an. Der Spiegel projiziert den aktuellen Tick
  auf den Chain-Stand (`mirror.ts`), die Quote in der Route nutzt dieselbe Regel (`domain/program/projection.ts`);
  Kreuzprobe in `tests/battle`. Abgelaufener Tick ⇒ die Web-App holt einmal frisch (`execute.ts`). Settlement-Sends
  laufen auf Key 1, bei 429 auf Key 2 und 3 (`keeper/rules.ts` `acrossLanes`), web3.js-Retry bei 429 ist aus.
  `buy`/`sell`/`post_tick` bleiben ein Upgrade lang für den Umstieg.
- Creator-Beteiligung (09.09.2026, PLAN.md §14): Gebühr 1,2 % Basis + bis 2 % Rampe, je Gebühr 25 % an den Creator der
  gehandelten Seite (bleibt bis `credit_creators` im Collateral-Vault, Zähler je Seite im Market), 16,67 % Treasury, Rest LPs.
  `Creator`-Account und Token-Konto je TikTok-ID, `set_creator_owner` nach der Bio-Verifikation (`/account`, Code `cbm-…`,
  `api-live/user/room`, Arcjet 5 je 30 min), `claim_creator` nur durch den Besitzer, `sweep_creator` nach 180 Tagen ohne
  Gutschrift. Guthaben und Claim liegen auf `/account` je verifiziertem Profil (`GET /api/creators/claim`), die Creator-Seite
  ist öffentlich. Engine crankt die Gutschrift nach jedem Settlement, Nachlauf über die DB (`creators_credited_ms`).
  Kontostände kommen NUR von der Chain (`fetchCreator`). Markt-Konten werden nach Crank und Gutschrift geschlossen
  (`close_market`, Rent-Pfand zurück an den Keeper, DB-Nachlauf `closed_ms`; Befund 10.09.2026: 15 SOL Pfand am Tag bei
  7.500 Märkten, 99,8 % ohne Trade). Poll-Takt nach Restzeit: 2 s, 500 ms unter 60 s, 250 ms unter 20 s
  (`oracle/poll-rate.ts`), Metriken je Stufe in `/health` und Bot `/health`, Alarm ab 5 % Fehlern.
- 11.09.2026 (PLAN.md §15): Verfall-Job `sweepExpiredCreators` im SolanaKeeper (täglich, Regel `expiredCreators` in
  `keeper/rules.ts`); Void-UX mit einer Textquelle (`features/feed/settled.ts`: `voidReasonText`, `voidExplanation`,
  `REFUND_NOTE`) auf Battle-Seite, Ticket und Portfolio (`realizedOutcome` in `lib/holdings.ts`); Gewinn-Karte unter
  `/share/<battleId>/<wallet>` (Daten `lib/share-card.ts`, Bild `features/share/card-image.tsx` per `next/og`, statische TTFs
  in `apps/web/assets/fonts`, `NEXT_PUBLIC_SITE_URL`). X als Marktquelle geprüft und verworfen (§15.4).

## Tests sind Pflicht, nicht Kür
- Jede Formel und jede Regel in `packages/domain` hat einen Test mit handgerechneten Erwartungswerten
  (Pricing, L(τ), Gebühren, Elo, Void-Regeln, Vault-NAV und Gebühren-Akkumulator).
- Das Programm hat eine LiteSVM-Suite, die den kompletten Lebenszyklus fährt (Bootstrap → LP →
  Markt → Ticks → Trades → Auflösung → Claims → LP-Withdraw) und nach jedem Schritt die
  Solvenz-Invarianten prüft. Erwartete Zahlen werden von Hand gerechnet und im Test kommentiert.
- Oracle-Parser und Tracker-Zustandsmaschine werden gegen aufgezeichnete JSONL-Snapshots aus
  `data_run0/` und `data/` getestet (echte Battles, inkl. Ende, Result-Fenster, nächstes Battle).
- Nichts gilt als fertig, bevor `npm run check` (Lint, Typecheck, Tests, Programm-Tests, Build)
  grün ist und die Ausgabe gezeigt wurde. „Sollte funktionieren“ ist kein Ergebnis.
- Deploy nur nach `DEPLOY.md`, Schritt für Schritt, mit den dort notierten Gotchas.

## Befehle
- `npm run engine`, `npm run web`, `npm run check` (lint, typecheck, alle Tests, Programm-Tests, Build).
- `npm run test:program` braucht `anchor build` vorher; `npm run battle:sync-idl` nach jedem Build.
- `npx tsx scripts/devnet-smoke.ts` und `scripts/devnet-session-smoke.ts` prüfen das deployte Programm.
- `npx tsc --noEmit` ist die Mindestprüfung, bevor irgendetwas als „funktioniert“ gilt.

## Entschieden (ohne neue Belege nicht neu verhandeln)
- Einzige Oracle-Quelle ist eigenes unsigniertes Polling alle 2 s (gemessen am 2026-09-03: 285 Battles, 95 % mit
  explizitem Ergebnis). Euler-Stream und Headless-Browser-Capture wurden am 05.09.2026 entfernt: sie flossen in
  keine Entscheidung ein und kosteten Verbindungen, vier Chrome-Prozesse und 27 MB Mitschnitt je 6 min. Der
  Euler-Adapter liegt auskommentiert als Notfallreserve in `apps/engine/src/adapters/euler.ts`. Die Engine
  schreibt nichts mehr auf die Platte; Betriebslog geht auf stdout, Dauerhaftes steht in der DB.
- MVP-Markets: nur Winner (Final Score ist derselbe Market). Nur 1v1 mit `battle_type === 1`.
- Fair-Value-Modell (Fit 05.09.2026 auf 3.546 Battles, Holdout-geprüft): σ₀ = 2,5 auf der Ø-Rate seit
  Start plus Comeback-Sockel f(τ) = 12 % + 10 %·τ/T (22 % zu Beginn, 12 % am Ende). Neu fitten mit
  `npx tsx apps/engine/scripts/calibrate.ts` (braucht Aufzeichnungen in `data/scores/`), Parameter nur mit
  besserem Holdout-Log-Loss ändern.
- Void-Regeln: Abbruch (cut short), Room offline vor Ende, Unentschieden, nicht-1v1, Datenlücke > 30 s.
- Streams werden vorerst über die FLV-Pull-URL aus `room/info` gezeigt; kann später ein
  „Auf TikTok ansehen“-Link werden.
