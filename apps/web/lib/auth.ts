// Server-Auth (übernommen aus Solana-Stock-Comparison): Privys Identity-Token (Header
// `privy-id-token` oder gleichnamiges Cookie) mit jose gegen Privys JWKS prüfen. Kein
// Middleware-Layer — alle Seiten bleiben öffentlich; nur Routen, die einen Nutzer
// brauchen, rufen getViewer. Kein @privy-io/node (Peer-Konflikt bei @solana/kit) —
// die Prüfung ist Standard-JWT.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { privyConfig } from './privy.ts';

const PRIVY_ISSUER = 'privy.io';

export const privyJwksUrl = (appId: string) => `https://auth.privy.io/api/v1/apps/${appId}/jwks.json`;

const linkedAccount = z
  .object({
    type: z.string(),
    address: z.string().optional(),
    chain_type: z.string().optional(),
    wallet_client_type: z.string().optional(),
    connector_type: z.string().optional(),
  })
  .loose();

// Privy liefert linked_accounts im Identity-Token als JSON-String.
const parseJsonIfString = (v: unknown): unknown => {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

const claims = z.object({
  sub: z.string().min(1),
  linked_accounts: z.preprocess(parseJsonIfString, z.array(linkedAccount)),
});

export interface ViewerWallet {
  address: string;
  chainType: string;
  embedded: boolean;
}

export interface Viewer {
  /** Privy-DID (did:privy:…) — stabiler Schlüssel für alles Nutzerbezogene. */
  userId: string;
  wallets: ViewerWallet[];
}

/** Token prüfen (Signatur, iss, aud, exp) und Claims an der Trust-Boundary validieren. */
export const verifyIdentityToken = async (token: string, appId: string, keys: JWTVerifyGetKey): Promise<Viewer | null> => {
  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(token, keys, { issuer: PRIVY_ISSUER, audience: appId }));
  } catch {
    return null;
  }
  const parsed = claims.safeParse(payload);
  if (!parsed.success) {
    // Gültig signiert, aber nicht das erwartete Format — laut, statt still anonym.
    console.warn('[auth] Identity-Token ohne erwartete Claims:', z.prettifyError(parsed.error));
    return null;
  }
  const wallets: ViewerWallet[] = [];
  for (const a of parsed.data.linked_accounts) {
    if (a.type !== 'wallet' || !a.address) continue;
    wallets.push({
      address: a.address,
      chainType: a.chain_type ?? 'unknown',
      embedded: a.connector_type === 'embedded' || a.wallet_client_type === 'privy',
    });
  }
  return { userId: parsed.data.sub, wallets };
};

const tokenFromRequest = (request: Request): string | null => {
  const header = request.headers.get('privy-id-token');
  if (header) return header;
  const cookie = request.headers.get('cookie') ?? '';
  const match = /(?:^|;\s*)privy-id-token=([^;]+)/.exec(cookie);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
};

let remoteKeys: JWTVerifyGetKey | undefined;

/** Identity-Token gegen Privys JWKS unserer App prüfen (JWKS wird pro Prozess gecacht). */
export const verifyPrivyIdentityToken = (token: string): Promise<Viewer | null> => {
  remoteKeys ??= createRemoteJWKSet(new URL(privyJwksUrl(privyConfig.appId)));
  return verifyIdentityToken(token, privyConfig.appId, remoteKeys);
};

/** Angemeldeter Nutzer der Anfrage oder null (kein Token, ungültig, abgelaufen). */
export const getViewer = async (request: Request): Promise<Viewer | null> => {
  const token = tokenFromRequest(request);
  return token ? verifyPrivyIdentityToken(token) : null;
};

/** Gehört `address` zum angemeldeten Nutzer? (Server prüft das vor jedem Transaktionsbau.) */
export const ownsAddress = (viewer: Viewer, address: string): boolean =>
  viewer.wallets.some((w) => w.address === address);
