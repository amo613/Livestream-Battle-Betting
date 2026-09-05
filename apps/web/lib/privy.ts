// Privy-Konfiguration aus NEXT_PUBLIC_-Env (übernommen aus Solana-Stock-Comparison).
// App-ID und Client-ID sind für den Browser bestimmt — ihr Schutz sind die Allowed
// Origins im Privy-Dashboard. Das App-Secret bleibt serverseitig und wird hier
// bewusst NICHT gelesen. process.env.NEXT_PUBLIC_* muss wörtlich stehen, damit
// Next die Werte ins Client-Bundle einsetzt.
import { z } from 'zod';

const schema = z.object({
  appId: z.string().min(1, 'NEXT_PUBLIC_PRIVY_APP_ID fehlt'),
  clientId: z.string().min(1, 'NEXT_PUBLIC_PRIVY_CLIENT_ID fehlt'),
  devnetRpcUrl: z.url(),
});

export const privyConfig = schema.parse({
  appId: process.env.NEXT_PUBLIC_PRIVY_APP_ID,
  clientId: process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID,
  // Nur für Privys eigene Wallet-UIs im Browser — Server-Routen laufen über
  // SOLANA_DEVNET_RPC_URL (@cbm/domain/env). Leer ⇒ öffentlicher Devnet-RPC.
  devnetRpcUrl: process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL || 'https://api.devnet.solana.com',
});
