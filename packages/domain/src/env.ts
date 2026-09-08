import { join, resolve } from 'node:path';
import { z } from 'zod';

// .env.local liegt im Repo-Root; Prozesse starten aus Root, apps/<x> oder Next-Build-Workern.
// Vom CWD aufwärts suchen (Muster aus Solana-Stock-Comparison). Außerhalb des Repos (Railway)
// kommt die Env aus der Umgebung. Node >= 21.7 hat process.loadEnvFile, kein dotenv.
{
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    try {
      process.loadEnvFile(join(dir, '.env.local'));
      break;
    } catch {
      /* eine Ebene höher */
    }
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
}

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  TIKTOOL_API_KEY: z.string().optional(),
  SOLANA_DEVNET_RPC_URL: z.string().optional(),
  // Zweiter Helius-Key: der Keeper verteilt Tick-Sends auf beide (jeder Key hat sein eigenes Rate-Limit).
  SOLANA_DEVNET_RPC_URL_2: z.string().optional(),
  // Dritter Key: seit 06.09.2026 ebenfalls Keeper (Tick-Lane), damit 28 Märkte ohne 429 laufen.
  SOLANA_DEVNET_RPC_URL_3: z.string().optional(),
  // Vierter Key, exklusiv für Nutzer-Transaktionen der Web-App (Trades, Claims, Session, Vault, Faucet).
  // Der Keeper darf ihn nicht anfassen, sonst teilen sich Ticks und Trades wieder ein Limit.
  SOLANA_DEVNET_RPC_URL_4: z.string().optional(),
  /** Deckel gleichzeitig offener On-Chain-Märkte (Keeper); der Tracking-Deckel leitet sich daraus ab */
  KEEPER_MAX_OPEN: z.coerce.number().default(20),
  /** Getrackte Rooms; ohne Angabe KEEPER_MAX_OPEN + 10 (eine Minute Nachschub, siehe scanner.ts) */
  MAX_TRACKED: z.coerce.number().optional(),
  // Devnet-Hot-Key (base58 oder JSON-Array): Keeper, Faucet, Bootstrap. Nie im Web-Client.
  SOLANA_PAYER_SECRET_KEY: z.string().optional(),
  SOLANA_PAYER_PUBKEY: z.string().optional(),
  // Eigener tUSDC-Mint (scripts/create-test-usdc-mint.ts)
  TEST_USDC_MINT: z.string().optional(),
  PRIVY_APP_SECRET: z.string().optional(),
  ARCJET_KEY: z.string().optional(),
  ARCJET_ENV: z.string().optional(),
  /** Discovery über einen Residential-Proxy (http://user:pass@host:port), nur für den Feed; hat Vorrang vor dem Relay */
  TIKTOK_FEED_PROXY_URL: z.string().optional(),
  /** Discovery-Relay (Feed über eine Wohnanschluss-IP, siehe DEPLOY.md „Feed-Relay“); leer = Feed direkt von TikTok */
  TIKTOK_FEED_RELAY_URL: z.string().optional(),
  /** Gemeinsamer Schlüssel zwischen Engine und Relay (Header x-relay-key) */
  TIKTOK_RELAY_KEY: z.string().optional(),
  RELAY_PORT: z.coerce.number().default(3220),
  /** Ops-Bot (Telegram) auf der Engine; ohne Token aus. Chat-ID begrenzt Alerts und Befehle auf einen Chat. */
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  RAILWAY_ENVIRONMENT_NAME: z.string().optional(),
  ENGINE_PORT: z.coerce.number().default(3210),
  /** HTTP-Basis der Engine für die Web-Routen (signierte Ticks, PLAN.md §13); Railway: die öffentliche Engine-Domain */
  ENGINE_URL: z.string().default('http://localhost:3210'),
  /** Railway setzt PORT für den Dienst; lokal gilt ENGINE_PORT */
  PORT: z.coerce.number().optional(),
  POLL_MS: z.coerce.number().default(2000),
});

export const env = schema.parse(process.env);

export const solanaDevnetRpcUrl = () => env.SOLANA_DEVNET_RPC_URL || 'https://api.devnet.solana.com';
/** RPC für Nutzer-Transaktionen der Web-App: der vierte Key, sonst der dritte, sonst der primäre. */
export const solanaDevnetTxRpcUrl = () => env.SOLANA_DEVNET_RPC_URL_4 || env.SOLANA_DEVNET_RPC_URL_3 || solanaDevnetRpcUrl();
/** Keeper-RPCs (Primär zuerst für Settlement, dann 2 und 3 für Ticks), ohne Duplikate. Der vierte Key gehört der Web-App. */
export const solanaDevnetRpcUrls = (): string[] =>
  [...new Set([solanaDevnetRpcUrl(), env.SOLANA_DEVNET_RPC_URL_2, env.SOLANA_DEVNET_RPC_URL_3].filter((u): u is string => !!u))];
