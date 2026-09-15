# PLAN.md — Creator Battle Markets

Stand: 2026-09-04. Machbarkeit bewiesen (§2). Das hier ist der Bauplan. `CLAUDE.md` sagt, wie wir arbeiten.

## 0. Entscheidungen auf einem Bildschirm

| Thema | Entscheidung | Warum (kurz) |
|---|---|---|
| Produkt | Live-Markets auf TikTok-PK-Battles, ein Market pro Battle: „Wer gewinnt?“ Vor dem Ende handelbar. | Nativ, maschinenlesbar, 5-Minuten-Events. |
| Oracle | Eigenes unsigniertes Polling von `feed`, `room/info`, `battle/info` alle 2 s als Basis für alle Battles. Headless-Browser-WS für die Top-10 nach Zuschauern, Euler-WS für die Top-3, beides als zweites/drittes Signal. | Discovery gibt es nur über den Feed. Polling kostet 2 Requests pro 2 s pro Battle; ein Browser-Tab kostet ~100–150 MB RAM pro Battle. WS ist ~0,4 s schneller, liefert aber dieselben Daten. Euler-Free-Tier zählt Connects (500/h). |
| Pricing | Modell-verankerter virtueller CPMM („re-pegged CPMM“) mit abnehmender Tiefe L(τ) = L₀·√(τ/T): der Pool-Preis wird bei jedem Tick auf eine Mischung aus score-basierter Siegwahrscheinlichkeit und dem durch Flow verschobenen Pool-Preis neu zentriert. State und Interfaces sind von Anfang an so geschnitten, dass Phase 2 (pm-AMM-Kurve, On-Chain-Modell, signierte Ticks) ein Upgrade ohne Migration ist. | Bildet Live-Score und Handelsfluss ab; eine Integer-Wurzel pro Operation; expliziter Verlustdeckel fürs Haus; Phase 2 ist fest eingeplant (§3.6). |
| Early Exit | Rückverkauf in denselben hausgedeckten Pool. | Immer liquide, keine Gegenpartei nötig, keine off-chain signierten Quotes. |
| Chain | Solana, Anchor 1.x. Position-PDA pro (User, Market); keine Outcome-Mints im MVP. Keeper postet Ticks + Resolution. | Rent und Churn von Mints pro 5-Minuten-Market ist Verschwendung. |
| Login | Privy (Social-Login + Embedded Wallet + externe Wallets wie Phantom/Solflare). Eigene Session-Key-Instruction im Programm, damit Trades kein Popup brauchen. Nutzer zahlen ihre Netzwerkgebühren selbst. | Privy-App existiert bereits, Setup aus Solana-Stock-Comparison übernehmbar; ein Anbieter für alles. |
| Geld | Zuerst Devnet: eigener `tUSDC` + Devnet-SOL über einen Faucet-Button (1.000 tUSDC + 0,25 SOL pro Klick, 3 Klicks pro 6 h). Echtes USDC auf Mainnet erst nach dem rechtlichen Gate. | GGL behandelt Event-Kontrakte als Glücksspiel; ohne Einsatz kein Glücksspiel. Nutzer als eigener Fee-Payer heißt später kein Umbau. |
| Web | Next.js 16 App Router, React 19, TypeScript, Zustand + TanStack Query, WebSocket von unserer Engine. | Standard-Stack 2026, kleines Team. |
| Charts | Liveline (Quelle vendored, MIT) für den Live-Wahrscheinlichkeits-Chart und den A-vs-B-Score-Chart. | Bestaussehende Live-Linie; Marker, feste Y-Achse, Idle-Loop ergänzen wir. |
| Design | Dunkles Live-Terminal (Redesign 05.09.2026 nach Claude-Design-Mockup): warmes Fast-Schwarz, Archivo (sehr schmal, fett) + Martian Mono, Säuregelb als einziger Aktions-Akzent, abgeschrägte Kanten statt Radien, Wahrscheinlichkeit ist der Held, zwei gleichwertige Seitenfarben, Layout bewegt sich nie. UI-Texte Englisch. Bann-Liste in §7. | Recherche: was preisgekröntes Design von KI-Slop trennt. |
| Repo | npm-Workspaces-Monorepo wie Stock-Comparison: `apps/web`, `apps/engine`, `packages/domain`, `packages/db`, `programs/battle`. Ein Backend-Prozess im MVP. | Gleiche Struktur wie das Schwesterprojekt, Railway-Deploy-Muster übernehmbar, keine zusätzlichen Tools. |
| Ratings | Elo pro Creator (K = 24, Multiplikator für Siegmarge) setzt den Eröffnungs-Prior p₀. | Billig, verstanden, wird mit jedem Battle besser. |

## 1. Produkt

**Ein Satz.** Nutzer sehen zwei TikTok-Creator fünf Minuten battlen und handeln darauf, wer gewinnt, während sich der Score bewegt; Positionen können jederzeit verkauft werden; das Ergebnis wird automatisch aus TikToks eigenen Battle-Daten gesettelt.

**MVP-Umfang (Phase 1)**
- Feed laufender Battles (automatisch entdeckt), jedes ein Market mit zwei Preisen, die sich zu 100 addieren.
- Battle-Seite: beide Streams, Live-Scores, Wahrscheinlichkeits-Chart, Trade-Ticket, eigene Position, Verkauf mit einem Tap.
- Onboarding ohne Wallet (Google/Apple), Spieltoken-Guthaben, Leaderboard nach Spieltoken-P&L.
- Automatisch open → trade → suspend → resolve → claim, mit Void/Refund nach den Regeln unten.

**Nicht im MVP.** Overtake-/Margin-/Target-Markets, Multi-way-Markets, Orderbuch, Echtgeld, Creator-Profile, Benachrichtigungen, Referral, Mobile-App. Alles als spätere Phasen in §10.

**Market-Regeln (fix, bevor ein Market öffnet)**
- Market = eine TikTok-`battle_id`, genau zwei Anchors, `battle_type === 1`.
- Öffnet, wenn der Tracker das Battle laufend sieht mit ≥ 90 s Restzeit. Handel pausiert bei τ < 8 s (Entscheidung 05.09.2026: kein Halt mehr bei Score-Sprüngen, der Tick mit dem neuen Preis und StaleTick auf der Chain decken das ab). Schließt bei `end_time_ms`.
- Gewinner = `battle_result[user].result === 0` aus `battle/info`. Nicht aus Scores abgeleitet.
- Void (alle Positionen zum Einstandspreis erstattet): Unentschieden, `CUT_SHORT`, Room vor Ende offline, kein `battle_result` innerhalb 60 s nach Ende, Datenlücke > 30 s, nicht-1v1 spät erkannt.

## 2. Oracle (bewiesen 2026-09-03, 36-Minuten-Lauf, 285 Battles)

**Quellen und was sie liefern**

| Quelle | Label | Liefert | Rolle |
|---|---|---|---|
| `GET webcast/feed/?channel_id=86&region=XX&max_time=` | `selfmade-poll` | 20 Live-Rooms pro Seite, `link_mic.linked_user_list`, Label „Co-host“ | Discovery |
| `GET webcast/room/info/?room_id=` | `selfmade-poll` | `link_mic.battle_scores`, `battle_settings{battle_id, start_time_ms, duration, finished}`, `rival_anchor_id`, `stream_url` | Scores, Stream |
| `GET webcast/battle/info/?room_id=` | `selfmade-poll` | `battle_id_str`, `battle_settings{status, end_time_ms, battle_type}`, `anchors_info` (Handles), `armies`, `battle_result{result 0 WIN/1 LOSE/2 DRAW, score, diamond_score}` | Identität, Ende, Ergebnis |
| `GET www.tiktok.com/api-live/user/room/?uniqueId=` | `selfmade-poll` | Handle → room_id | Gegner-Stream |
| `wss://ws.eulerstream.com?uniqueId=&apiKey=` | `euler-ws` | `{messages:[{type:"WebcastLinkMicBattle", data:{action:5}}]}` | Ende-Bestätigung |
| Headless Chrome + CDP auf `/@user/live` | `browser-ws` | Protobuf-Frames → `WebcastLinkMicArmies`, `WebcastLinkMicBattle` | Ende-Bestätigung |

Alle IDs sind int64: als Strings parsen (`quoteBigInts` in `src/http.ts`). Keine Cookies, keine Signatur.

**Gemessen**: ~840 Rooms pro Scan über 15 Regionen, 25–50 gleichzeitige Battles, 95,1 % der abgeschlossenen Battles mit explizitem Ergebnis, `end_time_ms` gesetzt 97,5 %, 0 Unentschieden, 2,8 % Rooms vor Ende offline, ~23 % nicht-1v1, Ergebnis sichtbar Median 20 s (p10 8 s), keine echte Verlängerung in 285 Battles, Poll-Intervall p95 2,002 s, 0 % Fehler bei feed/battle_info, 5,9 % transiente `api_4003110` bei room_info (battle_info ist der Fallback für Scores via `armies.hostScore`).

**Pipeline (liegt in `apps/engine/src/oracle/`)**
1. `scanner`: alle 60 s, 15 Regionen × 3 Seiten, Kandidaten = Label „Co-host“ oder genau ein verlinkter User, nach Zuschauern sortiert.
2. `qualifier`: `room/info` pro Kandidat; Tracker starten, wenn `battle_scores.length ≥ 2 && finished !== 1`. Deckel 50 Tracker; ein Tracker pro `battle_id` (Gegner-Room wird übersprungen).
3. `tracker`: `room/info` + `battle/info` je Battle, Intervall nach Restzeit (entschieden 09.09.2026): 2 s bis 60 s Restzeit,
   500 ms darunter, 250 ms in den letzten 20 s. Gemessen 09.09.2026 an einem laufenden Battle (591 Zuschauer, 60 s, drei
   Poller parallel): TikTok liefert bei 250 ms frische Stände (48 verschiedene, kleinster Abstand 206 ms, keine Drosselung,
   Antwortzeit median 260 ms unabhängig vom Intervall); der 2-s-Poller verpasste 23 von 48 Ständen und sah die übrigen im
   Median 450 ms, im p90 2,6 s später. Verzögerung Änderung → Preis damit rund 0,4 s statt 1,3 s in der Schlussphase, bei
   rund 65 statt 35 TikTok-Anfragen pro Sekunde (flach 500 ms wären 140/s, flach 250 ms 280/s: Risiko, dass TikTok die
   Railway-IP auch für room/info sperrt, wie schon beim Feed). Beobachtung: `/health` und Bot `/health` zeigen je Endpunkt
   und Intervall-Stufe Anfragen, Fehler und Antwortzeit p50/p90 der letzten 5 min; Alarm bei Fehlerquote > 5 %.
   Gibt typisierte `BattleTick`- und `BattleEvent`-Records aus; übergibt ans nächste Battle im selben Room; Ende per Signal,
   Uhr oder Verschwinden (§12).
4. `resolver`: bei `battle_result` → `Resolution{battleId, winnerUserId, scores, endTimeMs, snapshotHash}`; bei Void-Bedingungen → `Void{reason}`. Bestätigungsquellen hängen `endSeenAt` für den Audit-Trail an.
5. `keeper`: macht aus Ticks `post_tick`- und aus Resolutions `resolve`-/`void`-Transaktionen (§5). Postet einen Tick nur, wenn sich `p_model` um ≥ 1 Punkt bewegt hat oder 5 s vergangen sind.

Der aktuelle `src/`-Recorder ist diese Pipeline ohne Keeper; er zieht in Phase 1 nach `apps/engine`.

## 3. Market-Mechanik

### 3.1 Fair-Value-Modell (off-chain, in `packages/domain/pricing`)
Die Score-Differenz verhält sich wie eine Brownsche Bewegung (Modell nach Stern 1994, genutzt im In-Play-Sportwetten-Pricing). Mit τ Sekunden Restzeit, Vorsprung l = score_A − score_B und Battle-Länge T = 301:

    p_model = f + (1 − 2f) · Φ( (l + μ·τ) / (σ_eff · √τ) )

- σ_eff = σ₀ · √(rate): Volatilität skaliert mit der Ø-Punkte-Rate seit Battle-Start (beide Seiten), Untergrenze 0,5 Pkt/s. Fit 05.09.2026 auf 3.546 Battles (15.830 Stichproben, 20 % Holdout): σ₀ = 2,5.
- f(τ) = Comeback-Sockel, abhängig von der Restzeit: f(τ) = 0,12 + 0,10·τ/T, p_model bleibt immer in [f(τ), 1 − f(τ)]. Befund 05.09.2026: ein Vorsprung ist viel klebriger als ein reiner Random Walk (σ₀ 2,5 statt 57), aber ein Teil der Battles kippt trotzdem, und zwar früh im Battle öfter (22 % bei τ = T) als am Ende (12 %, Geschenk-Schub in den letzten Sekunden). Log-Loss auf dem Holdout 0,5027; der feste Sockel 14 % mit σ₀ = 8 vom 04.09. lag bei 0,5098, die Basis 50 % bei 0,693. Der scharfe Kern macht den Preis stufig (kleiner Vorsprung ⇒ schnell nahe 1 − f), die Kalibrier-Buckets zeigen aber, dass genau das stimmt: mit σ₀ = 8 war das Modell in den 30-%-Buckets zu vorsichtig (29 % vorhergesagt, 18 % realisiert bei τ = 30 s).
- μ = σ_eff · Φ⁻¹((p₀ − f)/(1 − 2f)) / √T kodiert den Elo-Prior p₀, sodass er mit Battle-Fortschritt verblasst. Solange keine Ratings existieren: p₀ = 0,5 und μ = 0.
- Datenbasis: `data/scores/<battleId>.jsonl` (Zeit + beide Scores je Poll, Meta + Ergebnis am Ende, ~7 KB je Battle). Der Tracker schreibt genau das; `apps/engine/scripts/calibrate.ts` fittet σ₀ und f in unter einer Sekunde.
- Kalibrierziel: 8.000 vs 4.000 bei 60 s Restzeit soll p ≈ 0,90 ergeben.

### 3.2 Pool (on-chain)
Virtueller CPMM mit Tiefe L und Reserven R_A · R_B = L². Preis p_A = R_B / (R_A + R_B).

- **Abnehmende Tiefe (schon in Phase 1):** L(τ) = L₀·√(τ/T). Bei jedem Tick wird L aus L₀ und der Restzeit neu berechnet, bevor die Reserven gesetzt werden. Effekt: je näher das Ende, desto mehr Slippage pro Trade. Das ist der wertvollste Teil von Paradigms pm-AMM-Ergebnis, kostet eine Multiplikation und sichert zusammen mit der Gebührenrampe die 2-s-Oracle-Latenz ab.
- Eröffnung: L = L₀, p_target = p₀ → R_A = L·√((1−p₀)/p₀), R_B = L·√(p₀/(1−p₀)).
- Tick (Keeper postet `score_A, score_B, τ, p_model`, das Programm prüft 0,01 ≤ p_model ≤ 0,99 und das Vorzeichen):

      L = L₀·√(τ/T)
      p_target = w(τ)·p_model + (1 − w(τ))·p_pool
      w(τ) = w₀ + (1 − w₀)·(1 − τ/T)      mit w₀ = 0,5, und w = 1 für τ < 15 s
      R_A, R_B aus p_target und dem neuen L berechnet

  Handelsfluss verschiebt den Preis zwischen den Ticks; die Verschiebung klingt zum Ende hin Richtung Modell ab, sodass eine veraltete Flow-Bewegung nie bis zur Schlusssirene überlebt.
- Kauf von A mit c Collateral (nach Gebühr): R_B += c; A_out = R_A + c − L²/R_B; R_A = L²/R_B.
- Verkauf von s Anteilen A: (R_A + s − c)(R_B − c) = L² nach c lösen (eine Integer-Wurzel). Das ist der Early Exit.
- Gebühr = 1 % Basis (Plattform, House-Vault) + Rampe 3 %·(1 − τ/T)² (bleibt im Pool). Steigt zum Ende und bezahlt die 2-s-Oracle-Latenz.
- Trades referenzieren die aktuelle `tick_id` und werden gegen die Reserven dieses Ticks bepreist; ist inzwischen ein neuer Tick gelandet, wird der Trade abgelehnt (Client wiederholt). Das ist die Betfair-artige In-Play-Verzögerung, umgesetzt als „kein Handel auf veraltetem Preis“.

### 3.3 Risikokontrollen (On-Chain-State)
- Exposure-Deckel fürs Haus: liability_X = shares_out_X − collateral_in; wenn max liability > E_max (0,4·L), werden nur noch liability-reduzierende Trades angenommen.
- Deckel pro Trade 10 % von L. Pause nur bei τ < 8 s.
- Nutzer dürfen dem Creator giften, auf den sie gewettet haben; der Modell-Anker begrenzt das von selbst (der Score bewegt den Preis gegen weitere Käufe) und E_max deckelt das Haus.

### 3.4 Startparameter
T = 301, L₀ = 3–5 × erwartetes Volumen pro Battle, w₀ = 0,5, E_max = 0,4·L₀, Gebühr wie oben, σ₀ = 2,5, f(τ) = 0,12 + 0,10·τ/T, Rate-Untergrenze 0,5 (Fit 05.09.2026). Kalibrier-Buckets 10/30/50/70/90 % je Restzeit liegen innerhalb ±6 Punkte; 8.000 vs 4.000 bei 60 s ⇒ 86 % (der Sockel, nicht 90 %, weil die Daten es so zeigen).

### 3.5 Creator-Rating
`creators.rating` Elo, Start 1500. p₀ = 1 / (1 + 10^((R_B − R_A)/400)). Nach jedem aufgelösten 1v1: K = 24 × ln(1 + |l| / total) als Margen-Multiplikator. Voids aktualisieren nicht. Phase 2 ergänzt eine zweite Dimension (Neigung zu Schluss-Schüben), die σ_eff pro Creator speist.

### 3.6 Phase 2 ist fest eingeplant: der Mechanik-Upgrade-Pfad
Phase 1 baut die einfache Kurve im richtigen Rahmen. Phase 2 ist kein „vielleicht“, sondern der geplante zweite Schritt, sobald Phase 1 die Daten liefert, die Phase 2 braucht (kalibriertes σ, echtes Volumen, beobachtete Ausnutzung des Hauses).

**Phase 2 enthält**
1. **pm-AMM-Kurve** statt CPMM, zentriert auf p_model, mit derselben L(τ)-Schrumpfung. Φ/φ als 256-Einträge-Lookup-Tabellen mit linearer Interpolation (~1–2k CU). Vorteil: das Haus verliert über das Battle gleichmäßig statt am Ende stark (Paradigm 2024, Moallemi et al. 2026).
2. **p_model on-chain** aus Roh-Scores berechnet, damit niemand der Keeper-Mathe vertrauen muss.
3. **Signierte Oracle-Payloads** (Ed25519-Introspection) und ein **zweiter Keeper** für die Auflösung mit Dispute-Fenster.
4. **Volatilitätsgebühren** (Spread weitet sich, wenn sich der Score schnell bewegt) und **σ₀ pro Creator** aus dessen Historie.
5. **SPL-Outcome-Tokens und optionales Orderbuch-Overlay**, sobald der natürliche Flow den Pool übersteigt; der AMM bleibt der Backstop.

**Damit Phase 2 ein Upgrade ohne Migration ist, gilt schon in Phase 1**
- `Market` trägt `curve_type` (Enum: `Cpmm` jetzt, `PmAmm` später), `l0` statt festem L, und Reservefelder für den Kurvenwechsel. Ein Upgrade setzt `curve_type` um; bestehende Märkte laufen mit ihrer Kurve aus.
- `post_tick` nimmt einen `TickPayload`-Struct (`score_a, score_b, tau, p_model, tick_id`), nicht lose Argumente. Die Signaturprüfung von Phase 2 hängt sich an den Struct, ohne Layout oder Aufrufer zu ändern.
- Positionen sind PDAs, keine Tokens. SPL-Outcome-Tokens kommen als Wrapper obendrauf, der bestehende Positionen 1:1 abbildet.
- Das Fair-Value-Modell lebt in `packages/domain/pricing` als reine Funktion mit Tests. On-Chain-Berechnung in Phase 2 ist eine Portierung derselben Funktion, keine Neuentwicklung.
- Gebührenparameter (`fee_base`, `fee_ramp`) liegen in `Config`, nicht im Code. Volatilitätsgebühren ergänzen ein Feld, kein Programm-Redesign.

**Warum nicht die Alternativen**
LMSR braucht exp/ln pro Trade und verliert seine Verlustschranke, sobald wir q neu zentrieren. Orderbücher (Polymarket/Monaco) sind bei unseren Volumina leer. Reines Parimutuel kann keinen Early Exit bepreisen. Das pm-AMM sofort zu bauen hieße, die komplizierteste Variante blind zu bauen und mit echten Daten umzubauen; genau das vermeiden wir.

## 4. Architektur und Repo-Layout

**Prinzip.** Wenige Prozesse, harte Grenzen zwischen Modulen. Zwei Deployables im MVP: `engine` (Oracle + Market Engine + Keeper + WebSocket) und `web`. `engine` erst aufteilen, wenn ein gemessener Grund auftaucht (z. B. Oracle-CPU vs. WS-Fan-out). Struktur und Tooling folgen Solana-Stock-Comparison (npm Workspaces, `tsconfig.base.json`, Dockerfile pro Service, `railway.*.json`, `.env.local` ohne dotenv).

```
apps/
  engine/                 Node 24, ein Prozess, Railway (Dockerfile.engine)
    src/
      oracle/             scanner, qualifier, tracker, resolver  (zieht aus ./src um)
      market/             Market-Lebenszyklus: open/suspend/resolve/void, Elo-Update, Claim-Crank
      keeper/             baut + sendet Solana-Transaktionen (post_tick, resolve, void, open, faucet)
      realtime/           WebSocket-Server: Battle- + Market-State-Fan-out
      adapters/           tiktok.ts, euler.ts, browser.ts, solana.ts, db.ts  (eine Datei pro externem System)
      main.ts
  web/                    Next.js 16, Railway (Dockerfile.web), Port 3200
    app/                  Routen: / (Feed), /b/[battleId] (Battle), /me (Portfolio), /leaderboard, api/faucet, api/tx/*
    features/             feed/, battle/, trade/, portfolio/, account/ (Privy, aus Stock-Comparison)
    components/chart/     vendored Liveline
    lib/                  privy-service + privy-root (lazy Root), auth (jose/JWKS), session-key, ws-client, arcjet
packages/
  domain/                 reines TS, null Dependencies, voll getestet: Typen, Pricing (p_model, CPMM-Mathe), Elo, Void-Regeln, ID-Helfer, IDL-Kopie + Program-Wrapper
  db/                     Drizzle-Schema + Migrationen (Postgres auf Railway), Pool-Singleton
programs/
  battle/                 Anchor-Programm (Rust); Tests in tests/battle/ auf LiteSVM
```

**Schichtung innerhalb von `engine`** (statt model → service → controller → middleware → route):

    domain (packages/domain, rein)  ←  services (oracle, market, keeper)  ←  adapters (I/O)  ←  transport (realtime)

- `domain` importiert nie I/O. Alles mit einer Formel oder einer Regel lebt hier und hat Tests.
- `services` orchestrieren: nehmen typisierte Records an, rufen Domain-Funktionen, geben typisierte Records an Adapter.
- `adapters` sind die einzigen Dateien, die URLs, RPC-Endpunkte, SQL kennen. Ein Modul pro externem System.
- `transport` ist dünn: State serialisieren, per WS pushen. Keine Logik.
- Keine Controller-/Middleware-Schichten: im MVP gibt es keine REST-API. `web` liest per WS + wenige Next.js-Route-Handler auf Basis von `packages/db`.

**Datenfluss.** TikTok → oracle → `BattleTick` → market service → keeper (`post_tick`) und realtime (push) → web. Trades: web → mit Session-Key signierte Tx → Solana → Helius-Webhook → `packages/db` (Positionen, Trades) → realtime. Resolution: oracle → market → keeper (`resolve`) → Webhook → db → Nutzer `claim`.

## 5. Chain (packages/program)

**LP-Vault (ein globaler, nicht einer pro Markt) — mit Einzahlern und Gebührenbeteiligung, schon im MVP**
Das Geld, das Nutzer für Anteile zahlen, muss irgendwo liegen, das das Programm kontrolliert. Das ist der Vault: eine PDA als Token-Authority mit vier SPL-Token-Konten, exakt das Muster aus Solana-Stock-Comparison (`LpVault`-PDA + signierter Transfer-CPI). Die Gegenpartei aller Märkte ist der LP-Pool: wer einzahlt, stellt die Haus-Liquidität und bekommt dafür den LP-Anteil der Gebühren und das Netto-Ergebnis des Hauses.
- `liquidity_vault`: LP-Kapital = Bankroll, aus dem Nettogewinne der Nutzer bezahlt werden. Wir zahlen als erste LP ein (Devnet: tUSDC), jeder andere kann ebenfalls.
- `collateral_vault`: alle Einsätze aller Nutzer über alle Märkte.
- `fee_vault`: LP-Anteil der Gebühren, per Akkumulator auf die LP-Anteile verteilt.
- `treasury` (ATA der Config-PDA, nie eine Nutzer-Wallet, siehe Gotcha in Stock-Comparison): Protokoll-Anteil der Gebühren.
Accounts und Instructions 1:1 aus Stock-Comparison übernommen: `LpVault {owned_liquidity_usd, total_locked_usd, total_shares, fee_pool_usd, acc_fee_per_share (Skala 1e12), lock_seconds, max_utilization_*_bps, min_deposit_usd, _padding}`, `LpPosition {shares, principal_usd, fee_checkpoint, fees_claimed_usd, unlock_ts}`, `init_lp_vault`, `deposit_lp(amount, min_shares_out)`, `withdraw_lp(shares, min_amount_out)`, `claim_lp_fees()`. Gebührensplit in `Config`: `protocol_fee_share_bps` (Treasury), Rest an LPs; `book_fee` und `pending_lp_fees` wie dort. Anteile = `amount · total_shares / nav`, NAV = `owned_liquidity − open_exposure_usd` (Summe der tatsächlichen Exposure aller offenen Märkte, vom Programm bei jedem Trade fortgeschrieben und beim Settle abgezogen; `total_locked` ist nur der Deckel Σ E_max für die Öffnungsregel). Erster Deposit min. 100 tUSDC, Withdraw-Gebühr 10 bps bleibt im Vault, Withdraw nur bis `owned − total_locked` und unter `max_utilization_withdraw_bps`.
`total_locked_usd` bedeutet bei uns: Summe der E_max aller offenen Märkte. Ein Markt darf nur öffnen, wenn `total_locked + E_max ≤ owned · max_utilization_open_bps`.
Ablauf pro Markt: Kauf = tUSDC vom Nutzer in `collateral_vault`. Verkauf = zurück an den Nutzer. Nach der Auflösung zahlt `claim` 1 tUSDC pro Gewinner-Anteil aus `collateral_vault`; fehlt Geld (Nutzer haben netto gewonnen), zieht das Programm die Differenz aus `liquidity_vault`; ist Geld übrig (Nutzer haben netto verloren), wandert der Überschuss in `liquidity_vault`. Beim `resolve`/`void` wird der Markt aus `total_locked` ausgebucht und das Netto-Ergebnis auf `owned_liquidity_usd` gebucht. Die Buchhaltung pro Markt (`collateral_in`, `shares_out`, Liability) steht im `Market`-Account.
UI: eine Vault-Seite (`/vault`) mit Deposit/Withdraw/Claim, NAV, eigenem Anteil, 7-Tage-APR aus Snapshots, wie `vault-panel.tsx` in Stock-Comparison; Snapshots schreibt die Engine alle 5 Minuten.

**Accounts**
- `Config`: Admin, Keeper-Pubkey, Vault-PDA, Collateral-Mint, Gebührenparameter (`fee_base`, `fee_ramp`), E_max-Verhältnis, `default_curve_type`, `_padding` für spätere Felder (Upgrade-Regel wie in Stock-Comparison: neue Felder verbrauchen Padding, `LEN` bleibt gleich).
- `Market` (PDA nach battle_id): Creator A/B, Status {Open, Suspended, Resolved, Void}, `curve_type`, `l0`, L (aktuell, aus L(τ)), R_A, R_B, p_model, tick_id, τ, Start/Ende ms, shares_out_A/B, collateral_in, winner, Reservefelder für Phase 2.
- `Position` (PDA nach Market + User): shares_A, shares_B, cost_basis; wird beim Claim geschlossen, um Rent zurückzuholen.
- `Session` (PDA nach User + Session-Pubkey): Ablauf, Programm-Allowlist, Ausgabendeckel. Der Nutzer signiert einmal mit der Haupt-Wallet; der Browser signiert Trades mit dem Session-Key.

**Instructions**: `init_config`, `init_lp_vault`, `deposit_lp`, `withdraw_lp`, `claim_lp_fees`, `open_market`, `post_tick(TickPayload)`, `suspend`/`resume`, `buy`, `sell`, `resolve`, `void`, `claim`, `create_session`, `revoke_session`, `update_config`. Jede Instruction boxt ihre Accounts (`Box<Account<…>>`), Stack-Gotcha aus Stock-Comparison. `TickPayload = {score_a, score_b, tau, p_model, tick_id}`; Phase 2 hängt die Signaturprüfung an diesen Struct.

**Mathe**: u128, eine Integer-Wurzel pro buy/sell/tick, plus L(τ) = L₀·√(τ/T) pro Tick. Ziel < 30k CU pro Instruction. Kurvenlogik hinter `curve_type` gekapselt, damit Phase 2 die pm-AMM-Kurve daneben stellt statt den CPMM zu ersetzen.

**Keeper**: ein Hot-Key in der `engine`-Env, mit SOL gefundet. Phase 3: Ed25519-signierte Payloads mit einem zweiten Keeper für die Resolution.

**Auszahlung**: Alles Collateral liegt im Vault-PDA des Markts (ein Pool, keine Direktüberweisungen zwischen Nutzern). Jeder Gewinner-Anteil ist nach der Auflösung genau 1 Einheit wert; die Gegenpartei ist der Haus-Pool. Auszahlung per `claim` pro Nutzer (eine Transaktion pro Nutzer, damit gibt es kein Limit an Empfängern pro Transaktion). Zusätzlich crankt der Keeper nach der Auflösung Claims in Batches von 10–20 pro Transaktion, damit Nutzer nicht klicken müssen; das manuelle `claim` bleibt immer möglich. Void = Refund zum Einstandspreis über denselben Weg.

**Netzwerkgebühren**: Nutzer zahlen ihre Solana-Fees selbst (~0,001 $ pro Trade). Kein Fee-Sponsoring, damit später nichts umgebaut werden muss. Dafür gibt der Faucet-Button neben tUSDC auch Devnet-SOL aus (§ Spieltoken). Der Session-Keypair im Browser ist Fee-Payer der Trade-Transaktionen und bekommt dafür beim Erstellen der Session einen kleinen SOL-Betrag (z. B. 0,01 SOL) von der Haupt-Wallet; das Collateral kommt weiterhin aus der Haupt-Wallet, autorisiert über die Session-PDA.

**Handelsgebühr**: 1 % Basis auf jeden Trade an den House-Vault (Plattformumsatz) plus eine Endphasen-Rampe (0 % → 3 % in den letzten 60 s), die im Pool bleibt und die Oracle-Latenz absichert. Beide Werte in `Config`.

**Tests**: LiteSVM unter vitest für jede Instruction (Muster aus Stock-Comparison `tests/perp/`), inkl. E_max, Ablehnung veralteter Ticks, Void-Refunds, Vault-Abrechnung bei Netto-Gewinn und Netto-Verlust; Devnet für den Wallet-Provider-Test. Kein lokaler Validator.

**Toolchain**: Anchor 1.1.x mit `@anchor-lang/core` als Client (mit dem dokumentierten Dual-Build-Workaround aus Stock-Comparison), `@solana/web3.js` v1 für Transaktionen, `@solana/kit` nur für Privys RPC-Objekte. Kein Codama im MVP: IDL wird wie in Stock-Comparison per Script nach `packages/domain` kopiert.

**Spieltoken und Faucet**: eigener Devnet-SPL-Mint `tUSDC` (6 Dezimalen wie USDC), Mint-Authority bei uns, unbegrenzt prägbar. Ein Faucet-Button in der App: pro Klick 1.000 tUSDC + 0,25 Devnet-SOL, maximal 3 Klicks pro 6 Stunden pro Nutzer (also 3.000 tUSDC + 0,75 SOL). Die Route ist an den Privy-Login gebunden und über Arcjet rate-limitiert. Das Devnet-SOL kommt aus einer eigenen Reserve-Wallet, die wir über den Devnet-Airdrop laufend auffüllen (Airdrop-Limits gelten pro Aufruf, deshalb reserviert der Keeper regelmäßig nach). Gleiches Programm, gleicher Client; Mainnet-USDC ändert später nur `Config.collateral_mint`.

## 6. Web-App

- Next.js 16 App Router, React 19, TypeScript strict, Tailwind nur als Token-Schicht (keine Default-Palette), Zustand für Live-State, TanStack Query für DB-Reads, WebSocket-Client mit Reconnect.
- Login: Privy v3 (`@privy-io/react-auth`, Solana-only, `loginMethods: email/google/wallet`, Embedded Wallet `createOnLogin: users-without-wallets`, externe Connectors mit `shouldAutoConnect: false`). Übernommen aus Stock-Comparison: `privy-providers.tsx`, der lazy gemountete Privy-Root (`privy-service.ts` + `privy-root.tsx`, hält ~660 kB aus dem Hauptbundle), `lib/auth.ts` (Verifikation des `privy-id-token` per jose/JWKS, kein Privy-Server-SDK), `features/account/wallets.ts`, `lib/tx.ts` und die Confirm-by-Polling-Helfer. Env: `NEXT_PUBLIC_PRIVY_APP_ID`, `NEXT_PUBLIC_PRIVY_CLIENT_ID`, `PRIVY_APP_SECRET`. Allowed Origins in Privy: `http://localhost:3200` und später die Railway-Domain.
- Zwei Signierwege: (1) **Privy-Signatur** für seltene Transaktionen: Session erstellen, Claim (falls nicht gecrankt), Faucet-Empfang braucht keine. Ablauf wie in Stock-Comparison: Server baut, Client signiert per Privy, Server sendet und bestätigt. (2) **Session-Key** für Trades: der Browser hält einen Session-Keypair, signiert `buy`/`sell` lokal in 0 ms und sendet direkt an den RPC; kein Popup, keine Server-Runde. Optimistischer Fill beim Senden, Abgleich bei `confirmed`.
- Arcjet (`@arcjet/next`, Env `ARCJET_KEY`, `ARCJET_ENV`) als Middleware/Proxy: `shield` überall, `tokenBucket`-Rate-Limit nur auf der Faucet-Route (pro Privy-User-ID). `detectBot` wird konfiguriert, aber nirgends aktiviert: Bots dürfen handeln.
- Web-App läuft lokal auf Port 3200, Engine auf 3210 (nur WebSocket und History-Route, keine eigene Oberfläche; die alte Recorder-UI wurde am 05.09.2026 entfernt).
- Seiten: Feed (`/`, alle getrackten Battles mit Streams), Battle (`/b/[battleId]`), Portfolio (`/me`: offene Positionen, Historie aller Käufe/Verkäufe, realisierter und unrealisierter Gewinn/Verlust pro Battle und gesamt), Leaderboard. Keine Marketing-Seiten im MVP.
- Trade-Flow: der Client baut die Transaktion mit `tick_id` und `max_price` (Slippage-Toleranz). Ändert sich der Preis, bevor die Transaktion landet, lehnt das Programm ab und die UI zeigt den neuen Preis zur Bestätigung. Nichts wird zu einem veralteten Preis ausgeführt. Mit Session-Key gibt es kein Popup: einmal „Trading für 24 h erlauben“ signieren, danach signiert der Browser lokal.
- Realtime: Engine pusht `{battle, market, prices}` bei jedem Tick; der Client interpoliert zwischen Ticks.
- Streams: FLV-Pull-URL aus `room/info` via mpegts.js, standardmäßig stumm, beide Seiten. Ein „Auf TikTok ansehen“-Link ist immer da, damit der Player ohne Redesign entfernt werden kann.

**Liveline**: `src/` (MIT) nach `apps/web/src/components/chart/liveline/` vendoren. Ergänzen: `markers` (Battle-Ende, eigene Trades), feste `yDomain` (0–100 für Wahrscheinlichkeit), ein Idle-Check, der den rAF-Loop stoppt, wenn sich nichts ändert, `timeAxis={false}` für Sparklines. Detail-Chart = zwei `Liveline`-Instanzen: Wahrscheinlichkeit (eine Serie, `referenceLine 50 %`) und Scores (zwei Serien A/B). Feed-Zeilen nutzen Sparklines nur im Sichtbereich (IntersectionObserver).

## 7. Design-Brief

**Bann-Liste (jedes davon liest sich als generiert):** ungetuntes Inter/Space Grotesk/Instrument Serif, kursives Serif-Wort in einer Sans-Headline, Lila-zu-Cyan-Verläufe, Glassmorphism, Bento-Grids, farbige Glows und Schatten, einheitlicher 16-px-Radius auf allem, zentrierter Hero + drei Feature-Cards, nummerierte „01 02 03“-Schritte, Eyebrow-Labels mit Punkten, Emojis als Icons, Fade-in beim Scrollen, Hover-Bounce, Grün/Rot für irgendetwas außer P&L, vage Texte, Stock-Bilder.

**Regeln**
1. Die Wahrscheinlichkeitszahl ist der Held. Eine große Tabellenziffer pro Seite; der Chart erklärt sie, der Score begründet sie.
2. Zwei Seiten, zwei gleichwertige Farbtöne (Koralle vs. Cyan, gleiche Leuchtdichte). Grün/Rot gibt es nur für P&L.
3. Ein Aktions-Akzent (Säuregelb #D6FF3F) für Trade-Button, aktiven Tab und Badges. Live-Indikator ist ein scharlachroter Punkt. Sonst nichts Gesättigtes.
4. Warmes Fast-Schwarz (#0A0A09) mit Hairlines (#221F1C), keine Radien und keine Schatten, Kanten werden per Clip-Path abgeschrägt. Hierarchie über Leuchtdichte.
5. Schrift: Archivo (variable Breite, Headlines bei wdth 62 / wght 900 in Versalien) + Martian Mono für Zahlen und Labels (9 px, .14em Laufweite). `tabular-nums slashed-zero` überall, wo Zahlen stehen.
6. Zahlen ticken, Layout bewegt sich nie. Ziffern-Container mit fester Breite, rollende Ziffern 200–300 ms, null Reflow.
7. Ein Lerp für den ganzen Bildschirm: Chart-Spitze, Preis-Pill, Score-Balken, Momentum-Streifen teilen sich ein Easing.
8. Chart = Liveline: 2-px-Monotone-Spline, weiche Fläche, Tip-Pill, gestrichelte 50-%-Mittellinie, 5:00-Fenster, Countdown am rechten Rand. Keine Candles, kein Volumen.
9. Momentum als vorzeichenbehaftete Fläche (Sofascore-Stil), die zeigt, wer gerade drückt.
10. Flash, halten, abklingen: bei einem Score-Sprung blitzt die Zahl der Seite in ihrem Farbton und hält ~1 s.
11. Der Countdown ist das einzige Element, das mit der Zeit die Farbe ändert: neutral → Amber bei 60 s → Rot bei 10 s.
12. Trade in zwei Taps: zwei Preis-Buttons, Vorgabebeträge, Auszahlung angezeigt, bestätigen. Ticket rechts angedockt am Desktop, Bottom-Sheet auf Mobile.
13. Feed-Zeilen lesen sich in unter einer Sekunde: Avatare, Scores, Split-Balken, beide Preise, Restzeit, Volumen. Dicht, ausgerichtet, keine Cards.
14. Mobile-first (Nutzer kommen von TikTok am Handy): unter 1040 px gestapelt, Ticket unter dem Inhalt, Bottom-Bar mit denselben sechs Einträgen. Ein Theme, bewusst dunkel (kein Light-Theme).

Design-Tokens werden einmal in `apps/web/app/tokens.css` definiert und nirgendwo sonst. Alle UI-Texte Englisch, Zahlen en-US.

## 8. Datenmodell (packages/db, Postgres)

- `creators(user_id pk, display_id, nickname, avatar, rating, battles, wins, updated_at)`
- `battles(battle_id pk, room_id, creator_a, creator_b, start_ms, end_ms, duration_s, status, winner, void_reason, final_score_a, final_score_b, snapshot_hash)`
- `ticks(battle_id, t, score_a, score_b, tau, p_model, source)` — 7 Tage aufbewahrt (14.09.2026, vorher 30). Leser nach dem Battle:
  nur die Kalibrierung (braucht Battles, nicht Tage; 7 Tage ≈ 40k Battles) und die Gewinn-Karte, die ihre Kurve seit 14.09.2026 als
  `markets.series` (60 Punkte {t, p}) beim Abschluss mitbekommt
- `markets(battle_id pk, pubkey, status, l, p_open, p_last, volume, fees, resolved_tx)`
- `vault_snapshots(t, owned_liquidity, total_shares, nav_per_share, fee_pool, total_locked)` — alle 5 min, Basis für die APR-Anzeige
- `faucet_grants(user_id, t, tusdc, sol)` — für das 3-pro-6-h-Limit
- `trades(sig pk, market, user, side, kind buy|sell, shares, collateral, price, tick_id, t)`
- `positions(market, user, shares_a, shares_b, cost_basis, claimed)` — Spiegel der Chain für schnelle Reads
- `sessions(user, session_pubkey, expires_at)`
- `events(t, type, battle_id, payload)` — der Oracle-Audit-Trail (was heute `data/events.jsonl` ist)

Die Chain ist die Quelle der Wahrheit für Guthaben; Postgres ist ein Read-Model, gespeist durch Helius-Webhooks.

## 9. Spielgeld zuerst und das rechtliche Gate

- Phase 1–3 laufen auf Devnet mit dem `BATTLE`-Spieltoken. Kein Kauf, keine Auszahlung, Belohnungen rein kosmetisch. Nach §3 GlüStV 2021 gibt es kein „Entgelt“, also kein Glücksspiel.
- Alters-Selbstauskunft und IP-Geo-Gate ab Tag eins (billig, und Pflicht, sobald ein Wert im Spiel ist).
- Vor Mainnet-USDC: Rechtsgutachten zur Einordnung GlüStV/MiCA, TikTok-Bedingungen (automatisierte Extraktion), Rechte am Stream-Rebroadcast, KYC-Anbieter, Geo-Block-Liste. Das ist ein Gate, keine Aufgabe.

## 10. Roadmap

**Stand 04.09.2026 (Phase 1 umgesetzt):** Monorepo, `packages/domain` (56 Tests), Programm `battle` auf Devnet
(`GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB`, 13 Rust- + 18 LiteSVM-Tests mit Solvenz-Invarianten, Smoke +
Session-Smoke auf Devnet grün), LP-Vault mit 20.000 tUSDC, Engine mit SolanaKeeper (Oracle → Märkte → Ticks →
Resolve → Claim-Crank, Neon-DB, WebSocket), Web-App mit Privy, Session-Keys, Faucet, Feed/Battle/Portfolio/Vault/
Leaderboard, Liveline-Charts. Kalibrierung 05.09.2026: σ0 = 2,5 plus Comeback-Sockel 12 % + 10 %·τ/T auf 3.546 Battles,
Buckets je Restzeit innerhalb ±4 Punkte, Holdout-Log-Loss 0,5027 (§3.1). RPC: zwei Helius-Devnet-Keys
(`SOLANA_DEVNET_RPC_URL`, `_2`), der Keeper rotiert Sends über beide, Deckel 20 gleichzeitige On-Chain-Märkte
(`KEEPER_MAX_OPEN`); gemessen 04.09.2026: 24 Märkte in 3 min geöffnet, 131 Ticks gelandet, 10 harte 429-Fehler.
Für mehr Märkte: bezahlter Helius-Plan.

| Phase | Ergebnis | Prüfung |
|---|---|---|
| 1a Fundament (jetzt) | Monorepo, `packages/domain` mit Pricing + Elo + Void-Regeln und Tests, `apps/engine` = umgezogener Recorder + typisierte Records, Postgres-Schema | `pnpm test` grün; Engine läuft 1 h, schreibt Battles/Ticks nach Postgres |
| 1b Kalibrierung | σ₀ und Comeback-Sockel auf aufgezeichneten Battles fitten; Kalibrierbericht | erledigt 04.09.2026: 2.157 Battles, Buckets innerhalb ±6 Punkte |
| 1c Programm | Anchor-Programm mit allen Instructions aus §5 inkl. LP-Vault, LiteSVM-Tests mit handgerechneten Erwartungswerten und Solvenz-Invarianten nach jedem Schritt, Devnet-Deploy nach `DEPLOY.md`, Bootstrap-Script (Config, LP-Vault, tUSDC-Mint) | Kompletter Lebenszyklus auf Devnet, vom Keeper getrieben, für 20 echte Battles; Vault-Invarianten halten |
| 1d Web-MVP | Feed, Battle-Seite, Trade-Ticket, Portfolio, Vault-Seite (Deposit/Withdraw/Claim, APR), Privy-Login + Session-Key, Faucet-Button (tUSDC + SOL), Arcjet, Liveline-Charts | Mindestens 10 Leute handeln einen Abend lang Spieltoken auf Live-Battles ohne manuellen Eingriff |
| **2 Mechanik-Upgrade (fest eingeplant, §3.6)** | pm-AMM-Kurve hinter `curve_type`, p_model on-chain, signierte Ticks + zweiter Keeper, Volatilitätsgebühren, σ pro Creator. Läuft, sobald Phase 1 zwei bis vier Wochen Daten geliefert hat; parallel zu Phase 3 möglich. | Kein Migrationsschritt nötig; geringerer Hausverlust pro Battle als Phase 1 bei gleichem Volumen |
| 3 Engagement | Leaderboard, Creator-Seiten mit Elo-Verlauf, Battle-Historie, Streaks, Benachrichtigungen bei engen Battles | Retention-Daten |
| 4 Geld | Rechtliches Gate bestanden → Mainnet-USDC, KYC, Geo-Gate, Gebührenabhebung. Setzt Phase 2 voraus. | Audit erledigt, erstes echtes Settlement |
| 5 Expansion | Overtake-/Margin-Micro-Markets, Twitch-Adapter | Oracle-Interface unverändert |

## 11. Offene Punkte, die du noch nicht genannt hast

1. **Haus-Liquidität kommt aus dem LP-Vault (MVP).** Der Pool handelt gegen die Nutzer; gewinnen die Nutzer mehr, als sie eingezahlt haben, zahlt der `liquidity_vault`. Wir sind der erste Einzahler, jeder andere kann LP werden und bekommt Gebühren plus Hausergebnis anteilig. Offen: Startkapital, `max_utilization_open_bps` und damit die maximale Zahl gleichzeitiger Märkte.
2. **Umsatz.** Trade-Gebühr an den House-Vault ist der einzige Umsatz in diesem Plan. Ob zusätzlich eine Resolution-Gebühr oder ein Spread gewünscht ist, ist eine Business-Entscheidung.
3. **Void-UX.** ~5 % der Markets werden void (offline, nicht-1v1 spät erkannt). Refund zum Einstandspreis ist automatisch, aber Nutzer müssen es klar sehen.
4. **Keeper-Sicherheit.** Ein Hot-Key postet Ticks und Ergebnisse. Braucht vor Echtgeld einen hardwaregesicherten oder bei Turnkey gehaltenen Key und einen zweiten Keeper für die Resolution.
5. **Stream-Rechte.** Creator-Video weiterzusenden ist eine eigene Rechtsfrage, getrennt vom Datenlesen. Der Player ist so gebaut, dass er durch einen Link ersetzt werden kann.
6. **Creator-Einwilligung und Profile.** Handles und Avatare sind personenbezogene Daten (DSGVO). Creator-Seiten brauchen einen Takedown-Weg.
7. **Sybil auf dem Leaderboard.** Nicht „keine Bots handeln“, Bot-Trading ist willkommen und bekommt später eine öffentliche API (Bots sind Liquidität). Das Problem ist nur der Spieltoken-Faucet: 1.000 Fake-Accounts farmen Token und dominieren das Leaderboard. Lösung: Faucet nur pro verifiziertem Social-Login, Arcjet-Rate-Limit auf der Faucet-Route.
8. **Monitoring.** Oracle-Gesundheit (Tracker-Anzahl, Fehlerraten, Ergebnis-Erfassungsquote) braucht einen Alert, nicht nur eine UI. Recorder-Metriken wiederverwenden.
9. **Battle-Varianten.** Team-Battles und 1-gegen-N sind ~23 % dessen, was wir sehen. Jetzt ausgeschlossen; später ein eigener Market-Typ.
10. **Zeitzone der Nachfrage.** Battles haben je Region Spitzenzeiten; die Regionsliste des Scanners sollte dem Traffic folgen, nicht fix sein.
11. **Discovery-Hosting (entschieden 06.09.2026).** TikTok beantwortet den Feed nur von Wohnanschluss-IPs. Betrieb: Webshare Static
    Residential (~8 $/Monat) als Proxy nur für `feed()`, gemessen 8/8 Regionen aus Railway. Reserve: Feed-Relay auf einem Gerät zu
    Hause hinter einem Cloudflare-Tunnel (`npm run relay:up`). Offen bleibt die Domain fürs Web (IONOS `ttbattle.de`, 1 € im ersten Jahr).

## 12. Nächste Schritte (Stand 06.09.2026, mit Armin besprochen)

Basis läuft: Programm (Slot 494014351), Engine und Web auf Railway, Discovery über Residential-Proxy, 28 Märkte, Settled-Block.
Reihenfolge und Entscheidungen:

1. **Ops-Bot (Telegram, nur Armin).** Token auf der Railway-Engine (`TELEGRAM_BOT_TOKEN`), Chat-ID nach `/start` als
   `TELEGRAM_CHAT_ID`. Long-Polling aus der Engine, kein Webhook. Befehle `/health`, `/markets`, `/keeper`. Alerts mit Schwelle
   und Entwarnung: `roomsSeen` 3 Scans in Folge 0, > 20 × 429 in 5 min, kein Tick 2 min bei offenen Märkten, Proxy 403 oder
   Kontingent, Engine-Neustart. Nutzer sehen davon nichts; der spätere Nutzer-Bot (Punkt 6) ist ein zweiter Bot mit demselben
   Sende-Modul.
2. **Creator-Datenbank.** Schlüssel ist die TikTok-User-ID (int64, stabil bei Handle-Wechsel), wie schon in `creators`.
   Profil aus `api-live/user/room` (Handle, Name, Avatar in drei Größen, Follower, Bio, verifiziert, live-Status, Room-ID;
   unsigniert, funktioniert aus Railway ohne Proxy, 9 KB), höchstens einmal am Tag erneuert; neue Spalten `sec_uid`,
   `avatar_large`, `followers`, `bio`, `profile_seen_ms`. Bilanz aus unseren Battles: Siege, Niederlagen, Quote, Elo und Rang,
   Ø-Score, Ø-Zuschauer, Serie, letzte 20 Battles mit Gegner und Ergebnis. Seite `/c/<handle>` inkl. eigenem P&L auf den
   Creator und „läuft gerade“. Suchfeld in der Navigationsleiste (freier Platz rechts neben Account): Teilstring über
   `creators`, exakter unbekannter Handle wird bei TikTok nachgeschlagen und angelegt. Freitext über ganz TikTok gibt es
   unsigniert nicht (getestet, auch TikTool-signiert leer); falls je gewünscht: Apify TikTok Scraper, ~2 Cent je Suche mit
   10 Profilen, Treffer werden in `creators` gecacht, pro Nutzer gedeckelt. Creator-Rangliste (Elo, Siege, Zuschauer) als
   eigene Ansicht.
3. **Portfolio:** Position mit ausstehender Auszahlung als „awaiting payout“ statt „open“; Claim-Button erst, wenn der Crank
   nach 2 Minuten nicht durch ist.
4. **Wochen-Leaderboard** mit Reset und Serien-Anzeige; **Gewinn-Karte** zum Teilen nach der Auszahlung.
5. **Favoriten (später, nach 1 bis 4).** Stern auf der Creator-Seite, Tabelle `favorites (privy_user, creator_id)`, Favoriten
   oben im Feed. Engine prüft Favoriten alle 30 s über `api-live/user/room` (kein Helius-CU, keine DB-Schreibzugriffe pro
   Poll; TikTok bietet keine Webhooks) und nimmt Rooms, die live und im Battle sind, in den Tracker auf.
6. **Telegram-Nutzer-Bot (später):** „Konto mit Telegram verbinden“ im Profil, Nachricht, wenn ein Favorit battelt.
   Ersetzt Browser-Push.
7. **Neue Märkte (später):** Spread und Über/Unter auf dasselbe Battle (Programm-Upgrade, Phase-2-Pfad §3.6), danach Kombis.
   Neue Kategorien (Bigo Live PK u. a.) werden erst besprochen, wenn die Basis mit Nutzern läuft; Kriterium: öffentliche
   Echtzeitdaten ohne Vertrag, Ergebnis in Minuten, viele Ereignisse pro Stunde, sichtbarer Live-Score.
8. **Geklärt (08.09.2026):** Battles-Zeilen mit `start_ms = 0` und `duration_s = 0` entstanden, weil der Tracker die Zeiten
   bei jedem Poll aus der Antwort neu setzte und TikTok sie gegen Ende weglässt. Zeiten sind jetzt sticky (nur überschreiben,
   wenn ein Wert kommt); `battles.duration_s` enthält die Verlängerung.

Lebenszyklus-Fix (08.09.2026, nach dem Befund „nur 10 bis 12 Märkte, 24 von 38 Room-Plätzen von Zombies bis 34 h belegt,
2 Mio TikTok-Anfragen am Tag“): Tracker beendet per Signal, Uhr (+10 s) oder Verschwinden (30 s), Ergebnisfenster 60 s
statt 45 s; Service entfernt Battles nach `closed` mit `removed` als letzter Nachricht und räumt nach 2 min Inaktivität;
Keeper zählt fremde offene Märkte mit gegen den Deckel, crankt über `finalized_ts` mit höchstens 3 Versuchen, liest
„bereits finalisiert“ von der Chain statt einen Magic-String weiterzureichen, zählt RPC je Key und Methode und wartet beim
Herunterfahren auf laufende Auflösungen. Offen danach: Deckel nach laufenden Battles statt Rooms, `MAX_TRACKED`. Die
RPC-Zähler haben gezeigt, dass Ticks 54 % aller Aufrufe sind; statt den Tick-Takt zu strecken kommt der Pull-Oracle (§13).

Entschieden: Alchemy nicht einsetzen (kein `getProgramAccounts`, 30 Mio CU/Monat reichen nur für Tage an Ticks). Arcjet bleibt
(Free-Plan); Rate-Limits sind in-app nachbaubar, `shield` wird nicht nachgebaut. Neon ist am 13.09.2026 durch Railway Postgres
ersetzt worden (Free-Plan voll, falsche Region; Ablauf in DEPLOY.md „Datenbank“). Sybil-Regeln fürs Leaderboard erst, wenn es Preise gibt. Vor Echtgeld: Keeper-Key (`SOLANA_PAYER_SECRET_KEY`,
zugleich Upgrade-Authority) trennen und in einen Signer-Dienst (Turnkey oder Privy Server Wallets), Authority offline.

## 13. Pull-Oracle: signierte Ticks statt Dauer-Sendung (beschlossen 08.09.2026)

**Befund.** Der Keeper trägt den Modellpreis heute per `post_tick` auf die Chain (Δp ≥ 1 Punkt oder alle 10 s je Markt).
Gemessen bei 21 bis 23 offenen Märkten: 2,0 RPC-Aufrufe pro Sekunde insgesamt, davon 54 % Tick-Sends, 16 % Bestätigungs-Polling,
12 % Blockhash je Settlement-Transaktion. Der Keeper wollte 2,7 Ticks pro Sekunde senden und schaffte 1,1 (Helius Free:
1 sendTransaction pro Sekunde je Key), der Chain-Preis hinkte 10 bis 20 s hinterher. Nutzer sehen den Preis aus dem WebSocket,
handeln aber gegen den alten Chain-Preis. Das skaliert linear mit Märkten mal Frequenz und ist ein Arbitrage-Loch gegen das Haus.

**Prinzip.** Der Preis hat zwei Anteile. Der Handelsanteil (Reserven R_A, R_B) liegt on-chain und ändert sich sofort mit jedem
Trade, dafür braucht es keinen Tick. Der Modellanteil (Scores, τ, p_model) kommt alle 2 s aus dem Oracle; ihn trägt künftig
nicht der Keeper alle paar Sekunden hin, sondern der Nutzer mit seiner Trade-Transaktion, signiert von der Engine. Ein Markt
ohne Trade kostet dann null RPC. Trades wirken wie heute sofort, mit Slippage-Schutz über `min_shares_out` und `min_amount_out`.

**Signierter Tick.** `SignedTick = {battle_id u64, tick_id u64, issued_ts i64 (Unix-Sekunden), tau_s u32, score_a u64,
score_b u64, p_model_bps u16}`, Borsh-serialisiert, signiert mit dem Keeper-Key (`Config.keeper_authority`). Die Engine
signiert den jeweils letzten Tick eines Markts auf Anfrage (`GET /api/markets/:battleId/tick`, Antwort `{tick, signature}`),
und nur, wenn der Markt bei ihr offen ist: kein Halt (Datenlücke, Battle vorbei, Auflösung läuft), τ ≥ 8 s, Settlement
ausstehend. Verweigert die Engine, ist kein Handel möglich. Das ist gewollt: ohne Oracle kein Preis, statt Handel zum alten Preis.

**Programm.** Neue Instructions `buy_with_tick(side, gross, min_shares_out, tick: SignedTick)` und `sell_with_tick(side, shares,
min_amount_out, tick: SignedTick)`. Die Transaktion enthält direkt davor eine Instruction des Ed25519-Programms über die
Borsh-Bytes des Ticks. Das Programm prüft über die Instructions-Sysvar (`load_instruction_at_checked`): Programm-ID ist
Ed25519, genau eine Signatur, Pubkey gleich `keeper_authority`, Nachricht byte-gleich mit dem Tick-Argument. Dann die Regeln:
- Frische: `now − issued_ts ≤ 5` und `issued_ts ≤ now + 2` (Uhrabweichung). Sonst `TickExpired`.
- Reihenfolge: `tick.tick_id ≥ market.tick_id`, sonst `StaleTick`. Ist er neuer, wird `apply_tick` wie in `post_tick`
  ausgeführt (L(τ), p_target, Reserven, Status nach τ), dann der Trade. Ist er gleich, wurde er von einem früheren Trade schon
  angewendet, es wird nur gehandelt. Zehn Käufer mit demselben Tick sehen denselben Modellpreis und bewegen die Reserven
  nacheinander, wie heute.
- `battle_id` gleich `market.battle_id`, `tau_s ≤ duration_s`, `p_model` in [1 %, 99 %], τ < 8 s ⇒ `MarketSuspended`.
- Alles Übrige (Gebühr aus τ, Trade-Deckel, E_max, Session, Vault-Buchung) bleibt unverändert und wird aus `buy`/`sell`
  geteilt, nicht kopiert.
Alte `buy`/`sell` und `post_tick` bleiben ein Upgrade lang bestehen, damit offene Märkte während des Umstiegs weiterlaufen;
sie fliegen im übernächsten Upgrade. `suspend`/`resume` bleiben als Admin-Werkzeug, der Keeper sendet sie nicht mehr.

**Engine.** Keeper sendet nur noch open, resolve, void, crank (Key 1). Tick-Lanes entfallen. Der Spiegel (`mirror.ts`) wendet
jeden Oracle-Tick lokal an, genau so, wie das Programm ihn beim nächsten Trade anwenden würde; damit ist der WebSocket-Preis
der Preis, den ein Trade jetzt bekäme. Reconcile gegen die Chain bleibt für Trades (alle 10 s, später Account-Subscription).
Neuer Endpunkt für signierte Ticks, Signatur mit `SOLANA_PAYER_SECRET_KEY` (Ed25519, derselbe Key wie `keeper_authority`).

**Web.** Die Build-Route holt den signierten Tick server-seitig von der Engine, legt Ed25519-Instruction und `*_with_tick`
in die Transaktion, der Nutzer signiert wie heute. Antwortet die Chain mit `TickExpired`, holt die Execute-Route einmal
einen frischen Tick und baut neu; liegt der neue Quote innerhalb der 2 % Toleranz, geht das still durch, sonst der bestehende
„Price moved“-Dialog. Genau ein Dialog für „Preis davongelaufen“, egal ob durch Trades oder TikTok.

**Danach, ohne Programm-Änderung:** Bestätigung per `signatureSubscribe` über den Helius-WebSocket statt Polling alle 2 s;
ein Blockhash für alle Settlement-Transaktionen 15 s geteilt; Reconcile per `accountSubscribe`. Ziel gesamt: rund 0,25 Aufrufe
pro Sekunde statt 2,0, unabhängig von der Zahl der Märkte, ein Helius-Free-Key reicht.

**Tests (Pflicht vor dem Deploy).**
- Programm, LiteSVM: gültiger Tick ⇒ Reserven und Anteile handgerechnet wie `post_tick` + `buy`; falscher Signer, fehlende
  Ed25519-Instruction, manipulierter `p_model` bei gültiger Signatur, abgelaufener Tick (Clock vorgestellt), Tick älter als der
  Markt, gleicher Tick zweimal (keine zweite Re-Zentrierung), τ < 8 s, falsche `battle_id`; zehn Käufer mit einem Tick ⇒
  steigende Preise, `min_shares_out` greift beim letzten; Sell-Pfad; Resolve/Claim danach unverändert; `post_tick` und
  `buy_with_tick` gemischt im selben Markt.
- Domain: Borsh-Bytes des Ticks byte-gleich zwischen TypeScript und Rust (Fixture), Signieren und Prüfen im Roundtrip.
- Kreuzprobe: derselbe Tick und derselbe Kauf im Spiegel und in LiteSVM ⇒ identische Anteile und Reserven. Das ist der Beweis,
  dass der angezeigte Preis der gehandelte ist.
- Engine: Endpunkt liefert den aktuellen Tick, verweigert bei Halt, Settlement, τ < 8 s, unbekanntem Markt; Keeper sendet
  keinen Tick mehr (RecordingKeeper); Service-Tests unverändert grün.
- Web: Execute-Route wiederholt bei `TickExpired` genau einmal; Slippage-Dialog unverändert (bestehende Tests).
- Devnet: `scripts/devnet-smoke.ts` um Kauf und Verkauf mit signiertem Tick erweitert; Deploy nach `DEPLOY.md`.
- Messung: `/health`-RPC-Zähler 30 min vor und nach dem Umstieg bei ähnlicher Marktzahl, Ziel ≤ 0,3 Aufrufe pro Sekunde.

**Deploy-Reihenfolge:** Programm (alte und neue Instructions), IDL-Sync, dann Engine und Web aus demselben Commit (die
Engine sendet ab da keine Ticks, die Web-App nutzt `*_with_tick`; alte `buy`/`sell` gegen den letzten Chain-Tick laufen in
den Minuten dazwischen weiter). Details in `DEPLOY.md`.

**Stand 08.09.2026:** umgesetzt und lokal grün (33 LiteSVM-Tests inkl. Kreuzprobe, 174 Vitest). Programm-Upgrade und
Railway-Deploy stehen aus. Ergänzung zur Planung: der Keeper sendet Settlement auf Key 1 und weicht bei 429 auf Key 2
und 3 aus; die interne 429-Wiederholung von web3.js ist abgeschaltet. `suspend`/`resume` sendet der Keeper nicht mehr,
ein Halt wirkt, indem die Engine keinen Tick signiert.

## 14. Creator-Beteiligung und Profil-Verifikation (besprochen 09.09.2026)

**Ziel.** Creator verdienen an den Handelsgebühren auf ihren eigenen Battles mit, ab dem ersten Tag und ohne dass sie
uns kennen. Wer sein TikTok-Profil verifiziert, holt sich das Angesammelte per Claim-Button ab. Kein OAuth (TikTok würde
es nicht erlauben), Verifikation über einen Code in der Bio, wie in web3-equity (`backend/src/routes/creators.ts`,
`handle-code`/`connect-handle`), nur mit unseren Mitteln: Bio-Abruf über `api-live/user/room` (haben wir), Postgres
statt Redis, Arcjet statt Hand-Limit.

**Entschieden (09.09.2026)**
- Gebühr 1,2 % Basis (heute 1,0 %). Split der Basis: 0,7 LPs, 0,2 Treasury, 0,3 Creator, also `creator_fee_share_bps`
  2500 und `protocol_fee_share_bps` 1667, Rest (5833) LPs.
- Zurechnung je Trade an den Creator der gehandelten Seite: Kauf oder Verkauf von A ⇒ Creator A. Kein Verteilungs-
  schlüssel beim Settlement, jeder Creator hat einen direkten Grund, seine Fans auf seine Seite zu holen. Selbsthandel
  lohnt nicht (1,2 % zahlen, 0,3 % zurück).
- Eigenes Token-Konto je Creator (PDA aus der TikTok-User-ID), befüllt beim Settlement mit zwei Transfers je Battle, nicht
  zwei je Trade. Während des Battles bleibt der Creator-Anteil im Collateral-Vault des Markts und wird im Market-Account
  je Seite mitgezählt.
- Ansammeln ohne Wallet: der `Creator`-Account ist über die TikTok-ID adressiert, `owner` bleibt leer, bis verifiziert.
- Abholen nur per Claim-Button durch den eingetragenen `owner`, auf `/account` unter dem verifizierten Profil (Entscheidung
  10.09.2026: alles Private, Geld und Identität, liegt auf `/account`; die Creator-Seite bleibt öffentlich). Keine automatische
  Auszahlung.
- Verfall 180 Tage nach der letzten Gutschrift, für alle, auch verifizierte (sonst bleibt USDC für immer stecken).
  Jedes abgerechnete Battle startet die Frist neu. Verfallenes geht an die Treasury.
- Sichtbar für alle auf `/c/<handle>`: Verifiziert-Badge, bei unverifizierten Profilen „unclaimed earnings, expire in N days“
  ohne Betrag; der Besitzer sieht dort nur einen Verweis auf `/account`. Auf `/account` je verifiziertem Profil: verfügbar,
  letzte 7 Tage, verdient gesamt, abgeholt, Verfall, Claim-Button, Teilen-Link.
- Void (entschieden 09.09.2026): Creator-Anteile werden auch bei einem Void gutgeschrieben, in voller Höhe und nach
  derselben Seitenzurechnung wie beim Resolve. Begründung: die Gebühren wurden beim Trade gezahlt und bleiben beim Void
  gezahlt (nur der Einsatz wird erstattet, siehe §1 Void-Regeln), der Handel hat stattgefunden, der Abbruch liegt nicht
  beim Creator. Ein Creator kann daraus nichts ziehen: ein provozierter Abbruch kostet ihn sein TikTok-Einkommen aus dem
  Battle, ein Vielfaches des Anteils. Folgen im Detail: `credit_creators` akzeptiert Status Resolved UND Void; der
  Refund je Position (`claim`, Kostenbasis) ist davon unberührt, weil die Creator-Anteile nie Teil von `collateral_in`
  waren; `settle_market` bucht beim Void wie bisher nur das Collateral; die Engine crankt `creditCreators` nach jedem
  Void genauso wie nach jedem Resolve, auch nach einem Void durch den Sweep verwaister Märkte (`voidStaleMarkets`) und
  nach dem Fallback „Resolve gescheitert ⇒ Void“; im Besitzer-Panel zählt ein Void-Battle als Gutschrift und startet die
  180-Tage-Frist neu. Einzige Ausnahme: ein Markt ohne einen einzigen Trade hat Anteile 0, dann schreibt der Crank 0 gut
  und legt trotzdem die Creator-Accounts an (Rent zahlt der Keeper); um Rent für nie gehandelte Märkte zu sparen, ruft der
  Keeper `credit_creators` für Märkte mit `creator_fees_a + creator_fees_b == 0` gar nicht auf und hakt sie nur in der DB ab
  (`skipped`).

- Rampe und Split (entschieden 09.09.2026): die Endphasen-Rampe sinkt von 3 % auf 2 % (`fee_ramp_bps` 300 → 200), weil das
  schnellere Polling in der Schlussphase (§2 Schritt 3) das Latenzfenster von rund 1,3 s auf rund 0,4 s verkleinert; sie
  bleibt als Puffer gegen Bots mit signiertem TikTok-Stream. Die Creator bekommen 25 % der GESAMTEN Gebühr (Basis plus
  Rampe), eine Regel für alle: ein Viertel jeder Gebühr geht an den Creator der gehandelten Seite. Im Programm ist das die
  einfachere Variante (ein Split in `pay_fee`, keine Trennung von Basis und Rampe).

### 14.1 Programm (`programs/battle`)

Accounts, Layouts aus dem Padding, `LEN` bleibt gleich:
- `Config`: `+ creator_fee_share_bps: u16` (Padding 64 → 62). `update_config` bekommt `creator_fee_share_bps: Option<u16>`;
  Summe aus Protokoll- und Creator-Anteil ≤ 10 000.
- `Market`: `+ creator_fees_a: u64, creator_fees_b: u64, creators_credited: bool` (Padding 63 → 46). Die IDs der beiden
  Creator stehen schon in `creator_a`/`creator_b`.
- NEU `Creator` (PDA `["creator", tiktok_user_id le]`): `tiktok_user_id u64, owner Pubkey (default = unverifiziert),
  accrued u64, claimed u64, last_accrual_ts i64, bump u8, vault_bump u8, _padding [u8; 30]`, LEN 104.
- NEU Token-Konto je Creator (PDA `["creator_vault", tiktok_user_id le]`, `token::authority = creator`), Muster wie die
  drei Vault-Konten in `init_lp_vault`. Transfers daraus signiert die Creator-PDA (neuer Helfer in `utils/transfer.rs`,
  Gegenstück zu `usdc_from_vault`).

Gebührenpfad (`utils/vault.rs::pay_fee`): aus der Gebühr zuerst `creator = floor(fee · creator_share)`, dann Protokoll
(floor), Rest LPs. `creator` verlässt den Collateral-Vault NICHT, sondern erhöht `market.creator_fees_{a|b}` nach der
Seite des Trades (`buy`/`sell`/`*_with_tick` übergeben die Seite). `Traded` bekommt `creator_fee: u64`.

Instructions (neu):
- `credit_creators(market)`: Keeper. `init_if_needed` für beide `Creator`-Accounts und beide Token-Konten (Rent zahlt der
  Keeper, einmalig je Creator, rund 0,002 SOL), Voraussetzung Markt finalisiert (Resolved oder Void, gleich behandelt)
  und `creators_credited == false` (mit Anteilen 0 setzt das Programm nur das Flag; der Keeper ruft es dann gar nicht erst). Zwei
  Transfers Collateral-Vault → Creator-Konten (LP-Vault-PDA signiert wie bei `claim`), `accrued += x`,
  `last_accrual_ts = now`, `creators_credited = true`. Idempotent, Events `CreatorCredited` ×2.
- `set_creator_owner(tiktok_user_id, owner)`: Keeper oder Admin, nach der Bio-Verifikation. `init_if_needed` (ein Creator
  kann sich verifizieren, bevor er je in einem Markt war). Überschreiben nur durch den Admin (Support-Fall). Event.
- `claim_creator()`: Signer == `creator.owner`, zahlt den Kontostand des Creator-Kontos an die USDC-ATA des Owners,
  `claimed += x`. Event. Ohne `owner` ⇒ `CreatorNotVerified`.
- `sweep_creator()`: Admin oder Keeper, nur wenn `now − last_accrual_ts ≥ 180 d` und Kontostand > 0: Rest an die
  Treasury. Event. Konstante `CREATOR_EXPIRY_S = 180 · 86 400`.
Settlement (`settle_market`) bleibt unverändert: `collateral_in` enthält die Creator-Anteile nicht. Solvenz-Invariante I1
wird zu `collateral_vault == Σ (collateral_in + creator_fees_a + creator_fees_b)` über nicht gutgeschriebene Märkte; neu
I9: Σ Creator-Konten == Σ (accrued − claimed − swept). CU: Trades +0, `credit_creators` ≈ 2 Transfers + 4 `init_if_needed`.

### 14.2 Engine

- `Keeper.creditCreators(battleId)` im Anschluss an `crankClaims` (Resolve und Void), dieselbe Ausweich-Logik über die
  Keys. Nachlauf alle 2 min über die DB als Warteschlange (`markets.creators_credited_ms` null und `credit_attempts` < 3):
  kein getProgramAccounts, denn alle je abgeschlossenen Märkte tragen das Flag false. Märkte von vor dem Feature bekommen in
  der Migration `creators_credited_ms = 0` (nichts zu tun). Umgesetzt 09.09.2026: `service.ts` `afterSettlement`/`creditCreators`,
  `keeper.creditCreators` liest den Markt und liefert `credited`, `already` oder `skipped`; auch der Sweep verwaister Märkte
  schreibt nach dem Void gut.
- `RecordingKeeper`-Tests: nach jedem Settlement genau ein `creditCreators`, keins bei offenem Markt.

### 14.3 Datenbank (`packages/db`, Migration 0003)

- `creators`: `+ owner_privy_user text, owner_wallet text, verified_ms bigint`. Badge und Besitzer-Panel lesen das.
- NEU `creator_claims (privy_user pk, creator_user_id, handle, code, expires_ms, attempts)`: der laufende Verifikationsversuch
  eines Nutzers (einer je Nutzer, 30 min).
- `trades`: `+ creator_fee` aus dem `Traded`-Event (Statistik „diese Woche verdient“ ohne Chain-Scan). Ingest liest zusätzlich
  `CreatorCredited`, `CreatorClaimed`, `CreatorSwept` in `events` (Historie im Besitzer-Panel). Kontostände kommen NUR von
  der Chain (`fetchCreator`), nie aus der DB (eine Quelle je Fakt, CLAUDE.md).

### 14.4 Web

- `/account`, Abschnitt „Creator profile“: Handle eingeben → Code anzeigen (`cbm-` + 8 Zeichen aus `a-z2-9` ohne l, o, 0, 1;
  passt in die 80 Zeichen der TikTok-Bio) → „Verify“ → Status. Routen `POST /api/creators/claim/code` und
  `POST /api/creators/claim/verify`, beide hinter Privy-Login und Arcjet `tokenBucket` 5 je 30 min je Privy-Nutzer
  (Muster `faucetLimiter`). Verify: `fetchTikTokProfile(handle)` (exakter Handle, liefert User-ID und Bio), Code
  case-insensitiv in der Bio, dann `upsertCreatorProfile`, `set_creator_owner` mit dem Payer (die Web-App hat ihn für den
  Faucet), `creators.owner_*` schreiben, `creator_claims` löschen. Owner-Wallet = embedded Wallet des Nutzers
  (`primaryViewerWallet`). Gehört das Profil schon einem anderen Nutzer ⇒ 409.
- `/c/<handle>`: Badge; für den Besitzer ein Panel aus `fetchCreator` (accrued, claimed, verfügbar, letzte Gutschrift,
  Verfall in N Tagen) mit „Claim earnings“ (Tx-Kind `claim_creator`, Owner signiert per Privy, `signer: 'owner'`) und
  „Share your page“ (Link kopieren). Für alle bei unverifizierten Profilen mit Guthaben: „unclaimed earnings, expire in N
  days“ ohne Betrag. `/creators` und Suche zeigen das Badge.
- Domain: `fetchCreator(userId)` in `reader.ts`, Builder `buildClaimCreator`, Ix-Builder für die vier Instructions,
  `CONFIG_PARAMS` mit `feeBaseBps 120, protocolFeeShareBps 1667, creatorFeeShareBps 2500`, Code-Generator und Bio-Prüfung
  als reine Funktionen in `domain/tiktok/verify.ts`.

### 14.5 Tests (Pflicht)

- LiteSVM: Dreiteilung der Gebühr mit Handrechnung (100 tUSDC Kauf ⇒ Gebühr 1,2; Creator 0,3, Treasury 0,2, LPs 0,7,
  Rundung floor beim Creator- und Protokollanteil, Rest LPs); Zurechnung je Seite über mehrere Trades beider Seiten;
  `credit_creators` nach Resolve und nach Void mit zwei Transfers und identischen Beträgen je Seite, zweiter Aufruf ohne
  Wirkung, Markt ohne Trades setzt nur das Flag; Void-Refund der Positionen bleibt exakt die Kostenbasis;
  `set_creator_owner` nur Keeper/Admin, Überschreiben nur Admin; `claim_creator` nur Owner, ohne Owner
  `CreatorNotVerified`, zweiter Claim zahlt 0; `sweep_creator` erst ab 180 Tagen (Uhr vorstellen), auch bei gesetztem
  Owner, davor `NotExpired`; Invarianten I1 (neu) und I9 nach jedem Schritt; bestehende Suite unverändert grün.
- Domain: Code-Format und Bio-Prüfung (Groß/Klein, Code als Teil eines Worts, fehlender Code).
- Web (Vitest): Claim-Routen mit gefälschtem Profil-Abruf: falscher Code, abgelaufener Code, Profil gehört anderem Nutzer,
  Erfolg schreibt Owner; Rate-Limit-Antwort 429.
- Engine: `creditCreators` nach Resolve, nach Void, nach dem Void-Fallback eines gescheiterten Resolves und nach dem Sweep
  verwaister Märkte im Service- bzw. Keeper-Test, Nachlauf-Regel in `rules.test.ts`.
- Devnet: `devnet-smoke.ts` um Trades beider Seiten, `credit_creators`, `set_creator_owner`, `claim_creator` erweitern.

### 14.6 Deploy-Reihenfolge und Aufwand

1. Programm-Upgrade (neue Accounts, Felder aus dem Padding; Binärgröße wächst, vorher `extend`), IDL-Sync, LiteSVM grün.
2. `update_config` per Script (`scripts/update-config.ts`, neu): `fee_base_bps 120`, `fee_ramp_bps 200`,
   `protocol_fee_share_bps 1667`, `creator_fee_share_bps 2500`. Ab diesem Block gilt der neue Split für alle Trades.
3. DB-Migration 0003 auf Neon.
4. Engine und Web aus demselben Commit (kein Übergangsfenster: Trades brauchen kein neues Format, nur der Crank kommt dazu).
5. Bestehende offene Märkte beim Upgrade haben `creator_fees` 0 und `creators_credited` false ⇒ der Crank schreibt 0 gut,
   harmlos.
Aufwand rund vier Tage: Programm und Tests zwei, Engine und DB ein halber, Web und Verifikation eineinhalb.

**Stand 09.09.2026:** umgesetzt (Programm mit 4 Instructions und 8 LiteSVM-Tests inkl. Handrechnung der Dreiteilung, Void,
Besitzer-Regeln, Claim, Verfall; Engine-Crank mit DB-Nachlauf; Migration 0003; Web-Verifikation mit Arcjet, Creator-Seite mit
Badge, Besitzer-Panel, Claim und Teilen-Link; `scripts/update-config.ts`; Smoke um credit/set_owner/claim erweitert).

**Rechtliche Anmerkung:** verdienende Creator sind Partner eines Vorhersagemarkts. Für Spielgeld unerheblich, vor
Echtgeld Teil des Gates aus §9.

### 14.7 Markt-Konten schließen: Rent zurückholen (beschlossen 10.09.2026)

**Befund (10.09.2026).** 26.327 Markt-Konten seit dem 04.09., je 273 Byte und 0,002037 SOL Rent-Pfand, nie geschlossen:
rund 53 SOL festgelegt, bei 7.500 Märkten am Tag 15 SOL täglich mehr. Nur 45 dieser Märkte hatten je einen Trade. Der Payer
fiel an einem Tag von 387,9 auf 374,5 SOL; Faucet (3,25 SOL gesamt) und Transaktionsgebühren (unter 0,1 SOL am Tag) sind
nicht die Ursache. Rent ist ein Pfand, das beim Schließen vollständig zurückkommt. Creator-Konten bleiben, wie sie sind
(Pfand nur bei Trades auf den Creator oder Verifikation, einmalig; siehe oben).

**Regel.** Ein Markt-Konto wird geschlossen, sobald es kein Geld mehr hält und niemand es mehr braucht:
1. Status Resolved oder Void.
2. Alle Positionen abgeholt: `shares_out_a == 0`, `shares_out_b == 0`, `cost_basis_total == 0`, `collateral_in == 0`.
   Der Claim-Crank erledigt das direkt nach dem Settlement und im 2-Minuten-Nachlauf; ein Markt mit einer nicht abgeholten
   Position bleibt offen, dort liegt echtes Geld.
3. Creator-Anteile gutgeschrieben (`creators_credited`) oder beide Anteile 0.
Das Pfand geht an den Keeper zurück, der es beim Öffnen gezahlt hat. Historie (Battles, Trades, Gewinn, Creator-Bilanz) lebt
in DB und Events, nicht im Konto; die Web-App liest Markt-Konten nur beim Handel (Build-Route) und für offene Positionen,
also nie für geschlossene Märkte.

**Programm.** Instruction `close_market`: Keeper, Accounts `keeper` (mut, bekommt das Pfand), `config`, `market` (mut,
`close = keeper`). Prüft die drei Bedingungen, sonst `MarketNotClosable`. Event `MarketClosed { market, battle_id,
timestamp }`. Kein Layout geändert, keine weitere Instruction.

**Engine.** Nach jedem erfolgreichen Claim-Crank ohne Restpositionen und nach `credit_creators` versucht der Keeper
`close_market`, gebündelt bis zu 20 je Transaktion. Nachlauf alle 2 min über die DB als Warteschlange (`markets.closed_ms`
null, `close_attempts` < 3, `creators_credited_ms` nicht null, älteste zuerst); beanspruchen wie beim Creator-Nachlauf.
Ein Close, der an Restpositionen scheitert, zählt einen Versuch; der Claim-Nachlauf holt die Position nach, danach greift
der nächste Durchlauf. Rückholung der Altlast: `scripts/close-old-markets.ts` liest alle finalisierten Markt-Konten per
`getProgramAccounts` (einmalig, Status-Filter), filtert die Bedingungen clientseitig und schließt in Tranchen von 20 je
Transaktion über Key 4 (rund 1.300 Transaktionen, bei 1 je Sekunde etwa 25 min). Erwartete Rückholung rund 53 SOL.

**DB (Migration 0004).** `markets.closed_ms`, `markets.close_attempts`; Ingest liest `MarketClosed` in `events`.

**Tests (Pflicht).**
- LiteSVM: Close bei offenem Markt ⇒ `MarketNotClosable`; nach Resolve mit nicht abgeholter Position ⇒ `MarketNotClosable`;
  nach Claims aller Positionen und `credit_creators` ⇒ Konto weg, Pfand beim Keeper (Kontostand vorher/nachher exakt
  0,002037 SOL plus Gebühr), Event; Markt ohne Trades direkt nach Resolve schließbar; Void-Markt nach Refunds schließbar;
  Close mit Creator-Anteilen > 0 vor `credit_creators` ⇒ `MarketNotClosable`; nur der Keeper. Invarianten nach jedem Schritt
  (geschlossene Märkte tauchen in keiner Summe mehr auf).
- Engine: Close nach Crank ohne Restpositionen im Service-Test, Nachlauf mit Beanspruchen, Zählen und Abhaken.
- Devnet: Smoke um `close_market` erweitert (Konto danach nicht mehr lesbar, Payer-Kontostand um das Pfand gestiegen).

**Kosten danach.** Pfand im Umlauf: 28 offene Märkte × 0,002 SOL. Laufend nur Transaktionsgebühren: rund 0,00001 SOL je
Transaktion, je Markt open, resolve, crank, credit, close ≈ 0,00005 SOL, bei 7.500 Märkten am Tag unter 0,5 SOL statt 15.

**Deploy-Reihenfolge.** Programm-Upgrade (Binary wächst wenig, `extend` prüfen), IDL-Sync, Migration 0004, Engine und Web
aus demselben Commit, danach `close-old-markets.ts` bei laufender Engine (die Altlast ist abgeschlossen, die Engine fasst sie
nicht an). Aufwand rund ein Tag.

**Stand 10.09.2026:** umgesetzt und deployt (Slot 496195875, Migration 0004, 3 neue LiteSVM-Tests, Service-Test für den
Nachlauf, Smoke inkl. close). Altlast-Script gelaufen, siehe DEPLOY.md.

**Geschlossene Adressen.** Die Markt-Adresse ist aus der Battle-ID abgeleitet; nach dem Schließen ist sie frei, und nur der
Keeper könnte dort per `open_market` ein neues Konto anlegen. Das verhindern zwei Prüfungen: die Engine öffnet nur laufende
1v1-Battles mit mindestens 90 s Restzeit (`shouldOpenMarket`), und `open_market` bekommt mit diesem Upgrade eine Uhr-Prüfung
`start_ms / 1000 + duration_s > now` (Schutz gegen einen Fehler der eigenen Engine, nicht gegen einen bösartigen Keeper, der
Start und Dauer selbst liefert und als Oracle ohnehin vertraut ist; Befund 10.09.2026: die Prüfung gab es bisher nicht, das
Programm prüfte nur `tau_s ≤ duration_s`;
in der DB wurde nie ein Markt nach dem Battle-Ende geöffnet, 0 von 23.649 mit bekanntem Timing). LiteSVM-Test: Öffnen für ein
laut Uhr beendetes Battle ⇒ `BattleOver`.

## 15. Nächste Schritte nach der Creator-Beteiligung (beschlossen 11.09.2026)

Reihenfolge: 15.1 Verfall-Job, 15.2 Void-UX, 15.3 Gewinn-Karte. Danach die Punkte unter 15.5 besprechen.

### 15.1 Verfall-Job für Creator-Guthaben (`sweep_creator`)

**Regel.** Einmal am Tag (03:00 UTC, Ruhezeit) und 5 min nach dem Engine-Start: alle `Creator`-Accounts lesen
(`getProgramAccounts` mit Discriminator, nur Creator mit Trades oder Verifikation, Hunderte), dazu die Kontostände ihrer
Token-Konten (`getMultipleAccounts` in 100er-Blöcken). Fällig ist, wer Guthaben > 0 hat und dessen letzte Gutschrift
mindestens 180 Tage zurückliegt (`CREATOR_EXPIRY_S`), verifiziert oder nicht (Entscheidung 09.09.). `sweep_creator` in
Bündeln von 20 je Transaktion über die Keeper-Lanes (429 ⇒ nächster Key). Der Rest geht an die Treasury.

**Umsetzung.** Reine Regel `expiredCreators(accounts, nowS)` in `keeper/rules.ts` (getestet: genau 180 Tage, 179 Tage,
Guthaben 0, nie gutgeschrieben). Reader `fetchCreatorAccounts` + `fetchCreatorBalances`; Keeper-Ops `sweepCreators(ids)`
nach dem Muster von `closeMarkets` (Bündel, Einzelversuch bei Fehler, 429 wirft); SolanaKeeper-Timer wie `snapshotVault`;
Ingest liest `CreatorSwept` (schon vorhanden). Metrik `creators_swept`, Log-Zeile, Fehler im Bot-Alarm `keeper_errors`.
Test: Regel-Test, LiteSVM deckt die Instruction schon ab, Smoke bleibt (180 Tage sind auf Devnet nicht simulierbar).

### 15.2 Void-UX

**Befund.** Rund 5 % der Märkte enden ohne Sieger: Room offline, Datenlücke, spät erkanntes Nicht-1v1, Resolve nicht
durchzubringen. Die Erstattung zur Kostenbasis läuft automatisch, sichtbar ist heute nur „Void“ im Duell-Panel, eine Zeile
im Ereignis-Log und „Refunded · data gap“ im Settled-Block und Portfolio. Was fehlt, ist die Erklärung im Moment des Voids.

**Umsetzung (nur Web).**
- Eine Quelle für die Texte: `VOID_TEXT` aus `features/feed/settled.ts` wird um eine Erklärung je Grund ergänzt
  (`voidExplanation(reason)`: was passiert ist, was mit dem Einsatz passiert) und von allen Stellen genutzt.
- Battle-Seite: bei `status === 'void'` ein Block unter dem Duell: „This market was refunded“, Grund, ein Satz Erklärung,
  und wenn der Betrachter Anteile hatte: „Your stake of X tUSDC is back in your wallet“ (aus dem Chain-Bestand: Void-Position
  ⇒ Kostenbasis; nach dem Crank leer ⇒ „refunded automatically“). Duell-Panel zeigt „Refunded · Grund“ statt nur „Void“, das
  Ticket „Refunded“ statt „Trading paused“ mit demselben Grund im Hinweis.
- Portfolio: realisierte Zeilen bekommen `outcome` (won | lost | void) und zeigen bei Void „refunded“ statt „±0.00“.
- „Why do markets get refunded?“ als aufklappbarer Text mit den vier Gründen, auf der Battle-Seite und im Portfolio.
- Tests: `voidExplanation` und `settledLabel` für alle Gründe, `outcome`-Regel im Portfolio-Read.

### 15.3 Gewinn-Karte zum Teilen

**Was.** Nach einer Auszahlung ein Bild (1200 × 630) plus Seite, das ein Nutzer auf X, Telegram, WhatsApp teilt und das dort
als Karte aufklappt. Einstiege: Portfolio (jede gewonnene Zeile „Share“), Battle-Seite nach dem Resolve, wenn der Betrachter
gewonnen hat. Später dieselbe Karte für Creator („my battle moved 12 tUSDC, I earned 0.30“).

**Daten (`lib/share-card.ts`, reine Funktion + Read).** Battle-Zeile (Creator A/B mit Avatar-URLs, Endstand, Sieger, Zeit),
Trades der Wallet auf diesem Markt aus `trades` (Käufe, Verkäufe, Claims) ⇒ Gewinn = Σ Claims + Σ Verkäufe − Σ Käufe,
Einsatz = Σ Käufe brutto, Gewinn in Prozent, gehandelte Seite (der Sieger bei Auszahlung, sonst die Seite mit dem größten
Kauf), mittlerer Einstiegs- und Ausstiegspreis (Collateral / Anteile), und der Wahrscheinlichkeitsverlauf aus
`ticks.p_model` (auf 60 Punkte verdichtet) mit Markierung von Einstieg und letztem Verkauf. Nur bei positivem Gewinn auf
einem aufgelösten Markt, sonst 404 (11.09.2026: ein Gewinn durch Verkauf vor dem Ende zählt, Chip dann „SOLD AT 83c“ statt
„WINNER“). Avatare: TikTok liefert signierte WebP-URLs mit Ablauf nach wenigen Tagen, Satori kann kein WebP; die
Bild-Route holt sie serverseitig, wandelt mit `sharp` nach PNG und bettet sie als Data-URL ein (`lib/share-avatar.ts`,
3 s Timeout, abgelaufen ⇒ Buchstaben-Platzhalter). Namen (`lib/share-name.ts`, Entscheidung 11.09.2026): Satori hat nur
unsere drei Latein-Schriften und lädt für alles andere zur Laufzeit Google-Schriften nach (bei Arabisch stürzt der Parser ab,
Zählung: 1.385 arabische, 1.246 Schmuckbuchstaben-, 478 kyrillische Namen von 12.902). Regel: Emojis raus, NFKC-Faltung
(𝐃𝐞𝐫 ⇒ Der); rein lateinischer Rest ⇒ Headline, sonst der Handle (per TikTok-Regel ASCII) ohne zweite Handle-Zeile.
Mitgelieferte Schriften je Schrift wurden geprüft und verworfen (IBM Plex Sans Arabic rendert, aber Satori kennt keine
Bidi-Umordnung, Wortfolge falsch). Die Bild-Route rendert fertig, bevor sie antwortet, und liefert bei einem Fehler das
neutrale Ersatzbild. Wallet-Adresse in der URL ist ohnehin öffentlich (Chain).

**Routen.** `app/share/[battleId]/[wallet]/page.tsx` (öffentliche Seite mit der Karte, „Copy link“, „Save image“, „Post on X“
als Intent-Link) und `opengraph-image.tsx` daneben (Next `ImageResponse`, Node-Runtime), damit `og:image` das Bild ist.
Schriften: Satori kann keine variablen Achsen, deshalb statische TTFs in `apps/web/assets/fonts` (Archivo Narrow 700 als
Ersatz für Archivo wdth 62, Archivo 900, Martian Mono 400/700), per `fs` gelesen, kein Laufzeit-Download.

**Gestaltung (Design-Tokens aus `tokens.css`, kein zweites Farbsystem).** Grund `#0a0a09`, Hairlines `#221f1c`, Text
`#f2f0ec`, Seiten Koralle `#ff5c3a` und Cyan `#35e6e1`, Akzent Säuregelb `#d6ff3f` nur für den Gewinn-Tag, Grün `#7ce38b`
für P&L. Aufbau: oben links Wortmarke „BATTLE MARKETS“ (Archivo, Versalien, schmal), oben rechts Datum und „SETTLED“ in
Martian Mono; Mitte die beiden Avatare mit Ring in Seitenfarbe, Namen als Display-Headline, Endstand als Mono-Zahl, Sieger
mit gelbem Chip; unten links die große Zahl „+32.40 tUSDC“ in Grün mit „+184 %“ und „bought A at 34 c, paid out 1.00“;
unten rechts der Wahrscheinlichkeitsverlauf als Linie in Seitenfarbe mit Punkt am Einstieg; Fußzeile mit der Battle-URL.
Abgeschrägte Ecken wie in der App (Polygon-Clip), keine Radien, keine Schatten. Verlierer-Karten gibt es nicht.

**Tests.** `shareCardData` mit Handrechnung (Kauf 25 zu 34 c ⇒ 73,5 Anteile, Claim 73,5 ⇒ Gewinn +48,5, +194 %),
Verkauf mindert den Einsatz, Void ⇒ keine Karte, Verdichtung des Verlaufs auf 60 Punkte. Bild-Route über den Build
(kompiliert) und einen manuellen Aufruf auf Devnet.

### 15.4 X als Marktquelle: Rechercheergebnis (11.09.2026, über 30 Quellen, Details im Recherche-Protokoll)

- **API-Preise.** Pay-per-use ist seit 06.02.2026 Standard, Free und Basic sind weg, Pro seit 14.08.2026 auslaufend. Post lesen
  0,005 $ je Post (Zähler Views/Likes/Reposts inklusive), Spaces 0,005 $, User 0,010 $; Deckel 3 Mio. Post-Reads je Monat.
  Rate-Limits je 15 min: GET /2/tweets 3.500 je App (bis 100 IDs je Call), Spaces 300. Ob wiederholte Reads desselben Posts
  am selben Tag erneut kosten, ist nicht belegbar; das entscheidet über Polling-Kosten.
- **Ohne Login.** Syndication (`cdn.syndication.twimg.com`) liefert Likes/Replies/Reposts, aber KEINE Views, und fällt zeitweise
  aus. Guest-Token-GraphQL liefert alles, sperrt Rechenzentrums-IPs nach ein bis zwei Anfragen, braucht Residential-Proxys und
  bricht alle 2 bis 4 Wochen. Drittanbieter (twitterapi.io 0,15 $ je 1.000 Tweets, socialdata.tools 0,20 $, Apify 0,15 bis
  0,40 $) sind selbst Scraper mit Gegenpartei-Risiko.
- **Recht.** X-ToS verbieten Scraping, seit 11/2024 mit 15.000 $ je Verstoß ab 1 Mio. Posts in 24 h. X v. Bright Data: 2024
  teilweise abgewiesen, Umgehung technischer Sperren blieb angreifbar, 06/2025 Vergleich ohne Urteil. Deutschland: BGH
  I ZR 224/12 erlaubt Scraping öffentlicher Daten, aber nicht das Aushebeln von Sperren; BGH VI ZR 10/24 wertet schon den
  Kontrollverlust über Daten als DSGVO-Schaden. Legal und stabil bleibt nur die offizielle API.
- **Manipulation.** SMM-Panels 09/2026 je 1.000: Views 0,02 $, Likes 0,15 $, Reposts 0,50 $, Space-Zuhörer 0,30 bis 5 $
  (Lieferung in Stunden), Replies 8 $. Eine Million Views kosten 20 $ und kommen in Minuten. Die einzigen X-Metriken mit
  echtem Geld dahinter (Tips, Subscriptions) sind nicht öffentlich lesbar. Zum Vergleich: der TikTok-Battle-Score ist
  ausgegebenes Geld, Manipulation zahlt an TikTok und den Creator.
- **Bestehende Produkte.** Polymarket (Musk-Tweet-Zahl, wöchentlich, Millionenvolumen), Polymarket × Kaito „Attention Markets“
  (seit 02/2026, Laufzeit Tage bis Wochen, Manipulation laut Presse „bereits ein Problem“, X hat Kaitos Vorgänger die Daten
  entzogen), Kalshi MrBeast-Märkte (Insider-Fall 02/2026 mit Strafe). Kein Produkt mit Auflösung in Minuten auf X-Engagement
  ist belegbar; alle sind wegen der Panels auf lange Laufzeiten ausgewichen.
- **Tragfähig, falls überhaupt.** (1) Post-Anzahl eines Accounts im Zeitfenster (offizielle API, rund 0,05 $ je Markt und
  Stunde, nur der Account selbst kann manipulieren, aber nur für sehr aktive Accounts und eher Stunden als Minuten).
  (2) Zuhörer-Spitze eines Spaces (offizielle API, 3,60 $ je Markt und Stunde bei 5-s-Polling, Manipulation langsam, ob die
  Spaces-Endpunkte praktisch laufen, ist ungeprüft). (3) Duell zweier Posts nach Reposts statt Views (3,60 $ je Markt und
  Stunde, Manipulation trotzdem unter 10 $ je 10.000 Reposts).
- **Entscheidung (Empfehlung).** X nicht als zweite Plattform. Der Kern „Score = ausgegebenes Geld“ trägt bei X nicht, die
  kostenlose Datenquelle fehlt, und der Markt ist dort schon auf Wochenlaufzeiten ausgewichen. Höchstens ein Experiment mit
  Post-Anzahl-Märkten über die offizielle API, nach dem rechtlichen Gate. Bessere Kandidaten für eine zweite Kategorie bleiben
  Plattformen mit Geld-Scores (Bigo Live PK, Kick-Battles), wie in §12.7 vorgesehen.

### 15.5 Im Hinterkopf, noch nicht entschieden

- **Deckel der Märkte.** Ticks kosten keine Chain-Aufrufe mehr; die Grenze ist jetzt das TikTok-Polling der Railway-IP
  (rund 1 Anfrage/s je Room, Schlussphase mehr) und das Helius-Kontingent. Schrittweise 28 → 40 → 60 mit Blick auf die
  Oracle-Fehlerquote; vorher Helius-Credits im Dashboard prüfen.
- **Team-Battles und 1-gegen-N.** Erst tracken und im Feed zeigen (ohne Markt), Daten für rund 10.000 Battles sammeln, dann
  Modell und Markt mit N Seiten (Phase-2-Kurve, Programm-Upgrade). Kombis erst danach.
- **Favoriten.** Der Feed-Abgleich reicht nicht, weil er nur die Rooms im Feed sieht. Offen: wie man beliebige Creator
  ohne Dauer-Polling erkennt (Kandidaten: seltener Poll nur für Favoriten aktiver Nutzer, TikTok-Follow-Signale, Nutzer
  meldet „live“ selbst).
- **Creator-Takedown.** Für DSGVO nötig, aber klein: `creators.hidden`, Seite 404, raus aus Suche und Rangliste, keine neuen
  Märkte für den Creator (der Keeper prüft die Sperrliste beim Öffnen aus dem Speicher, kein Aufruf), Guthaben bleibt
  abholbar. Auslöser: Formular auf der Creator-Seite oder Schalter für verifizierte Creator auf /account.
- **Creator-Rangliste in der Navigation.** `/creators` existiert (Elo, Siege, Battles), ist aber nicht verlinkt. Vorschlag:
  in `/leaderboard` zusammenführen mit Umschalter „Traders | Creators“, plus Woche/Gesamt und das Badge.
- **Regionen.** Nicht nach Uhrzeit filtern (TikTok läuft rund um die Uhr); ein Regionsfilter im Feed lohnt erst mit mehr
  Battles.

### 15.6 Battle-Seite: Erstzustand vom Server (13.09.2026)

**Befund.** Lighthouse-Wasserfall gegen Produktion: HTML 300 ms, Scripts fertig 430 ms, erster Inhalt 362 ms, aber der
Video-Player startete erst bei 881 ms, weil die Stream-URL erst mit dem WebSocket-Snapshot kam (Handshake nach US East
245 ms, dann Snapshot, dann mpegts.js nachladen). Die Datenbank (5 ms je Abfrage) und Node waren es nicht.

**Änderung.** Engine-Route `GET /api/battles/:id` (Battle plus Markt aus dem Spiegel). Die Battle-Seite holt sie
serverseitig über `ENGINE_URL` (`lib/engine.ts` `fetchBattleState`, 1,5 s Timeout, parallel zu Bestand und Gewinn-Karte) und
gibt sie der Ansicht als `initialState`; `useLiveBattle` zeigt ihn, bis der erste Snapshot da ist, danach zählt nur der Socket
(`pickLiveBattle`, getestet). mpegts.js wird beim Laden der Seite vorgeholt. Ohne Engine-Antwort verhält sich die Seite wie
vorher. Bewusst nicht drin: Wächter für einen Stream, der nichts liefert (TikTok-Edge; Seite ist dann schon fertig).

**Messung** (Chrome per Puppeteer, lokal, WebSocket über einen Proxy mit 240 ms Laufzeit wie nach US East, drei Läufe,
Stream-Start = erster FLV-Request; Videobild hängt am TikTok-CDN und schwankt):

| | vorher | nachher |
|---|---|---|
| Scripts fertig | 250 / 258 / 331 ms | 296 / 273 / 244 ms |
| Stream-Start | 592 / 583 / 656 ms | 381 / 340 / 301 ms |
| erstes Videobild | 1.680 / 1.143 / 1.033 ms | 846 / 676 / 1.427 ms |

Der Player startet damit rund 40 ms nach den Scripts statt 300 ms später. Messskript und Proxy liegen nicht im Repo
(Puppeteer aus dem Lighthouse-Cache, `npx lighthouse@12`); Vorgehen: Engine lokal mit `KEEPER=noop` und leerer DB, Web lokal
mit `NEXT_PUBLIC_WS_URL` auf den Proxy gebaut.

### 15.7 Laufende Märkte nach einem Engine-Neustart übernehmen (offen, vor dem Live-Gang)

**Befund (13.09.2026).** Beim Neustart der Engine (jeder Deploy) kennt der neue Prozess die 20 bis 30 gerade offenen
Märkte nicht. Er erkennt die Battles im Feed neu, hat aber keinen Spiegel für den bestehenden Markt und kann ihn weder
bepreisen noch auflösen. Folge heute: der Keeper voidet den Markt (Grund `no_result` beim regulären Weg, `unreachable`
beim Sweep verwaister Märkte), alle Positionen werden erstattet, das Konto wird geschlossen. Geld ist sicher (dreimal
geprüft), aber der Trader, der richtig lag, sieht „Refunded · no result“, obwohl das Battle ein Ergebnis hatte, und
verliert seinen Gewinn. Vor dem Live-Gang verschmerzbar, danach nicht: Deploys nur noch in ruhigen Stunden oder Übernahme.

**Ziel.** Der neue Prozess übernimmt Märkte, deren Battle noch läuft: Markt-Konto von der Chain lesen (`fetchOpenMarkets`
gibt es), Spiegel aus dem Chain-Stand aufbauen (`syncFromChain` gibt es für den Abgleich), Battle im Tracker weiterführen
und am Ende regulär auflösen. Offen: Verlauf (`priceHistory`) ist nach dem Neustart leer, die Chart-Backfill-Route liefert
dann nur den Rest; akzeptabel. Der Sweep verwaister Märkte bleibt für Battles, die es im Feed wirklich nicht mehr gibt.

**Prüfung.** Deploy während laufender Battles: kein `void` mit Grund `no_result` oder `unreachable` in den ersten 10 min
nach dem Start, die Märkte lösen mit Sieger auf.

### 15.8 Regionsfilter und verkaufte Positionen im Ticket (14.09.2026)

**Region.** Niemand weiß, wo ein Streamer sitzt; wir wissen nur, in welchen der 15 regionalen Feeds (DE, US, PH, ID, BR, MX, TR,
SA, EG, PK, VN, TH, IQ, MA, GB) der Room beim Scan stand, und das können mehrere sein. Der Scanner hängt diese Codes an den
Track, der Tracker an das Battle, `BattleSummary.regions` geht über den Socket, `battles.regions` (text[]) in die DB (Migration
0005). Feed: Chip-Leiste „Found in“ unter dem Kopf mit Anzahl je Region, häufigste zuerst, Auswahl bleibt im Browser
(`localStorage`), Namen über `Intl.DisplayNames` im Tooltip. Battle-Seite: Codes im Uhr-Streifen neben dem Tick. Regeln in
`features/feed/regions.ts` (getestet).

**Verkaufte Positionen.** Ein Verkauf verschwindet nicht mehr aus „Your position“: das Ticket zeigt ihn in der Seitenfarbe mit
Einstand, Erlös, Ergebnis und Chip „Sold“, solange die Seite offen ist. Keine neuen Daten: die Trades der Sitzung liegen schon
im Speicher der Seite, der Verkauf trägt jetzt den Einstand mit (`OwnTrade.costE6`), Regel `closedFromTrades` in
`lib/holdings.ts` (getestet).

## 16. Quellen (Details in den Recherche-Notizen vom 2026-09-03/04)
Paradigm pm-AMM (2024) und Moallemi et al. (arXiv 2607.17428, 2026); Stern (JASA 1994); Azuro-vAMM- und Cash-out-Doku; Betfair In-Play-Verzögerung; Solana-Fees/Compute-Doku; Anchor-1.0-Notizen; Phantom-Connect-Doku; Kora (Solana Foundation); Helius Commitment Levels; GGL zu Polymarket (2025); Taylor Wessing (2026); Liveline-Repo; Design-Referenzen (Linear, Vercel Geist, Stripe, Polymarket, Kalshi, Hyperliquid, Robinhood, Twitch „Beyond Purple“, Flashscore, Sofascore); KI-Slop-Merkmale (Developers Digest 2026-04, Solo Design 2026-06, 925 Studios 2026-03).
