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
  // Dritter Key, exklusiv für Nutzer-Transaktionen der Web-App (Trades, Claims, Session, Vault, Faucet).
  // Der Keeper darf ihn nicht anfassen, sonst teilen sich Ticks und Trades wieder ein Limit.
  SOLANA_DEVNET_RPC_URL_3: z.string().optional(),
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
  ENGINE_PORT: z.coerce.number().default(3210),
  /** Railway setzt PORT für den Dienst; lokal gilt ENGINE_PORT */
  PORT: z.coerce.number().optional(),
  POLL_MS: z.coerce.number().default(2000),
});

export const env = schema.parse(process.env);

export const solanaDevnetRpcUrl = () => env.SOLANA_DEVNET_RPC_URL || 'https://api.devnet.solana.com';
/** RPC für Nutzer-Transaktionen der Web-App: der dritte Key, sonst der primäre. */
export const solanaDevnetTxRpcUrl = () => env.SOLANA_DEVNET_RPC_URL_3 || solanaDevnetRpcUrl();
/** Keeper-RPCs (Primär zuerst, dann der zweite), ohne Duplikate. Der dritte Key gehört der Web-App. */
export const solanaDevnetRpcUrls = (): string[] => [...new Set([solanaDevnetRpcUrl(), env.SOLANA_DEVNET_RPC_URL_2].filter((u): u is string => !!u))];
